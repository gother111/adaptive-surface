mod contracts;
mod crypto;
mod repository;

use crate::{
    apple::AppleAppBridgeGate,
    contextd::{ContextdService, SourcePermissionSnapshot},
};
use contracts::{
    CapsuleFailure, ClearContextCapsulesInputV1, ClearContextCapsulesValueV1,
    ContextCapsulePersistenceResultV1, ContextCapsuleV1, DeleteContextCapsuleInputV1,
    DeleteContextCapsuleValueV1, ListContextCapsuleHeadersInputV1,
    ListContextCapsuleHeadersValueV1, LoadContextCapsuleInputV1, LoadContextCapsuleValueV1,
    RendererPermissionContextV1, SaveContextCapsuleInputV1, SaveContextCapsuleValueV1,
    VersionedInput, JS_MAX_SAFE_INTEGER,
};
use crypto::{
    compute_permission_fingerprint, open_payload, permission_fingerprint_matches, seal_payload,
    EnvelopeMetadataV1, KeyProvider, KeyProviderError, MacOsKeychainKeyProvider, NonceProvider,
    PermissionFact, SystemNonceProvider, ENVELOPE_VERSION,
};
use repository::ContextCapsuleRepository;
use serde::Serialize;
use serde_json::Value as JsonValue;
use std::{
    collections::BTreeMap,
    path::PathBuf,
    sync::{Arc, Mutex, MutexGuard},
    time::{SystemTime, UNIX_EPOCH},
};

const RETENTION_MS: u64 = 7 * 24 * 60 * 60 * 1_000;
const MAX_CAPTURE_CLOCK_SKEW_MS: u64 = 5 * 60 * 1_000;
const MAX_NATIVE_PERMISSION_SOURCES: usize = 256;
const MAX_NATIVE_ACTIVE_GRANTS: usize = 1_024;
const MAX_NATIVE_SOURCE_ID_BYTES: usize = 1_024;
const MAX_NATIVE_SOURCE_DESCRIPTOR_BYTES: usize = 1_024;
const MAX_NATIVE_ROOT_URI_BYTES: usize = 4_096;
const MAX_NATIVE_CONFIG_BYTES: usize = 32 * 1_024;
const NATIVE_APPLE_CAPABILITY_IDS: [&str; 5] = [
    "apple.calendar",
    "apple.contacts",
    "apple.mail",
    "apple.notes",
    "apple.reminders",
];

#[derive(Clone, Debug, PartialEq, Eq)]
struct AppleCapabilityAccessSnapshot {
    id: String,
    status: String,
}

pub(crate) trait Clock: Send + Sync {
    fn now_ms(&self) -> Result<u64, CapsuleFailure>;
}

#[derive(Default)]
struct SystemClock;

impl Clock for SystemClock {
    fn now_ms(&self) -> Result<u64, CapsuleFailure> {
        let millis = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| CapsuleFailure::unavailable())?
            .as_millis();
        let millis = u64::try_from(millis).map_err(|_| CapsuleFailure::unavailable())?;
        if millis > JS_MAX_SAFE_INTEGER {
            return Err(CapsuleFailure::unavailable());
        }
        Ok(millis)
    }
}

struct ContextCapsuleServiceCore {
    repository: ContextCapsuleRepository,
    key_provider: Arc<dyn KeyProvider>,
    nonce_provider: Arc<dyn NonceProvider>,
    clock: Arc<dyn Clock>,
}

#[derive(Clone)]
pub(crate) struct ContextCapsuleService {
    core: Arc<Mutex<ContextCapsuleServiceCore>>,
}

impl ContextCapsuleService {
    pub(crate) fn new_app(path: PathBuf) -> Result<Self, CapsuleFailure> {
        Self::new(
            ContextCapsuleRepository::open(path)?,
            Arc::new(MacOsKeychainKeyProvider),
            Arc::new(SystemNonceProvider),
            Arc::new(SystemClock),
        )
    }

    fn new(
        repository: ContextCapsuleRepository,
        key_provider: Arc<dyn KeyProvider>,
        nonce_provider: Arc<dyn NonceProvider>,
        clock: Arc<dyn Clock>,
    ) -> Result<Self, CapsuleFailure> {
        Ok(Self {
            core: Arc::new(Mutex::new(ContextCapsuleServiceCore {
                repository,
                key_provider,
                nonce_provider,
                clock,
            })),
        })
    }

    fn lock(&self) -> Result<MutexGuard<'_, ContextCapsuleServiceCore>, CapsuleFailure> {
        self.core.lock().map_err(|_| CapsuleFailure::unavailable())
    }

    pub(crate) fn load_apple_consent_authority(&self) -> Result<(u64, bool), CapsuleFailure> {
        self.lock()?.repository.load_apple_consent_authority()
    }

    pub(crate) fn store_apple_consent_authority(
        &self,
        expected: (u64, bool),
        desired: (u64, bool),
    ) -> Result<(), CapsuleFailure> {
        self.lock()?
            .repository
            .store_apple_consent_authority(expected, desired)
    }

    fn save(
        &self,
        input: SaveContextCapsuleInputV1,
        permission_facts: &[PermissionFact],
    ) -> ContextCapsulePersistenceResultV1<SaveContextCapsuleValueV1> {
        persistence_result(self.try_save(input, permission_facts))
    }

    fn try_save(
        &self,
        input: SaveContextCapsuleInputV1,
        permission_facts: &[PermissionFact],
    ) -> Result<SaveContextCapsuleValueV1, CapsuleFailure> {
        input.validate_version()?;
        input.permission_context.validate()?;
        input.capsule.validate_durable_projection()?;
        let plaintext = input.capsule.to_json_bytes()?;
        let mut core = self.lock()?;
        let now_ms = core.clock.now_ms()?;
        if input.capsule.captured_at > now_ms.saturating_add(MAX_CAPTURE_CLOCK_SKEW_MS) {
            return Err(CapsuleFailure::corrupt());
        }
        let expires_at_ms = input
            .capsule
            .captured_at
            .checked_add(RETENTION_MS)
            .filter(|value| *value <= JS_MAX_SAFE_INTEGER)
            .ok_or_else(CapsuleFailure::corrupt)?;
        if expires_at_ms <= now_ms {
            return Err(CapsuleFailure::expired());
        }

        let capsule_id = input.capsule.id.clone();
        let capsule_version = input.capsule.version;
        let captured_at_ms = input.capsule.captured_at;
        let key_provider = core.key_provider.clone();
        let nonce_provider = core.nonce_provider.clone();
        let header = core.repository.save_with(&capsule_id, now_ms, |preparation| {
            let master_key = if preparation.requires_existing_key {
                key_provider.load()
            } else {
                delete_key(key_provider.as_ref())?;
                key_provider.load_or_create()
            }
            .map_err(map_key_provider_error)?;
            let permission_fingerprint =
                compute_permission_fingerprint(&master_key, permission_facts)?;
            let nonce = nonce_provider.next_nonce()?;
            let created_at_ms = preparation.created_at_ms.unwrap_or(now_ms);
            let updated_at_ms = now_ms.max(created_at_ms);
            seal_payload(
                &master_key,
                nonce,
                EnvelopeMetadataV1 {
                    envelope_version: ENVELOPE_VERSION,
                    capsule_version,
                    capsule_id: capsule_id.clone(),
                    captured_at_ms,
                    expires_at_ms,
                    permission_fingerprint,
                    created_at_ms,
                    updated_at_ms,
                },
                &plaintext,
            )
        })?;
        Ok(SaveContextCapsuleValueV1 { header })
    }

    fn list_headers(
        &self,
        input: ListContextCapsuleHeadersInputV1,
    ) -> ContextCapsulePersistenceResultV1<ListContextCapsuleHeadersValueV1> {
        persistence_result((|| {
            input.validate_version()?;
            let mut core = self.lock()?;
            let now_ms = core.clock.now_ms()?;
            let key_provider = core.key_provider.clone();
            let headers = core
                .repository
                .list_headers_with_purge(now_ms, || delete_key(key_provider.as_ref()))?;
            Ok(ListContextCapsuleHeadersValueV1 { headers })
        })())
    }

    fn load_with_permission_recheck<Recheck>(
        &self,
        input: LoadContextCapsuleInputV1,
        permission_facts: &[PermissionFact],
        recheck: Recheck,
    ) -> ContextCapsulePersistenceResultV1<LoadContextCapsuleValueV1>
    where
        Recheck: FnOnce() -> Result<Vec<PermissionFact>, CapsuleFailure>,
    {
        persistence_result(self.try_load_with_permission_recheck(input, permission_facts, recheck))
    }

    fn try_load_with_permission_recheck<Recheck>(
        &self,
        input: LoadContextCapsuleInputV1,
        permission_facts: &[PermissionFact],
        recheck: Recheck,
    ) -> Result<LoadContextCapsuleValueV1, CapsuleFailure>
    where
        Recheck: FnOnce() -> Result<Vec<PermissionFact>, CapsuleFailure>,
    {
        input.validate_version()?;
        input.permission_context.validate()?;
        contracts::validate_identifier(&input.capsule_id)?;
        let mut core = self.lock()?;
        let now_ms = core.clock.now_ms()?;
        let sealed = core.repository.load(&input.capsule_id)?;

        // Envelope fields are authenticated only after `open_payload`, so
        // pre-open checks may reject but must never authorize reconstruction.
        // Expiry is deliberately handled before loading the key or touching
        // ciphertext; deleting the row also rotates the key if it was the last
        // capsule in the encrypted generation.
        if sealed.metadata.expires_at_ms <= now_ms {
            let key_provider = core.key_provider.clone();
            core.repository
                .delete_with(&input.capsule_id, || delete_key(key_provider.as_ref()))?;
            return Err(CapsuleFailure::expired());
        }

        let master_key = core.key_provider.load().map_err(map_key_provider_error)?;
        let current_fingerprint =
            compute_permission_fingerprint(&master_key, permission_facts)?;
        if !permission_fingerprint_matches(
            &sealed.metadata.permission_fingerprint,
            &current_fingerprint,
        ) {
            return Err(CapsuleFailure::source_access_changed());
        }

        let plaintext = open_payload(&master_key, &sealed)?;

        // Repeat policy checks after AEAD open. At this point the envelope
        // metadata is authenticated and can participate in successful load.
        let expected_expiry = sealed
            .metadata
            .captured_at_ms
            .checked_add(RETENTION_MS)
            .filter(|value| *value <= JS_MAX_SAFE_INTEGER)
            .ok_or_else(CapsuleFailure::corrupt)?;
        if sealed.metadata.expires_at_ms != expected_expiry {
            return Err(CapsuleFailure::corrupt());
        }
        if sealed.metadata.expires_at_ms <= now_ms {
            let key_provider = core.key_provider.clone();
            core.repository
                .delete_with(&input.capsule_id, || delete_key(key_provider.as_ref()))?;
            return Err(CapsuleFailure::expired());
        }

        if !permission_fingerprint_matches(
            &sealed.metadata.permission_fingerprint,
            &current_fingerprint,
        ) {
            return Err(CapsuleFailure::source_access_changed());
        }

        let capsule = ContextCapsuleV1::from_json_bytes(&plaintext)?;
        capsule.validate_durable_projection()?;
        if capsule.id != input.capsule_id
            || capsule.id != sealed.metadata.capsule_id
            || capsule.captured_at != sealed.metadata.captured_at_ms
        {
            return Err(CapsuleFailure::corrupt());
        }

        // The final authority check may need to read the same durable SQLite
        // authority through the service. Release the capsule repository lock so
        // the recheck cannot deadlock and can observe a cross-process revoke.
        drop(core);
        let rechecked_facts = recheck()?;
        let rechecked_fingerprint =
            compute_permission_fingerprint(&master_key, &rechecked_facts)?;
        if !permission_fingerprint_matches(&current_fingerprint, &rechecked_fingerprint) {
            return Err(CapsuleFailure::source_access_changed());
        }

        let mut core = self.lock()?;
        // First linearize this load against cross-process save/delete/clear.
        // Loading the key afterwards means a key-first clear whose SQLite
        // commit fails cannot leave a restored row reconstructible with a key
        // captured before that failed clear.
        if !core.repository.sealed_payload_is_current(&sealed)? {
            return Err(CapsuleFailure::unavailable_terminal());
        }
        let final_master_key = core.key_provider.load().map_err(map_key_provider_error)?;
        let final_fingerprint =
            compute_permission_fingerprint(&final_master_key, &rechecked_facts)?;
        if !permission_fingerprint_matches(
            &sealed.metadata.permission_fingerprint,
            &final_fingerprint,
        ) {
            return Err(CapsuleFailure::source_access_changed());
        }
        Ok(LoadContextCapsuleValueV1 { capsule })
    }

    fn delete(
        &self,
        input: DeleteContextCapsuleInputV1,
    ) -> ContextCapsulePersistenceResultV1<DeleteContextCapsuleValueV1> {
        persistence_result((|| {
            input.validate_version()?;
            contracts::validate_identifier(&input.capsule_id)?;
            let mut core = self.lock()?;
            let key_provider = core.key_provider.clone();
            let deleted = core
                .repository
                .delete_with(&input.capsule_id, || delete_key(key_provider.as_ref()))?;
            Ok(DeleteContextCapsuleValueV1 { deleted })
        })())
    }

    fn clear(
        &self,
        input: ClearContextCapsulesInputV1,
    ) -> ContextCapsulePersistenceResultV1<ClearContextCapsulesValueV1> {
        persistence_result((|| {
            input.validate_version()?;
            let mut core = self.lock()?;
            let key_provider = core.key_provider.clone();
            let deleted_count = core
                .repository
                .clear_with(|| delete_key(key_provider.as_ref()))?;
            Ok(ClearContextCapsulesValueV1 { deleted_count })
        })())
    }
}

fn persistence_result<Value: Serialize>(
    result: Result<Value, CapsuleFailure>,
) -> ContextCapsulePersistenceResultV1<Value> {
    match result {
        Ok(value) => ContextCapsulePersistenceResultV1::success(value),
        Err(error) => ContextCapsulePersistenceResultV1::failure(error),
    }
}

fn map_key_provider_error(error: KeyProviderError) -> CapsuleFailure {
    match error {
        KeyProviderError::NotFound | KeyProviderError::Invalid => {
            CapsuleFailure::key_unavailable_terminal()
        }
        KeyProviderError::Unavailable => CapsuleFailure::key_unavailable(),
    }
}

fn delete_key(key_provider: &dyn KeyProvider) -> Result<(), CapsuleFailure> {
    match key_provider.delete() {
        Ok(()) | Err(KeyProviderError::NotFound) => Ok(()),
        Err(error) => Err(map_key_provider_error(error)),
    }
}

fn native_permission_facts(
    apple_bridge_enabled: bool,
    apple_consent_epoch: u64,
    apple_capabilities: Vec<AppleCapabilityAccessSnapshot>,
    sources: Vec<SourcePermissionSnapshot>,
    renderer: &RendererPermissionContextV1,
) -> Result<Vec<PermissionFact>, CapsuleFailure> {
    // Renderer settings are bound as defense-in-depth continuity state, not as
    // an authority source: a trusted webview supplies them and can replay them.
    // The native Apple gate, current Apple provider authorization statuses,
    // and Contextd source/grant snapshot are the security authority for this
    // persistence version.
    renderer.validate()?;
    if renderer.apple_bridge_enabled != apple_bridge_enabled
        || sources.len() > MAX_NATIVE_PERMISSION_SOURCES
    {
        return Err(CapsuleFailure::source_access_changed());
    }
    validate_apple_capability_snapshot(apple_bridge_enabled, &apple_capabilities)?;

    let mut facts = vec![
        PermissionFact::new("context-capsule", "contract-version", "1"),
        PermissionFact::new(
            "native-apple-bridge",
            "enabled",
            apple_bridge_enabled.to_string(),
        ),
        PermissionFact::new(
            "renderer-apple-bridge",
            "enabled",
            renderer.apple_bridge_enabled.to_string(),
        ),
    ];
    if apple_bridge_enabled {
        facts.push(PermissionFact::new(
            "native-apple-bridge",
            "consent-epoch",
            apple_consent_epoch.to_string(),
        ));
    }

    let mut trusted_roots = renderer.trusted_file_roots.clone();
    trusted_roots.sort();
    trusted_roots.dedup();
    facts.extend(
        trusted_roots
            .into_iter()
            .map(|root| PermissionFact::new("renderer-trusted-root", root, "enabled")),
    );
    if renderer.personal_file_index_path.is_empty() {
        facts.push(PermissionFact::new(
            "renderer-personal-index",
            "configured",
            "false",
        ));
    } else {
        facts.push(PermissionFact::new(
            "renderer-personal-index",
            renderer.personal_file_index_path.clone(),
            "enabled",
        ));
    }

    let mut renderer_sources = renderer.context_sources.clone();
    renderer_sources.sort_by_key(|source| source.id);
    for source in renderer_sources {
        facts.push(PermissionFact::new(
            "renderer-context-source-access",
            source.id.name(),
            source.access_mode.name(),
        ));
        facts.push(PermissionFact::new(
            "renderer-context-source-status",
            source.id.name(),
            source.status.name(),
        ));
    }

    for capability in apple_capabilities {
        facts.push(PermissionFact::new(
            "native-apple-capability-status",
            capability.id,
            capability.status,
        ));
    }

    let mut active_grant_count = 0_usize;
    for source in sources {
        let SourcePermissionSnapshot {
            source,
            effective_level,
            active_grants,
        } = source;
        active_grant_count = active_grant_count
            .checked_add(active_grants.len())
            .filter(|count| *count <= MAX_NATIVE_ACTIVE_GRANTS)
            .ok_or_else(CapsuleFailure::source_access_changed)?;
        let source_id = source.id;
        let adapter = source.adapter;
        let kind = source.kind;
        let root_uri = source.root_uri;
        validate_native_permission_value(&source_id, MAX_NATIVE_SOURCE_ID_BYTES)?;
        validate_native_permission_value(&adapter, MAX_NATIVE_SOURCE_DESCRIPTOR_BYTES)?;
        validate_native_permission_value(&kind, MAX_NATIVE_SOURCE_DESCRIPTOR_BYTES)?;
        if let Some(root_uri) = root_uri.as_deref() {
            validate_native_permission_value(root_uri, MAX_NATIVE_ROOT_URI_BYTES)?;
        }
        let canonical_config = canonical_permission_config(&source.config)?;
        facts.push(PermissionFact::new(
            "native-context-source-presence",
            source_id.clone(),
            "present",
        ));
        facts.push(PermissionFact::new(
            "native-context-source-adapter",
            source_id.clone(),
            adapter,
        ));
        facts.push(PermissionFact::new(
            "native-context-source-kind",
            source_id.clone(),
            kind,
        ));
        facts.push(PermissionFact::new(
            "native-context-source-level",
            source_id.clone(),
            effective_level.name(),
        ));
        facts.push(PermissionFact::new(
            "native-context-source-root-presence",
            source_id.clone(),
            if root_uri.is_some() { "present" } else { "absent" },
        ));
        if let Some(root_uri) = root_uri {
            facts.push(PermissionFact::new(
                "native-context-source-root",
                source_id.clone(),
                root_uri,
            ));
        }
        facts.push(PermissionFact::new(
            "native-context-source-config",
            source_id.clone(),
            canonical_config,
        ));
        for grant in active_grants {
            validate_native_permission_value(&grant.id, MAX_NATIVE_SOURCE_ID_BYTES)?;
            if grant.source_id != source_id {
                return Err(CapsuleFailure::source_access_changed());
            }
            let canonical_scope = canonical_permission_config(&grant.scope)?;
            facts.push(PermissionFact::new(
                "native-context-grant-level",
                grant.id.clone(),
                grant.level.name(),
            ));
            facts.push(PermissionFact::new(
                "native-context-grant-source",
                grant.id.clone(),
                source_id.clone(),
            ));
            facts.push(PermissionFact::new(
                "native-context-grant-scope",
                grant.id.clone(),
                canonical_scope,
            ));
            facts.push(PermissionFact::new(
                "native-context-grant-created",
                grant.id,
                grant.granted_at.to_string(),
            ));
        }
    }
    Ok(facts)
}

fn collect_apple_capability_access_snapshot(
) -> Result<Vec<AppleCapabilityAccessSnapshot>, CapsuleFailure> {
    let mut by_id = BTreeMap::new();
    for diagnostic in crate::apple::permissions::capability_diagnostics() {
        if NATIVE_APPLE_CAPABILITY_IDS.contains(&diagnostic.id.as_str())
            && by_id
                .insert(diagnostic.id.clone(), diagnostic.status)
                .is_some()
        {
            return Err(CapsuleFailure::source_access_changed());
        }
    }

    let snapshot = NATIVE_APPLE_CAPABILITY_IDS
        .iter()
        .map(|id| {
            by_id
                .remove(*id)
                .map(|status| AppleCapabilityAccessSnapshot {
                    id: (*id).to_string(),
                    status,
                })
                .ok_or_else(CapsuleFailure::source_access_changed)
        })
        .collect::<Result<Vec<_>, _>>()?;
    validate_apple_capability_snapshot(true, &snapshot)?;
    Ok(snapshot)
}

fn validate_apple_capability_snapshot(
    apple_bridge_enabled: bool,
    capabilities: &[AppleCapabilityAccessSnapshot],
) -> Result<(), CapsuleFailure> {
    if !apple_bridge_enabled {
        return if capabilities.is_empty() {
            Ok(())
        } else {
            Err(CapsuleFailure::source_access_changed())
        };
    }
    if capabilities.len() != NATIVE_APPLE_CAPABILITY_IDS.len() {
        return Err(CapsuleFailure::source_access_changed());
    }

    for (expected_id, capability) in NATIVE_APPLE_CAPABILITY_IDS.iter().zip(capabilities) {
        if capability.id != *expected_id
            || !matches!(
                capability.status.as_str(),
                "available" | "failed" | "needs-permission" | "not-implemented"
            )
        {
            return Err(CapsuleFailure::source_access_changed());
        }
    }
    Ok(())
}

fn validate_native_permission_value(
    value: &str,
    max_bytes: usize,
) -> Result<(), CapsuleFailure> {
    if value.is_empty()
        || value.trim() != value
        || value.as_bytes().len() > max_bytes
    {
        Err(CapsuleFailure::source_access_changed())
    } else {
        Ok(())
    }
}

fn canonical_permission_config(value: &JsonValue) -> Result<String, CapsuleFailure> {
    let bounded_probe = serde_json::to_vec(value)
        .map_err(|_| CapsuleFailure::source_access_changed())?;
    if bounded_probe.len() > MAX_NATIVE_CONFIG_BYTES {
        return Err(CapsuleFailure::source_access_changed());
    }
    let mut output = String::with_capacity(bounded_probe.len());
    append_canonical_json(value, &mut output)?;
    if output.len() > MAX_NATIVE_CONFIG_BYTES {
        return Err(CapsuleFailure::source_access_changed());
    }
    Ok(output)
}

fn append_canonical_json(value: &JsonValue, output: &mut String) -> Result<(), CapsuleFailure> {
    match value {
        JsonValue::Object(object) => {
            output.push('{');
            let mut keys = object.keys().collect::<Vec<_>>();
            keys.sort();
            for (index, key) in keys.into_iter().enumerate() {
                if index > 0 {
                    output.push(',');
                }
                output.push_str(
                    &serde_json::to_string(key)
                        .map_err(|_| CapsuleFailure::source_access_changed())?,
                );
                output.push(':');
                append_canonical_json(&object[key], output)?;
            }
            output.push('}');
        }
        JsonValue::Array(values) => {
            output.push('[');
            for (index, item) in values.iter().enumerate() {
                if index > 0 {
                    output.push(',');
                }
                append_canonical_json(item, output)?;
            }
            output.push(']');
        }
        scalar => output.push_str(
            &serde_json::to_string(scalar)
                .map_err(|_| CapsuleFailure::source_access_changed())?,
        ),
    }
    if output.len() > MAX_NATIVE_CONFIG_BYTES {
        return Err(CapsuleFailure::source_access_changed());
    }
    Ok(())
}

fn collect_permission_facts(
    contextd: &ContextdService,
    apple_gate: &AppleAppBridgeGate,
    durable_apple_authority: (u64, bool),
    renderer: &RendererPermissionContextV1,
) -> Result<Vec<PermissionFact>, CapsuleFailure> {
    let apple_snapshot = apple_gate.permission_snapshot();
    if !apple_snapshot.settled
        || (apple_snapshot.consent_epoch, apple_snapshot.durable_enabled)
            != durable_apple_authority
    {
        return Err(CapsuleFailure::source_access_changed());
    }
    // These diagnostics inspect current provider/TCC state without requesting
    // access or opening an Apple app. Bind only stable capability IDs and the
    // normalized status, never timestamps, paths, labels, or error text.
    let apple_capabilities = if apple_snapshot.enabled {
        collect_apple_capability_access_snapshot()?
    } else {
        Vec::new()
    };
    let sources = contextd
        .permission_snapshot()
        .map_err(|_| CapsuleFailure::source_access_changed())?;
    if apple_gate.permission_snapshot() != apple_snapshot {
        return Err(CapsuleFailure::source_access_changed());
    }
    native_permission_facts(
        apple_snapshot.enabled,
        apple_snapshot.consent_epoch,
        apple_capabilities,
        sources,
        renderer,
    )
}

#[tauri::command]
pub(crate) fn save_context_capsule(
    state: tauri::State<'_, ContextCapsuleService>,
    contextd: tauri::State<'_, ContextdService>,
    apple_gate: tauri::State<'_, AppleAppBridgeGate>,
    input: SaveContextCapsuleInputV1,
) -> ContextCapsulePersistenceResultV1<SaveContextCapsuleValueV1> {
    let durable_apple_authority = match state.load_apple_consent_authority() {
        Ok(authority) => authority,
        Err(error) => return ContextCapsulePersistenceResultV1::failure(error),
    };
    let permission_facts = match collect_permission_facts(
        &contextd,
        &apple_gate,
        durable_apple_authority,
        &input.permission_context,
    ) {
        Ok(facts) => facts,
        Err(error) => return ContextCapsulePersistenceResultV1::failure(error),
    };
    state.save(input, &permission_facts)
}

#[tauri::command]
pub(crate) fn list_context_capsule_headers(
    state: tauri::State<'_, ContextCapsuleService>,
    input: ListContextCapsuleHeadersInputV1,
) -> ContextCapsulePersistenceResultV1<ListContextCapsuleHeadersValueV1> {
    state.list_headers(input)
}

#[tauri::command]
pub(crate) fn load_context_capsule(
    state: tauri::State<'_, ContextCapsuleService>,
    contextd: tauri::State<'_, ContextdService>,
    apple_gate: tauri::State<'_, AppleAppBridgeGate>,
    input: LoadContextCapsuleInputV1,
) -> ContextCapsulePersistenceResultV1<LoadContextCapsuleValueV1> {
    let renderer = input.permission_context.clone();
    let durable_apple_authority = match state.load_apple_consent_authority() {
        Ok(authority) => authority,
        Err(error) => return ContextCapsulePersistenceResultV1::failure(error),
    };
    let permission_facts = match collect_permission_facts(
        &contextd,
        &apple_gate,
        durable_apple_authority,
        &renderer,
    ) {
        Ok(facts) => facts,
        Err(error) => return ContextCapsulePersistenceResultV1::failure(error),
    };
    state.load_with_permission_recheck(input, &permission_facts, || {
        let durable_apple_authority = state.load_apple_consent_authority()?;
        collect_permission_facts(
            &contextd,
            &apple_gate,
            durable_apple_authority,
            &renderer,
        )
    })
}

#[tauri::command]
pub(crate) fn delete_context_capsule(
    state: tauri::State<'_, ContextCapsuleService>,
    input: DeleteContextCapsuleInputV1,
) -> ContextCapsulePersistenceResultV1<DeleteContextCapsuleValueV1> {
    state.delete(input)
}

#[tauri::command]
pub(crate) fn clear_context_capsules(
    state: tauri::State<'_, ContextCapsuleService>,
    input: ClearContextCapsulesInputV1,
) -> ContextCapsulePersistenceResultV1<ClearContextCapsulesValueV1> {
    state.clear(input)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::context_capsules::{
        contracts::{
            ContextCapsulePersistenceErrorKindV1, LoadContextCapsuleInputV1,
            RendererContextAccessModeV1, RendererContextSourceIdV1,
            RendererContextSourcePermissionV1, RendererContextSourceStatusV1,
            SaveContextCapsuleInputV1,
        },
        crypto::{MASTER_KEY_BYTES, NONCE_BYTES},
    };
    use crate::contextd::{PermissionGrantRecord, PermissionLevel, SourceRecord};
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    const DURABLE_FIXTURE: &str =
        include_str!("../../../fixtures/context-capsules/v1/valid-durable-minimal.json");

    #[derive(Default)]
    struct FakeKeyState {
        key: Option<[u8; MASTER_KEY_BYTES]>,
        load_or_create_calls: usize,
        delete_calls: usize,
    }

    #[derive(Clone, Default)]
    struct FakeKeyProvider {
        state: Arc<Mutex<FakeKeyState>>,
    }

    impl FakeKeyProvider {
        fn remove_key(&self) {
            self.state.lock().unwrap().key = None;
        }

        fn snapshot(&self) -> (bool, usize, usize) {
            let state = self.state.lock().unwrap();
            (state.key.is_some(), state.load_or_create_calls, state.delete_calls)
        }
    }

    impl KeyProvider for FakeKeyProvider {
        fn load(&self) -> Result<[u8; MASTER_KEY_BYTES], KeyProviderError> {
            self.state
                .lock()
                .unwrap()
                .key
                .ok_or(KeyProviderError::NotFound)
        }

        fn load_or_create(&self) -> Result<[u8; MASTER_KEY_BYTES], KeyProviderError> {
            let mut state = self.state.lock().unwrap();
            state.load_or_create_calls += 1;
            Ok(*state.key.get_or_insert([41_u8; MASTER_KEY_BYTES]))
        }

        fn delete(&self) -> Result<(), KeyProviderError> {
            let mut state = self.state.lock().unwrap();
            state.delete_calls += 1;
            state.key = None;
            Ok(())
        }
    }

    #[derive(Default)]
    struct FakeNonceProvider {
        next: AtomicU64,
        issued: Mutex<Vec<[u8; NONCE_BYTES]>>,
    }

    impl NonceProvider for FakeNonceProvider {
        fn next_nonce(&self) -> Result<[u8; NONCE_BYTES], CapsuleFailure> {
            let sequence = self.next.fetch_add(1, Ordering::SeqCst) + 1;
            let mut nonce = [0_u8; NONCE_BYTES];
            nonce[NONCE_BYTES - 8..].copy_from_slice(&sequence.to_be_bytes());
            self.issued.lock().unwrap().push(nonce);
            Ok(nonce)
        }
    }

    struct FakeClock(AtomicU64);

    impl FakeClock {
        fn new(now_ms: u64) -> Self {
            Self(AtomicU64::new(now_ms))
        }

        fn set(&self, now_ms: u64) {
            self.0.store(now_ms, Ordering::SeqCst);
        }
    }

    impl Clock for FakeClock {
        fn now_ms(&self) -> Result<u64, CapsuleFailure> {
            Ok(self.0.load(Ordering::SeqCst))
        }
    }

    fn permission_context(roots: &[&str]) -> RendererPermissionContextV1 {
        RendererPermissionContextV1 {
            version: 1,
            apple_bridge_enabled: false,
            trusted_file_roots: roots.iter().map(|root| (*root).to_string()).collect(),
            personal_file_index_path: "/private/index.json".to_string(),
            context_sources: vec![RendererContextSourcePermissionV1 {
                id: RendererContextSourceIdV1::LocalFiles,
                access_mode: RendererContextAccessModeV1::Read,
                status: RendererContextSourceStatusV1::Ready,
            }],
        }
    }

    fn capsule() -> ContextCapsuleV1 {
        ContextCapsuleV1::from_json_bytes(DURABLE_FIXTURE.as_bytes()).unwrap()
    }

    fn capsule_at(captured_at: u64) -> ContextCapsuleV1 {
        let mut value = capsule();
        value.captured_at = captured_at;
        value.id = format!("context-capsule:durable:{captured_at}");
        value.workspace.session_id = format!("workspace:durable:{captured_at}");
        value
    }

    fn save_input(
        capsule: ContextCapsuleV1,
        permission_context: RendererPermissionContextV1,
    ) -> SaveContextCapsuleInputV1 {
        SaveContextCapsuleInputV1 {
            persistence_version: 1,
            capsule,
            permission_context,
        }
    }

    fn load_input(
        capsule_id: &str,
        permission_context: RendererPermissionContextV1,
    ) -> LoadContextCapsuleInputV1 {
        LoadContextCapsuleInputV1 {
            persistence_version: 1,
            capsule_id: capsule_id.to_string(),
            permission_context,
        }
    }

    fn test_service(
        now_ms: u64,
    ) -> (
        ContextCapsuleService,
        FakeKeyProvider,
        Arc<FakeNonceProvider>,
        Arc<FakeClock>,
    ) {
        let keys = FakeKeyProvider::default();
        let nonces = Arc::new(FakeNonceProvider::default());
        let clock = Arc::new(FakeClock::new(now_ms));
        let service = ContextCapsuleService::new(
            ContextCapsuleRepository::open_in_memory().unwrap(),
            Arc::new(keys.clone()),
            nonces.clone(),
            clock.clone(),
        )
        .unwrap();
        (service, keys, nonces, clock)
    }

    fn file_backed_test_service(
        path: PathBuf,
        now_ms: u64,
        keys: FakeKeyProvider,
    ) -> ContextCapsuleService {
        ContextCapsuleService::new(
            ContextCapsuleRepository::open(path).unwrap(),
            Arc::new(keys),
            Arc::new(FakeNonceProvider::default()),
            Arc::new(FakeClock::new(now_ms)),
        )
        .unwrap()
    }

    fn facts(context: &RendererPermissionContextV1) -> Vec<PermissionFact> {
        native_permission_facts(false, 0, Vec::new(), Vec::new(), context).unwrap()
    }

    fn apple_capabilities(status: &str) -> Vec<AppleCapabilityAccessSnapshot> {
        NATIVE_APPLE_CAPABILITY_IDS
            .iter()
            .map(|id| AppleCapabilityAccessSnapshot {
                id: (*id).to_string(),
                status: status.to_string(),
            })
            .collect()
    }

    fn native_source(root_uri: Option<&str>, config: JsonValue) -> SourcePermissionSnapshot {
        native_source_with_grant(root_uri, config, "grant:a")
    }

    fn native_source_with_grant(
        root_uri: Option<&str>,
        config: JsonValue,
        grant_id: &str,
    ) -> SourcePermissionSnapshot {
        SourcePermissionSnapshot {
            source: SourceRecord {
                id: "source:trusted-files".to_string(),
                adapter: "filesystem".to_string(),
                label: "Private label must not become a fact".to_string(),
                kind: "files".to_string(),
                root_uri: root_uri.map(str::to_string),
                detected_at: 1,
                health: "ready".to_string(),
                config,
            },
            effective_level: PermissionLevel::Content,
            active_grants: vec![PermissionGrantRecord {
                id: grant_id.to_string(),
                source_id: "source:trusted-files".to_string(),
                level: PermissionLevel::Content,
                scope: serde_json::json!({"paths": ["/trusted/a"]}),
                granted_at: 1,
                revoked_at: None,
                granted_via: Some("settings".to_string()),
            }],
        }
    }

    #[test]
    fn service_round_trips_with_fake_crypto_seams_and_unique_nonces() {
        let (service, _keys, nonces, _clock) = test_service(2_000);
        let context = permission_context(&["/trusted/a"]);
        let permission_facts = facts(&context);
        let first = capsule();
        let saved = service.save(save_input(first.clone(), context.clone()), &permission_facts);
        assert!(saved.ok);

        let loaded = service.load_with_permission_recheck(
            load_input(&first.id, context.clone()),
            &permission_facts,
            || Ok(permission_facts.clone()),
        );
        assert!(loaded.ok);
        assert_eq!(loaded.value.unwrap().capsule, first);

        let second = capsule_at(1_001);
        service.save(save_input(second, context), &permission_facts);
        let issued = nonces.issued.lock().unwrap();
        assert_eq!(issued.len(), 2);
        assert_ne!(issued[0], issued[1]);
    }

    #[test]
    fn renderer_root_removal_and_mid_load_authority_change_fail_closed() {
        let (service, _keys, _nonces, _clock) = test_service(2_000);
        let before = permission_context(&["/trusted/a", "/trusted/b"]);
        let after = permission_context(&["/trusted/b"]);
        let before_facts = facts(&before);
        let after_facts = facts(&after);
        let value = capsule();
        assert!(service
            .save(save_input(value.clone(), before.clone()), &before_facts)
            .ok);

        let removed = service.load_with_permission_recheck(
            load_input(&value.id, after.clone()),
            &after_facts,
            || Ok(after_facts.clone()),
        );
        assert_eq!(
            removed.error.unwrap().kind,
            ContextCapsulePersistenceErrorKindV1::SourceAccessChanged,
        );

        let raced = service.load_with_permission_recheck(
            load_input(&value.id, before),
            &before_facts,
            || Ok(after_facts),
        );
        assert_eq!(
            raced.error.unwrap().kind,
            ContextCapsulePersistenceErrorKindV1::SourceAccessChanged,
        );
    }

    #[test]
    fn permission_mismatch_is_rejected_before_ciphertext_is_opened() {
        let (service, _keys, _nonces, _clock) = test_service(2_000);
        let before = permission_context(&["/trusted/a"]);
        let after = permission_context(&["/trusted/b"]);
        let before_facts = facts(&before);
        let after_facts = facts(&after);
        let value = capsule();
        assert!(service
            .save(save_input(value.clone(), before), &before_facts)
            .ok);

        {
            let mut core = service.lock().unwrap();
            let mut sealed = core.repository.load(&value.id).unwrap();
            sealed.ciphertext[0] ^= 0xff;
            core.repository.save(&sealed, 2_000).unwrap();
        }

        let result = service.load_with_permission_recheck(
            load_input(&value.id, after),
            &after_facts,
            || panic!("permission mismatch must reject before the recheck"),
        );
        assert!(!result.ok);
        assert!(result.value.is_none());
        assert_eq!(
            result.error.unwrap().kind,
            ContextCapsulePersistenceErrorKindV1::SourceAccessChanged,
        );
    }

    #[test]
    fn expired_record_is_deleted_before_ciphertext_is_opened() {
        let (service, keys, _nonces, clock) = test_service(2_000);
        let context = permission_context(&["/trusted/a"]);
        let permission_facts = facts(&context);
        let value = capsule();
        assert!(service
            .save(
                save_input(value.clone(), context.clone()),
                &permission_facts,
            )
            .ok);

        {
            let mut core = service.lock().unwrap();
            let mut sealed = core.repository.load(&value.id).unwrap();
            sealed.ciphertext[0] ^= 0xff;
            core.repository.save(&sealed, 2_000).unwrap();
        }
        clock.set(value.captured_at + RETENTION_MS);

        let result = service.load_with_permission_recheck(
            load_input(&value.id, context),
            &permission_facts,
            || panic!("expired record must reject before the recheck"),
        );
        assert!(!result.ok);
        assert!(result.value.is_none());
        assert_eq!(
            result.error.unwrap().kind,
            ContextCapsulePersistenceErrorKindV1::Expired,
        );
        assert_eq!(keys.snapshot(), (false, 1, 2));
        assert!(service
            .lock()
            .unwrap()
            .repository
            .load(&value.id)
            .is_err());
    }

    #[test]
    fn cross_process_clear_and_delete_suppress_in_flight_reconstruction() {
        let context = permission_context(&["/trusted/a"]);
        let permission_facts = facts(&context);

        let clear_path = temp_database_path("cross-process-clear");
        remove_database(&clear_path);
        let clear_keys = FakeKeyProvider::default();
        let clear_service =
            file_backed_test_service(clear_path.clone(), 2_000, clear_keys.clone());
        let clear_value = capsule();
        assert!(clear_service
            .save(
                save_input(clear_value.clone(), context.clone()),
                &permission_facts,
            )
            .ok);
        let clear_result = clear_service.load_with_permission_recheck(
            load_input(&clear_value.id, context.clone()),
            &permission_facts,
            {
                let clear_path = clear_path.clone();
                let clear_keys = clear_keys.clone();
                let permission_facts = permission_facts.clone();
                move || {
                    let mut clearing = ContextCapsuleRepository::open(clear_path).unwrap();
                    assert_eq!(
                        clearing.clear_with(|| delete_key(&clear_keys)).unwrap(),
                        1,
                    );
                    Ok(permission_facts)
                }
            },
        );
        assert!(!clear_result.ok);
        assert!(clear_result.value.is_none());
        assert_eq!(
            clear_result.error.unwrap().kind,
            ContextCapsulePersistenceErrorKindV1::Unavailable,
        );
        drop(clear_service);
        remove_database(&clear_path);

        let delete_path = temp_database_path("cross-process-delete");
        remove_database(&delete_path);
        let delete_keys = FakeKeyProvider::default();
        let delete_service =
            file_backed_test_service(delete_path.clone(), 2_000, delete_keys);
        let delete_value = capsule();
        assert!(delete_service
            .save(
                save_input(delete_value.clone(), context.clone()),
                &permission_facts,
            )
            .ok);
        assert!(delete_service
            .save(
                save_input(capsule_at(1_001), context.clone()),
                &permission_facts,
            )
            .ok);
        let delete_result = delete_service.load_with_permission_recheck(
            load_input(&delete_value.id, context),
            &permission_facts,
            {
                let delete_path = delete_path.clone();
                let delete_id = delete_value.id.clone();
                let permission_facts = permission_facts.clone();
                move || {
                    let mut deleting = ContextCapsuleRepository::open(delete_path).unwrap();
                    assert!(deleting
                        .delete_with(&delete_id, || {
                            panic!("another encrypted row must keep the key generation alive")
                        })
                        .unwrap());
                    Ok(permission_facts)
                }
            },
        );
        assert!(!delete_result.ok);
        assert!(delete_result.value.is_none());
        let delete_error = delete_result.error.unwrap();
        assert_eq!(
            delete_error.kind,
            ContextCapsulePersistenceErrorKindV1::Unavailable,
        );
        assert!(!delete_error.retryable);
        drop(delete_service);
        remove_database(&delete_path);
    }

    #[test]
    fn apple_consent_epoch_survives_restart_and_off_on_invalidates_saved_capsule() {
        let (service, _keys, _nonces, _clock) = test_service(2_000);
        let initial_authority = service.load_apple_consent_authority().unwrap();
        let gate = AppleAppBridgeGate::with_consent_authority(
            initial_authority.0,
            initial_authority.1,
        );
        let mut renderer = permission_context(&["/trusted/a"]);
        renderer.apple_bridge_enabled = true;

        const SAVED_REVISION: u64 = 41;
        gate.set_enabled_with_consent_epoch(true, SAVED_REVISION, |expected, desired| {
            service
                .store_apple_consent_authority(expected, desired)
                .map_err(|_| "test persistence failure".to_string())
        })
        .unwrap();
        let saved_snapshot = gate.permission_snapshot();
        let saved_facts = native_permission_facts(
            saved_snapshot.enabled,
            saved_snapshot.consent_epoch,
            apple_capabilities("available"),
            Vec::new(),
            &renderer,
        )
        .unwrap();
        let value = capsule();
        assert!(service
            .save(
                save_input(value.clone(), renderer.clone()),
                &saved_facts,
            )
            .ok);

        let restarted_authority = service.load_apple_consent_authority().unwrap();
        let restarted_gate = AppleAppBridgeGate::with_consent_authority(
            restarted_authority.0,
            restarted_authority.1,
        );
        restarted_gate
            .set_enabled_with_consent_epoch(
                true,
                SAVED_REVISION + 100,
                |expected, desired| {
                    service
                        .store_apple_consent_authority(expected, desired)
                        .map_err(|_| "test persistence failure".to_string())
                },
            )
            .unwrap();
        let unchanged_snapshot = restarted_gate.permission_snapshot();
        let unchanged_facts = native_permission_facts(
            unchanged_snapshot.enabled,
            unchanged_snapshot.consent_epoch,
            apple_capabilities("available"),
            Vec::new(),
            &renderer,
        )
        .unwrap();
        let unchanged = service.load_with_permission_recheck(
            load_input(&value.id, renderer.clone()),
            &unchanged_facts,
            || Ok(unchanged_facts.clone()),
        );
        assert!(unchanged.ok, "ordinary restart must preserve Apple recovery");
        assert_eq!(unchanged.value.unwrap().capsule, value);

        restarted_gate
            .set_enabled_with_consent_epoch(
                true,
                SAVED_REVISION + 102,
                |expected, desired| {
                    service
                        .store_apple_consent_authority(expected, desired)
                        .map_err(|_| "test persistence failure".to_string())
                },
            )
            .unwrap();
        let late_off = restarted_gate
            .set_enabled_with_consent_epoch(
                false,
                SAVED_REVISION + 101,
                |expected, desired| {
                    service
                        .store_apple_consent_authority(expected, desired)
                        .map_err(|_| "test persistence failure".to_string())
                },
            )
            .unwrap();
        assert!(!late_off.accepted);
        assert!(late_off.enabled, "the newer ON transport state must win");
        restarted_gate
            .set_enabled_with_consent_epoch(
                false,
                SAVED_REVISION + 101,
                |_, _| panic!("duplicate OFF revision must not persist twice"),
            )
            .unwrap();
        let current_snapshot = restarted_gate.permission_snapshot();
        let current_facts = native_permission_facts(
            current_snapshot.enabled,
            current_snapshot.consent_epoch,
            apple_capabilities("available"),
            Vec::new(),
            &renderer,
        )
        .unwrap();

        assert_eq!(current_snapshot.revision, SAVED_REVISION + 102);
        assert_eq!(current_snapshot.consent_epoch, saved_snapshot.consent_epoch + 1);
        let result = service.load_with_permission_recheck(
            load_input(&value.id, renderer),
            &current_facts,
            || panic!("generation mismatch must reject before reconstruction"),
        );
        assert!(!result.ok);
        assert!(result.value.is_none());
        assert_eq!(
            result.error.unwrap().kind,
            ContextCapsulePersistenceErrorKindV1::SourceAccessChanged,
        );
    }

    #[test]
    fn native_source_root_and_config_scope_changes_invalidate_the_fingerprint() {
        let renderer = permission_context(&["/trusted/a"]);
        let before = native_permission_facts(
            false,
            0,
            Vec::new(),
            vec![native_source(
                Some("file:///trusted/a"),
                serde_json::json!({"bookmarkId": "bookmark-a", "recursive": true}),
            )],
            &renderer,
        )
        .unwrap();
        let changed_root = native_permission_facts(
            false,
            0,
            Vec::new(),
            vec![native_source(
                Some("file:///trusted/b"),
                serde_json::json!({"bookmarkId": "bookmark-a", "recursive": true}),
            )],
            &renderer,
        )
        .unwrap();
        let changed_config = native_permission_facts(
            false,
            0,
            Vec::new(),
            vec![native_source(
                Some("file:///trusted/a"),
                serde_json::json!({"bookmarkId": "bookmark-b", "recursive": true}),
            )],
            &renderer,
        )
        .unwrap();
        let literal_none_root = native_permission_facts(
            false,
            0,
            Vec::new(),
            vec![native_source(Some("<none>"), serde_json::json!({}))],
            &renderer,
        )
        .unwrap();
        let absent_root = native_permission_facts(
            false,
            0,
            Vec::new(),
            vec![native_source(None, serde_json::json!({}))],
            &renderer,
        )
        .unwrap();
        let key = [55_u8; MASTER_KEY_BYTES];
        let before = compute_permission_fingerprint(&key, &before).unwrap();
        assert_ne!(
            before,
            compute_permission_fingerprint(&key, &changed_root).unwrap()
        );
        assert_ne!(
            before,
            compute_permission_fingerprint(&key, &changed_config).unwrap()
        );
        assert_ne!(
            compute_permission_fingerprint(&key, &literal_none_root).unwrap(),
            compute_permission_fingerprint(&key, &absent_root).unwrap(),
        );
    }

    #[test]
    fn native_apple_authorization_change_invalidates_the_fingerprint() {
        let mut renderer = permission_context(&["/trusted/a"]);
        renderer.apple_bridge_enabled = true;
        let available = native_permission_facts(
            true,
            1,
            apple_capabilities("available"),
            Vec::new(),
            &renderer,
        )
        .unwrap();
        let mut narrowed = apple_capabilities("available");
        narrowed
            .iter_mut()
            .find(|capability| capability.id == "apple.calendar")
            .unwrap()
            .status = "needs-permission".to_string();
        let narrowed = native_permission_facts(true, 1, narrowed, Vec::new(), &renderer).unwrap();
        let key = [57_u8; MASTER_KEY_BYTES];
        assert_ne!(
            compute_permission_fingerprint(&key, &available).unwrap(),
            compute_permission_fingerprint(&key, &narrowed).unwrap(),
        );
    }

    #[test]
    fn replacing_an_active_grant_at_the_same_effective_level_invalidates_the_fingerprint() {
        let renderer = permission_context(&["/trusted/a"]);
        let grant_a = native_permission_facts(
            false,
            0,
            Vec::new(),
            vec![native_source_with_grant(
                Some("file:///trusted/a"),
                serde_json::json!({}),
                "grant:a",
            )],
            &renderer,
        )
        .unwrap();
        let grant_b = native_permission_facts(
            false,
            0,
            Vec::new(),
            vec![native_source_with_grant(
                Some("file:///trusted/a"),
                serde_json::json!({}),
                "grant:b",
            )],
            &renderer,
        )
        .unwrap();
        let key = [56_u8; MASTER_KEY_BYTES];
        assert_ne!(
            compute_permission_fingerprint(&key, &grant_a).unwrap(),
            compute_permission_fingerprint(&key, &grant_b).unwrap(),
        );
    }

    #[test]
    fn missing_key_expiry_and_clear_have_closed_lifecycle_behavior() {
        let (service, keys, _nonces, clock) = test_service(2_000);
        let context = permission_context(&["/trusted/a"]);
        let permission_facts = facts(&context);
        let value = capsule();
        assert!(service
            .save(save_input(value.clone(), context.clone()), &permission_facts)
            .ok);
        keys.remove_key();
        let second = capsule_at(1_001);
        let blocked_save = service.save(
            save_input(second, context.clone()),
            &permission_facts,
        );
        assert_eq!(
            blocked_save.error.unwrap().kind,
            ContextCapsulePersistenceErrorKindV1::KeyUnavailable,
        );
        assert_eq!(
            keys.snapshot().1,
            1,
            "an existing encrypted row must prevent creating a new key generation",
        );
        let missing = service.load_with_permission_recheck(
            load_input(&value.id, context.clone()),
            &permission_facts,
            || Ok(permission_facts.clone()),
        );
        let missing_error = missing.error.unwrap();
        assert_eq!(
            missing_error.kind,
            ContextCapsulePersistenceErrorKindV1::KeyUnavailable,
        );
        assert!(!missing_error.retryable);

        clock.set(value.captured_at + RETENTION_MS);
        let expired = service.save(save_input(value.clone(), context.clone()), &permission_facts);
        assert_eq!(
            expired.error.unwrap().kind,
            ContextCapsulePersistenceErrorKindV1::Expired,
        );
        assert_eq!(keys.snapshot().1, 1, "expired save must not create a key");

        let stale_clear = service.clear(ClearContextCapsulesInputV1 { persistence_version: 1 });
        assert_eq!(stale_clear.value.unwrap().deleted_count, 1);
        clock.set(2_000);
        assert!(service.save(save_input(value, context), &permission_facts).ok);
        let cleared = service.clear(ClearContextCapsulesInputV1 { persistence_version: 1 });
        assert!(cleared.ok);
        assert_eq!(cleared.value.unwrap().deleted_count, 1);
        assert_eq!(keys.snapshot(), (false, 2, 4));
        assert!(service
            .list_headers(ListContextCapsuleHeadersInputV1 { persistence_version: 1 })
            .value
            .unwrap()
            .headers
            .is_empty());
    }

    #[test]
    fn expiry_that_empties_the_store_rotates_the_master_key_generation() {
        let (service, keys, _nonces, clock) = test_service(2_000);
        let context = permission_context(&["/trusted/a"]);
        let permission_facts = facts(&context);
        let first = capsule();
        assert!(service
            .save(save_input(first.clone(), context.clone()), &permission_facts)
            .ok);
        assert_eq!(keys.snapshot(), (true, 1, 1));

        let now_ms = first.captured_at + RETENTION_MS + 1;
        clock.set(now_ms);
        let next = capsule_at(now_ms);
        assert!(service
            .save(save_input(next, context), &permission_facts)
            .ok);
        assert_eq!(
            keys.snapshot(),
            (true, 2, 2),
            "emptying the table must delete the old key before creating the next generation",
        );
    }

    #[test]
    fn capsule_key_rotation_does_not_reset_apple_consent_authority() {
        let (service, keys, _nonces, _clock) = test_service(2_000);
        service
            .store_apple_consent_authority((0, false), (0, true))
            .unwrap();
        service
            .store_apple_consent_authority((0, true), (1, false))
            .unwrap();
        let context = permission_context(&["/trusted/a"]);
        let permission_facts = facts(&context);
        assert!(service
            .save(save_input(capsule(), context), &permission_facts)
            .ok);
        assert!(service
            .clear(ClearContextCapsulesInputV1 {
                persistence_version: 1,
            })
            .ok);

        assert_eq!(keys.snapshot().0, false);
        assert_eq!(service.load_apple_consent_authority().unwrap(), (1, false));
    }

    fn temp_database_path(label: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!(
            "adaptive-surface-context-service-{label}-{}-{unique}.sqlite3",
            std::process::id(),
        ))
    }

    fn remove_database(path: &std::path::Path) {
        for candidate in [
            path.to_path_buf(),
            PathBuf::from(format!("{}-wal", path.display())),
            PathBuf::from(format!("{}-shm", path.display())),
        ] {
            let _ = fs::remove_file(candidate);
        }
    }
}
