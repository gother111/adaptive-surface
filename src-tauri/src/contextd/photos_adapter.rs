use super::audit_log::{self, AuditEventInput};
use super::context_index::{
    self, delete_context_objects_by_external_ids, ContextEvidence, ContextObject,
    ContextObjectFreshness, ContextObjectPrivacy, ContextObjectProvenance,
    ContextObjectRetrieval, ContextObjectSource, ContextObjectTime,
};
use super::permission_ledger::PermissionLevel;
use super::source_registry::{self, SourceInput, SourceRecord};
use super::{epoch_ms, new_id, ContextdError, ContextdResult, ContextdService};
use crate::providers::photos_provider::{self, ProviderPhotoAlbum, ProviderPhotoAsset};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::Instant;

pub const PHOTOS_SOURCE_ID: &str = "app:com.apple.Photos";

const PHOTOS_ADAPTER: &str = "photos";
const PHOTOS_BUNDLE_ID: &str = "com.apple.Photos";
const PHOTOS_EXTRACTOR_VERSION: &str = "photos-photokit-metadata-v1";
const MAX_ASSETS_PER_RUN: usize = 10_000;
const MAX_ALBUMS_PER_RUN: usize = 2_000;
const DAY_MS: u64 = 86_400_000;

#[derive(Debug, Clone, PartialEq)]
pub struct PhotoAssetRecord {
    pub local_identifier: String,
    pub creation_at: Option<u64>,
    pub modification_at: Option<u64>,
    pub pixel_width: u32,
    pub pixel_height: u32,
    pub location: Option<PhotoLocation>,
    pub favorite: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PhotoLocation {
    pub lat: f64,
    pub lon: f64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PhotoAlbumRecord {
    pub title: String,
    pub local_identifier: String,
    pub asset_local_identifiers: Vec<String>,
}

pub trait PhotosSource {
    fn assets(&self, max_assets: usize) -> Result<Vec<PhotoAssetRecord>, String>;
    fn albums(&self, max_albums: usize) -> Result<Vec<PhotoAlbumRecord>, String>;
}

#[derive(Debug, Clone, Copy, Default)]
pub struct ProviderPhotosSource;

impl PhotosSource for ProviderPhotosSource {
    fn assets(&self, max_assets: usize) -> Result<Vec<PhotoAssetRecord>, String> {
        photos_provider::list_assets(max_assets)
            .map_err(|error| error.message())?
            .into_iter()
            .map(provider_asset_to_record)
            .collect()
    }

    fn albums(&self, max_albums: usize) -> Result<Vec<PhotoAlbumRecord>, String> {
        Ok(photos_provider::list_albums(max_albums)
            .map_err(|error| error.message())?
            .into_iter()
            .map(provider_album_to_record)
            .collect())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PhotosSyncSummary {
    pub fetched: usize,
    pub indexed: usize,
    pub updated: usize,
    pub removed: usize,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum PhotosSyncRunStatus {
    Queued,
    Running,
    Completed,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PhotosSyncRunState {
    pub run_id: String,
    pub source_id: String,
    pub status: PhotosSyncRunStatus,
    pub started_at: u64,
    pub completed_at: Option<u64>,
    pub last_summary: Option<PhotosSyncSummary>,
    pub error: Option<String>,
}

pub type PhotosSyncRegistry = Arc<Mutex<HashMap<String, PhotosSyncRunState>>>;

pub fn new_sync_registry() -> PhotosSyncRegistry {
    Arc::new(Mutex::new(HashMap::new()))
}

pub fn sync_photos(
    service: &ContextdService,
    source: &dyn PhotosSource,
) -> ContextdResult<PhotosSyncSummary> {
    let started = Instant::now();
    let photos_source = resolve_or_create_photos_source(service)?;
    service.ensure_level(&photos_source.id, PermissionLevel::Preview)?;

    let assets = source
        .assets(MAX_ASSETS_PER_RUN)
        .map_err(|error| ContextdError::new(format!("photos sync failed: {error}")))?;
    let albums = source
        .albums(MAX_ALBUMS_PER_RUN)
        .map_err(|error| ContextdError::new(format!("photos album sync failed: {error}")))?;
    let album_index = PhotoAlbumIndex::from_albums(albums);

    let mut seen_external_ids = HashSet::new();
    let mut summary = PhotosSyncSummary {
        fetched: assets.len(),
        indexed: 0,
        updated: 0,
        removed: 0,
        duration_ms: 0,
    };

    let mut index = service.index()?;
    let connection = index.connection_mut();
    for record in assets {
        if record.local_identifier.trim().is_empty() {
            continue;
        }
        if !seen_external_ids.insert(record.local_identifier.clone()) {
            continue;
        }
        let album_titles = album_index.titles_for(&record.local_identifier);
        let album_ids = album_index.ids_for(&record.local_identifier);
        let object = photo_asset_to_context_object(
            &photos_source.id,
            &record,
            &album_titles,
            &album_ids,
            epoch_ms(),
        );
        let fts_tokens = object.retrieval.lexical_tokens.clone();
        let result = upsert_photo_context_object(connection, object, &fts_tokens, record.creation_at)?;
        match result {
            PhotoUpsertStatus::Inserted => summary.indexed += 1,
            PhotoUpsertStatus::Updated => summary.updated += 1,
        }
    }

    let existing_ids = photos_external_ids(connection)?;
    let stale_ids = existing_ids
        .into_iter()
        .filter(|external_id| !seen_external_ids.contains(external_id))
        .collect::<Vec<_>>();
    summary.removed = delete_context_objects_by_external_ids(connection, PHOTOS_ADAPTER, &stale_ids)?;
    summary.duration_ms = started.elapsed().as_millis() as u64;

    audit_log::append(
        connection,
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "photos.sync".to_string(),
            object_id: None,
            source_id: Some(photos_source.id),
            details: json!(summary),
        },
    )?;

    Ok(summary)
}

pub(crate) fn resolve_or_create_photos_source(
    service: &ContextdService,
) -> ContextdResult<SourceRecord> {
    let index = service.index()?;
    match source_registry::get_source(index.connection(), PHOTOS_SOURCE_ID) {
        Ok(source) => Ok(source),
        Err(_) => source_registry::upsert_source(index.connection(), photos_source_input()),
    }
}

fn photos_source_input() -> SourceInput {
    SourceInput {
        id: Some(PHOTOS_SOURCE_ID.to_string()),
        adapter: "app".to_string(),
        label: "Photos".to_string(),
        kind: "app".to_string(),
        root_uri: Some(PHOTOS_BUNDLE_ID.to_string()),
        health: "available".to_string(),
        config: json!({
            "connectorRecipe": {
                "adapter": "photos.photokit",
                "kind": "app",
                "recommendedPack": "Event Memory",
                "recommendedConnector": "Grant Photos metadata access"
            },
            "detection": {
                "level": 0,
                "method": "photos-adapter"
            }
        }),
    }
}

fn provider_asset_to_record(asset: ProviderPhotoAsset) -> Result<PhotoAssetRecord, String> {
    let creation_at = asset
        .creation_date
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(parse_photokit_iso_epoch_ms)
        .transpose()
        .map_err(|error| format!("invalid Photos asset creationDate for {}: {error}", asset.local_identifier))?;
    let modification_at = asset
        .modification_date
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(parse_photokit_iso_epoch_ms)
        .transpose()
        .map_err(|error| format!("invalid Photos asset modificationDate for {}: {error}", asset.local_identifier))?;

    Ok(PhotoAssetRecord {
        local_identifier: asset.local_identifier,
        creation_at,
        modification_at,
        pixel_width: asset.pixel_width,
        pixel_height: asset.pixel_height,
        location: asset.location.map(|location| PhotoLocation {
            lat: location.lat,
            lon: location.lon,
        }),
        favorite: asset.favorite,
    })
}

fn provider_album_to_record(album: ProviderPhotoAlbum) -> PhotoAlbumRecord {
    PhotoAlbumRecord {
        title: album.title,
        local_identifier: album.local_identifier,
        asset_local_identifiers: album.asset_local_identifiers,
    }
}

struct PhotoAlbumIndex {
    titles_by_asset: HashMap<String, Vec<String>>,
    ids_by_asset: HashMap<String, Vec<String>>,
}

impl PhotoAlbumIndex {
    fn from_albums(albums: Vec<PhotoAlbumRecord>) -> Self {
        let mut titles_by_asset: HashMap<String, Vec<String>> = HashMap::new();
        let mut ids_by_asset: HashMap<String, Vec<String>> = HashMap::new();
        for album in albums {
            let Some(title) = non_empty_string(album.title) else {
                continue;
            };
            let album_id = non_empty_string(album.local_identifier);
            for asset_id in album.asset_local_identifiers {
                let Some(asset_id) = non_empty_string(asset_id) else {
                    continue;
                };
                push_unique(&mut titles_by_asset.entry(asset_id.clone()).or_default(), title.clone());
                if let Some(album_id) = album_id.clone() {
                    push_unique(&mut ids_by_asset.entry(asset_id).or_default(), album_id);
                }
            }
        }
        Self {
            titles_by_asset,
            ids_by_asset,
        }
    }

    fn titles_for(&self, asset_id: &str) -> Vec<String> {
        self.titles_by_asset.get(asset_id).cloned().unwrap_or_default()
    }

    fn ids_for(&self, asset_id: &str) -> Vec<String> {
        self.ids_by_asset.get(asset_id).cloned().unwrap_or_default()
    }
}

fn photo_asset_to_context_object(
    source_id: &str,
    record: &PhotoAssetRecord,
    album_titles: &[String],
    album_ids: &[String],
    indexed_at: u64,
) -> ContextObject {
    // Title choice: prefer the first album title because PhotoKit metadata does
    // not expose a filename here without reading asset resources. Fall back to
    // the capture date so repeated "IMG" rows remain scannable.
    let title = photo_title(record, album_titles);
    let captured_at = record.creation_at;
    let query_time = record.creation_at.or(record.modification_at);
    let sensitivity = if record.location.is_some() { "medium" } else { "low" };
    let lexical_tokens = lexical_tokens_for_photo(&title, album_titles, captured_at);

    ContextObject {
        id: format!(
            "photo:asset:{}",
            sanitize_identifier(&record.local_identifier)
        ),
        kind: "photo".to_string(),
        source: ContextObjectSource {
            adapter: PHOTOS_ADAPTER.to_string(),
            external_id: record.local_identifier.clone(),
            uri: Some(format!(
                "photos://asset/{}",
                sanitize_identifier(&record.local_identifier)
            )),
            permission_scope: json!({
                "sourceId": source_id,
                "bundleId": PHOTOS_BUNDLE_ID,
                "level": "preview",
                "metadataOnly": true,
                "pixelData": false,
                "faceData": false,
            }),
        },
        title,
        text_preview: None,
        summary: None,
        time: ContextObjectTime {
            created_at: captured_at,
            // The current retrieval planner filters non-event objects through
            // modifiedAt. For Photos metadata rows this stores capture time as
            // the queryable timestamp; the actual PhotoKit modification date is
            // retained in rankHints and freshness.sourceUpdatedAt.
            modified_at: query_time,
            last_used_at: None,
            event_start: None,
            event_end: None,
        },
        entities: json!({
            "people": [],
            "places": [],
        }),
        media: json!({
            "type": "image",
            "pixelWidth": record.pixel_width,
            "pixelHeight": record.pixel_height,
            "attributes": {
                "albumTitles": album_titles,
                "albumIdentifiers": album_ids,
                "capturedAt": captured_at,
                "photoKitModificationAt": record.modification_at,
                "favorite": record.favorite,
                "gps": record.location.as_ref().map(|location| json!({
                    "lat": location.lat,
                    "lon": location.lon,
                })),
            }
        }),
        retrieval: ContextObjectRetrieval {
            lexical_tokens,
            embedding_ids: Vec::new(),
            rank_hints: json!({
                "sourceId": source_id,
                "extension": "heic",
                "extensionSource": "photo-kind-default-no-file-read",
                "albumTitles": album_titles,
                "albumIdentifiers": album_ids,
                "capturedAt": captured_at,
                "photoKitModificationAt": record.modification_at,
                "pixelWidth": record.pixel_width,
                "pixelHeight": record.pixel_height,
                "favorite": record.favorite,
                "hasGps": record.location.is_some(),
            }),
            confidence: 0.78,
        },
        privacy: ContextObjectPrivacy {
            sensitivity: sensitivity.to_string(),
            local_only: true,
            redaction_policy: "photos-metadata-only".to_string(),
        },
        provenance: ContextObjectProvenance {
            indexed_at,
            extractor_version: PHOTOS_EXTRACTOR_VERSION.to_string(),
            evidence: vec![ContextEvidence {
                kind: "photos-metadata".to_string(),
                label: "Photos library metadata".to_string(),
                uri: None,
                snippet: None,
            }],
        },
        freshness: ContextObjectFreshness {
            source_updated_at: record.modification_at.or(record.creation_at),
            indexed_at,
            extraction_version: PHOTOS_EXTRACTOR_VERSION.to_string(),
            embedding_version: None,
            stale_after: None,
            last_verified_at: Some(indexed_at),
        },
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PhotoUpsertStatus {
    Inserted,
    Updated,
}

fn upsert_photo_context_object(
    connection: &rusqlite::Connection,
    mut object: ContextObject,
    fts_tokens: &[String],
    captured_at: Option<u64>,
) -> ContextdResult<PhotoUpsertStatus> {
    let existing_id = connection
        .query_row(
            "select id
             from context_objects
             where adapter = ?1 and external_id = ?2",
            params![&object.source.adapter, &object.source.external_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(context_index::sqlite_error("could not read existing photo context object"))?;

    let status = if let Some(existing_id) = existing_id {
        object.id = existing_id;
        PhotoUpsertStatus::Updated
    } else {
        PhotoUpsertStatus::Inserted
    };
    let mut json_payload = serde_json::to_value(&object)
        .map_err(context_index::json_error("could not serialize photo context object payload"))?;
    if let Some(captured_at) = captured_at {
        if let Some(time) = json_payload.get_mut("time").and_then(Value::as_object_mut) {
            time.insert("capturedAt".to_string(), json!(captured_at));
        }
    }
    let json_payload = serde_json::to_string(&json_payload)
        .map_err(context_index::json_error("could not serialize photo context object payload"))?;
    let local_only = if object.privacy.local_only { 1_i64 } else { 0_i64 };
    let extension = object
        .retrieval
        .rank_hints
        .get("extension")
        .and_then(Value::as_str)
        .unwrap_or("heic")
        .to_string();

    connection
        .execute(
            "insert into context_objects
             (id, kind, adapter, external_id, uri, title, text_preview, summary,
              json_payload, created_at, modified_at, last_used_at, extension, event_start, event_end,
              sensitivity, local_only, indexed_at, extractor_version, stale_after)
             values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)
             on conflict(adapter, external_id) do update set
               kind = excluded.kind,
               uri = excluded.uri,
               title = excluded.title,
               text_preview = excluded.text_preview,
               summary = excluded.summary,
               json_payload = excluded.json_payload,
               created_at = excluded.created_at,
               modified_at = excluded.modified_at,
               last_used_at = excluded.last_used_at,
               extension = excluded.extension,
               event_start = excluded.event_start,
               event_end = excluded.event_end,
               sensitivity = excluded.sensitivity,
               local_only = excluded.local_only,
               indexed_at = excluded.indexed_at,
               extractor_version = excluded.extractor_version,
               stale_after = excluded.stale_after",
            params![
                &object.id,
                &object.kind,
                &object.source.adapter,
                &object.source.external_id,
                &object.source.uri,
                &object.title,
                &object.text_preview,
                &object.summary,
                &json_payload,
                object.time.created_at.map(|value| value as i64),
                object.time.modified_at.map(|value| value as i64),
                object.time.last_used_at.map(|value| value as i64),
                &extension,
                object.time.event_start.map(|value| value as i64),
                object.time.event_end.map(|value| value as i64),
                &object.privacy.sensitivity,
                local_only,
                object.provenance.indexed_at as i64,
                &object.provenance.extractor_version,
                object.freshness.stale_after.map(|value| value as i64),
            ],
        )
        .map_err(context_index::sqlite_error("could not upsert photo context object"))?;

    sync_photo_fts(connection, &object, fts_tokens)?;
    Ok(status)
}

fn sync_photo_fts(
    connection: &rusqlite::Connection,
    object: &ContextObject,
    fts_tokens: &[String],
) -> ContextdResult<()> {
    connection
        .execute("delete from context_fts where object_id = ?1", params![&object.id])
        .map_err(context_index::sqlite_error("could not clear photo FTS row"))?;
    connection
        .execute(
            "insert into context_fts (object_id, title, text_preview, summary)
             values (?1, ?2, ?3, ?4)",
            params![
                &object.id,
                &object.title,
                &fts_tokens.join(" "),
                object.summary.clone().unwrap_or_default(),
            ],
        )
        .map_err(context_index::sqlite_error("could not insert photo FTS row"))?;
    Ok(())
}

fn photos_external_ids(connection: &rusqlite::Connection) -> ContextdResult<Vec<String>> {
    let mut statement = connection
        .prepare(
            "select external_id
             from context_objects
             where kind = 'photo'
               and adapter = 'photos'",
        )
        .map_err(context_index::sqlite_error("could not prepare photo listing"))?;
    let rows = statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(context_index::sqlite_error("could not query photo objects"))?;
    let mut external_ids = Vec::new();
    for row in rows {
        external_ids.push(row.map_err(context_index::sqlite_error(
            "could not read photo external id",
        ))?);
    }
    Ok(external_ids)
}

pub(crate) fn set_sync_state(
    registry: &PhotosSyncRegistry,
    update: impl FnOnce(Option<PhotosSyncRunState>) -> PhotosSyncRunState,
) -> ContextdResult<()> {
    let mut registry = registry
        .lock()
        .map_err(|_| ContextdError::retryable("contextd photos sync registry lock was poisoned"))?;
    let previous = registry.remove(PHOTOS_SOURCE_ID);
    registry.insert(PHOTOS_SOURCE_ID.to_string(), update(previous));
    Ok(())
}

impl ContextdService {
    pub fn start_photos_sync(&self) -> ContextdResult<String> {
        let source = resolve_or_create_photos_source(self)?;
        self.ensure_level(&source.id, PermissionLevel::Preview)?;
        let run_id = new_id("photos-sync");
        let db_path = self
            .index_path()
            .ok_or_else(|| ContextdError::new("background photos sync requires a file-backed context index"))?;
        let previous_summary = {
            let registry = self.photos_syncs()?;
            match registry.get(PHOTOS_SOURCE_ID) {
                Some(state)
                    if matches!(
                        state.status,
                        PhotosSyncRunStatus::Queued | PhotosSyncRunStatus::Running
                    ) =>
                {
                    return Err(ContextdError::retryable(
                        "photos sync is already active".to_string(),
                    ));
                }
                Some(state) => state.last_summary.clone(),
                None => None,
            }
        };

        let queued_state = PhotosSyncRunState {
            run_id: run_id.clone(),
            source_id: source.id,
            status: PhotosSyncRunStatus::Queued,
            started_at: epoch_ms(),
            completed_at: None,
            last_summary: previous_summary,
            error: None,
        };
        {
            let mut registry = self.photos_syncs()?;
            registry.insert(PHOTOS_SOURCE_ID.to_string(), queued_state);
        }

        let registry = Arc::clone(&self.photos_sync_registry);
        let thread_run_id = run_id.clone();
        thread::spawn(move || {
            let _ = set_sync_state(&registry, |previous| PhotosSyncRunState {
                run_id: thread_run_id.clone(),
                source_id: PHOTOS_SOURCE_ID.to_string(),
                status: PhotosSyncRunStatus::Running,
                started_at: previous
                    .as_ref()
                    .map(|state| state.started_at)
                    .unwrap_or_else(epoch_ms),
                completed_at: None,
                last_summary: previous.and_then(|state| state.last_summary),
                error: None,
            });

            let provider = ProviderPhotosSource;
            let result = ContextdService::open(db_path)
                .and_then(|service| sync_photos(&service, &provider));
            let completed_at = epoch_ms();
            let final_run_id = thread_run_id.clone();
            let _ = set_sync_state(&registry, move |previous| {
                let started_at = previous
                    .as_ref()
                    .map(|state| state.started_at)
                    .unwrap_or(completed_at);
                match result {
                    Ok(summary) => PhotosSyncRunState {
                        run_id: final_run_id,
                        source_id: PHOTOS_SOURCE_ID.to_string(),
                        status: PhotosSyncRunStatus::Completed,
                        started_at,
                        completed_at: Some(completed_at),
                        last_summary: Some(summary),
                        error: None,
                    },
                    Err(error) => PhotosSyncRunState {
                        run_id: final_run_id,
                        source_id: PHOTOS_SOURCE_ID.to_string(),
                        status: PhotosSyncRunStatus::Failed,
                        started_at,
                        completed_at: Some(completed_at),
                        last_summary: previous.and_then(|state| state.last_summary),
                        error: Some(error.message),
                    },
                }
            });
        });

        Ok(run_id)
    }

    pub fn get_photos_sync_status(&self) -> ContextdResult<Option<PhotosSyncRunState>> {
        let registry = self.photos_syncs()?;
        Ok(registry.get(PHOTOS_SOURCE_ID).cloned())
    }

    pub(crate) fn photos_syncs(
        &self,
    ) -> ContextdResult<MutexGuard<'_, HashMap<String, PhotosSyncRunState>>> {
        self.photos_sync_registry
            .lock()
            .map_err(|_| ContextdError::retryable("contextd photos sync registry lock was poisoned"))
    }
}

fn photo_title(record: &PhotoAssetRecord, album_titles: &[String]) -> String {
    let date = record
        .creation_at
        .map(format_epoch_date)
        .unwrap_or_else(|| "undated".to_string());
    if let Some(album_title) = album_titles.first() {
        format!("IMG in {album_title} ({date})")
    } else {
        format!("IMG {date}")
    }
}

fn lexical_tokens_for_photo(title: &str, album_titles: &[String], captured_at: Option<u64>) -> Vec<String> {
    let mut tokens = Vec::new();
    push_tokens(title, &mut tokens);
    for album_title in album_titles {
        push_tokens(album_title, &mut tokens);
    }
    for value in ["photo", "photos", "picture", "pictures", "image"] {
        push_unique(&mut tokens, value.to_string());
    }
    if let Some(captured_at) = captured_at {
        let (year, month, _day) = civil_from_epoch_ms(captured_at);
        push_unique(&mut tokens, year.to_string());
        push_unique(&mut tokens, format!("{year}-{month:02}"));
        push_unique(&mut tokens, month_name(month).to_ascii_lowercase());
    }
    tokens
}

fn push_tokens(value: &str, tokens: &mut Vec<String>) {
    let mut current = String::new();
    for character in value.chars() {
        if character.is_alphanumeric() || character == '_' {
            current.push(character.to_ascii_lowercase());
        } else if !current.is_empty() {
            push_unique(tokens, std::mem::take(&mut current));
        }
    }
    if !current.is_empty() {
        push_unique(tokens, current);
    }
}

fn push_unique(tokens: &mut Vec<String>, token: String) {
    if token.is_empty() || tokens.iter().any(|existing| existing == &token) {
        return;
    }
    tokens.push(token);
}

fn non_empty_string(value: String) -> Option<String> {
    let trimmed = value.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_string())
}

fn sanitize_identifier(value: &str) -> String {
    let sanitized = value
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() || matches!(character, '-' | '_' | '.') {
                character
            } else {
                '-'
            }
        })
        .collect::<String>();
    if sanitized.is_empty() {
        "unknown".to_string()
    } else {
        sanitized
    }
}

fn parse_photokit_iso_epoch_ms(value: &str) -> Result<u64, String> {
    let value = value.trim();
    if value.len() < 20 {
        return Err("expected ISO-8601 date-time".to_string());
    }

    let year = parse_i32(&value[0..4], "year")?;
    expect_char(value, 4, '-')?;
    let month = parse_u32(&value[5..7], "month")?;
    expect_char(value, 7, '-')?;
    let day = parse_u32(&value[8..10], "day")?;
    let separator = value
        .as_bytes()
        .get(10)
        .copied()
        .ok_or_else(|| "missing date-time separator".to_string())?;
    if separator != b'T' && separator != b' ' {
        return Err("expected T date-time separator".to_string());
    }
    let hour = parse_u32(&value[11..13], "hour")?;
    expect_char(value, 13, ':')?;
    let minute = parse_u32(&value[14..16], "minute")?;
    expect_char(value, 16, ':')?;
    let second = parse_u32(&value[17..19], "second")?;
    validate_date_time_parts(year, month, day, hour, minute, second)?;

    let mut cursor = 19;
    let mut millis = 0_i128;
    if value.as_bytes().get(cursor).copied() == Some(b'.') {
        cursor += 1;
        let fraction_start = cursor;
        while value
            .as_bytes()
            .get(cursor)
            .copied()
            .map(|byte| byte.is_ascii_digit())
            .unwrap_or(false)
        {
            cursor += 1;
        }
        let fraction = &value[fraction_start..cursor];
        if !fraction.is_empty() {
            let padded = format!("{fraction:0<3}");
            millis = parse_u32(&padded[..3], "fractional seconds")? as i128;
        }
    }

    let offset_seconds = parse_timezone_offset_seconds(&value[cursor..])?;
    let days = days_from_civil(year, month, day) as i128;
    let local_seconds = days * 86_400
        + hour as i128 * 3_600
        + minute as i128 * 60
        + second as i128;
    let utc_millis = (local_seconds - offset_seconds as i128) * 1_000 + millis;
    if utc_millis < 0 {
        return Err("date-time before Unix epoch is not supported".to_string());
    }
    Ok(utc_millis as u64)
}

fn parse_timezone_offset_seconds(value: &str) -> Result<i64, String> {
    if value == "Z" || value == "z" {
        return Ok(0);
    }
    if value.is_empty() {
        return Ok(0);
    }
    if value.len() != 6 {
        return Err("expected Z or +/-HH:MM timezone".to_string());
    }
    let sign = match &value[0..1] {
        "+" => 1_i64,
        "-" => -1_i64,
        _ => return Err("expected timezone sign".to_string()),
    };
    let hour = parse_u32(&value[1..3], "timezone hour")?;
    expect_char(value, 3, ':')?;
    let minute = parse_u32(&value[4..6], "timezone minute")?;
    if hour > 23 || minute > 59 {
        return Err("timezone offset is out of range".to_string());
    }
    Ok(sign * (hour as i64 * 3_600 + minute as i64 * 60))
}

fn parse_i32(value: &str, label: &str) -> Result<i32, String> {
    value.parse::<i32>().map_err(|_| format!("invalid {label}"))
}

fn parse_u32(value: &str, label: &str) -> Result<u32, String> {
    value.parse::<u32>().map_err(|_| format!("invalid {label}"))
}

fn expect_char(value: &str, index: usize, expected: char) -> Result<(), String> {
    match value.as_bytes().get(index).copied() {
        Some(byte) if byte == expected as u8 => Ok(()),
        _ => Err(format!("expected '{expected}' at byte {index}")),
    }
}

fn validate_date_time_parts(
    year: i32,
    month: u32,
    day: u32,
    hour: u32,
    minute: u32,
    second: u32,
) -> Result<(), String> {
    if !(1..=12).contains(&month) {
        return Err("month is out of range".to_string());
    }
    if day == 0 || day > days_in_month(year, month) {
        return Err("day is out of range".to_string());
    }
    if hour > 23 || minute > 59 || second > 60 {
        return Err("time is out of range".to_string());
    }
    Ok(())
}

fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap_year(year) => 29,
        2 => 28,
        _ => 30,
    }
}

fn is_leap_year(year: i32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

fn days_from_civil(year: i32, month: u32, day: u32) -> i64 {
    let year = year as i64 - if month <= 2 { 1 } else { 0 };
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let year_of_era = year - era * 400;
    let month = month as i64;
    let day = day as i64;
    let day_of_year = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5
        + day
        - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

fn civil_from_epoch_ms(epoch_ms: u64) -> (i32, u32, u32) {
    civil_from_days((epoch_ms / DAY_MS) as i64)
}

fn civil_from_days(days: i64) -> (i32, u32, u32) {
    let days = days + 719_468;
    let era = if days >= 0 { days } else { days - 146_096 } / 146_097;
    let day_of_era = days - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_prime = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_prime + 2) / 5 + 1;
    let month = month_prime + if month_prime < 10 { 3 } else { -9 };
    let year = year + if month <= 2 { 1 } else { 0 };
    (year as i32, month as u32, day as u32)
}

fn format_epoch_date(epoch_ms: u64) -> String {
    let (year, month, day) = civil_from_epoch_ms(epoch_ms);
    format!("{} {day}, {year}", month_name(month))
}

fn month_name(month: u32) -> &'static str {
    match month {
        1 => "January",
        2 => "February",
        3 => "March",
        4 => "April",
        5 => "May",
        6 => "June",
        7 => "July",
        8 => "August",
        9 => "September",
        10 => "October",
        11 => "November",
        _ => "December",
    }
}

#[cfg(test)]
#[derive(Debug, Clone)]
pub(crate) struct FixturePhotosSource {
    assets: Vec<PhotoAssetRecord>,
    albums: Vec<PhotoAlbumRecord>,
    error: Option<String>,
}

#[cfg(test)]
impl FixturePhotosSource {
    fn new(assets: Vec<PhotoAssetRecord>, albums: Vec<PhotoAlbumRecord>) -> Self {
        Self {
            assets,
            albums,
            error: None,
        }
    }
}

#[cfg(test)]
impl PhotosSource for FixturePhotosSource {
    fn assets(&self, max_assets: usize) -> Result<Vec<PhotoAssetRecord>, String> {
        if let Some(error) = &self.error {
            return Err(error.clone());
        }
        Ok(self.assets.iter().take(max_assets).cloned().collect())
    }

    fn albums(&self, max_albums: usize) -> Result<Vec<PhotoAlbumRecord>, String> {
        if let Some(error) = &self.error {
            return Err(error.clone());
        }
        Ok(self.albums.iter().take(max_albums).cloned().collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contextd::audit_log;
    use crate::contextd::context_compiler::{
        RetrievalIntent, RetrievalSurfaceHint, RetrievalTimeConstraint,
        RetrieveTargetKind,
    };
    use crate::contextd::context_index::{
        count_context_objects, list_context_objects, upsert_context_object,
    };
    use crate::contextd::entity_graph;
    use crate::contextd::permission_ledger::{self, PermissionGrantRequest};

    const OCT_2025_START: u64 = 1_759_276_800_000;
    const OCT_14_2025: u64 = OCT_2025_START + 13 * DAY_MS;
    const OCT_15_2025: u64 = OCT_2025_START + 14 * DAY_MS;
    const OCT_16_2025: u64 = OCT_2025_START + 15 * DAY_MS;
    const HOUR_MS: u64 = 3_600_000;

    #[test]
    fn denial_below_preview_is_audited() {
        let service = ContextdService::in_memory();
        grant_photos_level(&service, PermissionLevel::Metadata);

        let error = sync_photos(
            &service,
            &FixturePhotosSource::new(vec![fixture_asset("asset-1", OCT_15_2025)], Vec::new()),
        )
        .expect_err("metadata grant should not satisfy photos preview sync");

        assert!(error.message.contains("permission denied"));
        let index = service.index().expect("index should lock");
        assert_eq!(
            count_context_objects(index.connection()).expect("objects should count"),
            0
        );
        let audit_events = audit_log::query_recent(index.connection(), 10).expect("audit should query");
        assert!(audit_events
            .iter()
            .any(|event| event.action == "permission.denied"
                && event.source_id.as_deref() == Some(PHOTOS_SOURCE_ID)));
    }

    #[test]
    fn happy_path_indexes_assets_gps_sensitivity_and_album_tokens() {
        let service = ContextdService::in_memory();
        grant_photos_level(&service, PermissionLevel::Preview);
        let mut asset = fixture_asset("asset-oct-15", OCT_15_2025);
        asset.location = Some(PhotoLocation {
            lat: 59.3293,
            lon: 18.0686,
        });

        let summary = sync_photos(
            &service,
            &FixturePhotosSource::new(
                vec![asset],
                vec![fixture_album(
                    "album-conference",
                    "October Conference",
                    vec!["asset-oct-15"],
                )],
            ),
        )
        .expect("photos sync should run");

        assert_eq!(summary.fetched, 1);
        assert_eq!(summary.indexed, 1);
        assert_eq!(summary.updated, 0);
        assert_eq!(summary.removed, 0);

        let results = service
            .search(crate::contextd::ContextQuery {
                text: Some("conference".to_string()),
                kinds: vec!["photo".to_string()],
                limit: 10,
                ..crate::contextd::ContextQuery::default()
            })
            .expect("search should run");
        assert_eq!(results.len(), 1);
        let object = &results[0].object;
        assert_eq!(object.kind, "photo");
        assert_eq!(object.privacy.sensitivity, "medium");
        assert_eq!(object.retrieval.rank_hints["albumTitles"], json!(["October Conference"]));
        assert_eq!(object.retrieval.rank_hints["capturedAt"].as_u64(), Some(OCT_15_2025));

        let raw = raw_payload(&service, "asset-oct-15");
        assert_eq!(raw["time"]["capturedAt"].as_u64(), Some(OCT_15_2025));
        assert_eq!(raw["media"]["attributes"]["gps"]["lat"].as_f64(), Some(59.3293));
        assert_eq!(
            raw["provenance"]["evidence"][0]["label"].as_str(),
            Some("Photos library metadata")
        );
    }

    #[test]
    fn photos_without_gps_are_low_sensitivity() {
        let service = ContextdService::in_memory();
        grant_photos_level(&service, PermissionLevel::Preview);

        sync_photos(
            &service,
            &FixturePhotosSource::new(vec![fixture_asset("asset-no-gps", OCT_15_2025)], Vec::new()),
        )
        .expect("photos sync should run");

        let objects = list_context_objects(service.index().expect("index should lock").connection())
            .expect("objects should list");
        assert_eq!(objects[0].privacy.sensitivity, "low");
    }

    #[test]
    fn resync_updates_existing_assets_and_removes_missing_assets() {
        let service = ContextdService::in_memory();
        grant_photos_level(&service, PermissionLevel::Preview);

        let first = sync_photos(
            &service,
            &FixturePhotosSource::new(
                vec![
                    fixture_asset("asset-a", OCT_15_2025),
                    fixture_asset("asset-b", OCT_16_2025),
                ],
                Vec::new(),
            ),
        )
        .expect("first sync should run");
        assert_eq!(first.indexed, 2);

        let second = sync_photos(
            &service,
            &FixturePhotosSource::new(vec![fixture_asset("asset-a", OCT_16_2025)], Vec::new()),
        )
        .expect("second sync should run");
        assert_eq!(second.indexed, 0);
        assert_eq!(second.updated, 1);
        assert_eq!(second.removed, 1);

        let index = service.index().expect("index should lock");
        let objects = list_context_objects(index.connection()).expect("objects should list");
        assert_eq!(objects.len(), 1);
        assert_eq!(objects[0].source.external_id, "asset-a");
    }

    #[test]
    fn compiler_returns_event_group_containing_linked_photo() {
        let service = ContextdService::in_memory();
        grant_photos_level(&service, PermissionLevel::Preview);
        insert_event(
            &service,
            "event-october-conference",
            "October Conference",
            OCT_14_2025,
            OCT_16_2025 + HOUR_MS,
        );
        sync_photos(
            &service,
            &FixturePhotosSource::new(
                vec![fixture_asset("asset-oct-15", OCT_15_2025)],
                vec![fixture_album(
                    "album-conference",
                    "October Conference",
                    vec!["asset-oct-15"],
                )],
            ),
        )
        .expect("photos sync should run");
        entity_graph::rebuild_graph(&service).expect("graph should rebuild");

        let retrieval = service
            .retrieve(RetrievalIntent {
                target_kinds: vec![RetrieveTargetKind::Photo, RetrieveTargetKind::Document],
                qualifiers: vec!["conference".to_string()],
                time_constraint: RetrievalTimeConstraint::default(),
                surface_hint: RetrievalSurfaceHint::AssetBrowser,
                confidence: 0.85,
                raw_utterance: "show me my October conference pictures and documents".to_string(),
                ..default_intent()
            })
            .expect("retrieval should run");

        let group = retrieval
            .event_groups
            .iter()
            .find(|group| group.event.object.id == "event-october-conference")
            .expect("event group should exist");
        assert!(group
            .member_object_ids
            .contains(&"photo:asset:asset-oct-15".to_string()));
        assert_eq!(group.member_counts_by_kind.get("photo"), Some(&1));
    }

    #[test]
    fn parses_photokit_iso_dates_with_offsets_and_fractional_seconds() {
        assert_eq!(
            parse_photokit_iso_epoch_ms("1970-01-01T00:00:00Z").expect("epoch should parse"),
            0
        );
        assert_eq!(
            parse_photokit_iso_epoch_ms("1970-01-01T01:00:00+01:00")
                .expect("offset should parse"),
            0
        );
        assert_eq!(
            parse_photokit_iso_epoch_ms("1970-01-01T00:00:00.250Z")
                .expect("fraction should parse"),
            250
        );
    }

    fn grant_photos_level(service: &ContextdService, level: PermissionLevel) {
        let source = resolve_or_create_photos_source(service).expect("source should register");
        let mut index = service.index().expect("index should lock");
        permission_ledger::grant(
            index.connection_mut(),
            PermissionGrantRequest {
                source_id: source.id,
                level,
                scope: json!({
                    "bundleId": PHOTOS_BUNDLE_ID,
                    "level": level.name(),
                    "metadataOnly": true,
                }),
                granted_via: Some("unit-test".to_string()),
            },
        )
        .expect("grant should insert");
    }

    fn fixture_asset(id: &str, creation_at: u64) -> PhotoAssetRecord {
        PhotoAssetRecord {
            local_identifier: id.to_string(),
            creation_at: Some(creation_at),
            modification_at: Some(creation_at + HOUR_MS),
            pixel_width: 4032,
            pixel_height: 3024,
            location: None,
            favorite: false,
        }
    }

    fn fixture_album(id: &str, title: &str, asset_ids: Vec<&str>) -> PhotoAlbumRecord {
        PhotoAlbumRecord {
            title: title.to_string(),
            local_identifier: id.to_string(),
            asset_local_identifiers: asset_ids.into_iter().map(ToOwned::to_owned).collect(),
        }
    }

    fn raw_payload(service: &ContextdService, external_id: &str) -> Value {
        let index = service.index().expect("index should lock");
        let payload = index
            .connection()
            .query_row(
                "select json_payload from context_objects where adapter = 'photos' and external_id = ?1",
                params![external_id],
                |row| row.get::<_, String>(0),
            )
            .expect("raw payload should load");
        serde_json::from_str(&payload).expect("payload should parse")
    }

    fn insert_event(
        service: &ContextdService,
        id: &str,
        title: &str,
        event_start: u64,
        event_end: u64,
    ) {
        let object = ContextObject {
            id: id.to_string(),
            kind: "event".to_string(),
            source: ContextObjectSource {
                adapter: "calendar".to_string(),
                external_id: id.to_string(),
                uri: Some(format!("calendar://event/{id}")),
                permission_scope: json!({
                    "sourceId": "app:com.apple.iCal",
                    "level": "preview",
                }),
            },
            title: title.to_string(),
            text_preview: None,
            summary: None,
            time: ContextObjectTime {
                created_at: None,
                modified_at: None,
                last_used_at: None,
                event_start: Some(event_start),
                event_end: Some(event_end),
            },
            entities: json!({}),
            media: json!({}),
            retrieval: ContextObjectRetrieval {
                lexical_tokens: token_words(title),
                embedding_ids: Vec::new(),
                rank_hints: json!({
                    "sourceId": "app:com.apple.iCal",
                }),
                confidence: 0.9,
            },
            privacy: ContextObjectPrivacy {
                sensitivity: "medium".to_string(),
                local_only: true,
                redaction_policy: "fixture".to_string(),
            },
            provenance: ContextObjectProvenance {
                indexed_at: event_start,
                extractor_version: "fixture".to_string(),
                evidence: vec![ContextEvidence {
                    kind: "calendar-event".to_string(),
                    label: "calendar event from Work".to_string(),
                    uri: None,
                    snippet: None,
                }],
            },
            freshness: ContextObjectFreshness {
                source_updated_at: Some(event_start),
                indexed_at: event_start,
                extraction_version: "fixture".to_string(),
                embedding_version: None,
                stale_after: None,
                last_verified_at: Some(event_start),
            },
        };
        let index = service.index().expect("index should lock");
        upsert_context_object(index.connection(), object, &token_words(title))
            .expect("event fixture should upsert");
    }

    fn default_intent() -> RetrievalIntent {
        RetrievalIntent {
            action: "retrieve".to_string(),
            target_kinds: Vec::new(),
            qualifiers: Vec::new(),
            time_constraint: RetrievalTimeConstraint::default(),
            surface_hint: RetrievalSurfaceHint::None,
            confidence: 0.0,
            raw_utterance: String::new(),
        }
    }

    fn token_words(value: &str) -> Vec<String> {
        let mut tokens = Vec::new();
        let mut current = String::new();
        for character in value.chars() {
            if character.is_alphanumeric() || character == '_' {
                current.push(character.to_ascii_lowercase());
            } else if !current.is_empty() {
                tokens.push(std::mem::take(&mut current));
            }
        }
        if !current.is_empty() {
            tokens.push(current);
        }
        tokens
    }
}
