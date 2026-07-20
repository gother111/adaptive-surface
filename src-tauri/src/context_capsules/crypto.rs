use super::contracts::{
    validate_identifier, CapsuleFailure, CONTEXT_CAPSULE_VERSION, JS_MAX_SAFE_INTEGER,
    MAX_PLAINTEXT_BYTES,
};
use ring::{
    aead,
    hkdf,
    hmac,
    rand::{SecureRandom, SystemRandom},
};
#[cfg(target_os = "macos")]
use std::borrow::Cow;

pub const MASTER_KEY_BYTES: usize = 32;
pub const NONCE_BYTES: usize = 12;
pub const AEAD_TAG_BYTES: usize = 16;
pub const MAX_CIPHERTEXT_BYTES: usize = MAX_PLAINTEXT_BYTES + AEAD_TAG_BYTES;
pub const ENVELOPE_VERSION: u8 = 1;
const CRYPTO_SUITE_VERSION: u8 = 1;
const KEY_VERSION: u8 = 1;
const HKDF_SALT: &[u8] = b"AdaptiveSurface.ContextCapsules.HKDF.Salt.v1";
const AEAD_INFO: &[u8] = b"com.adaptivesurface.desktop/context-capsules/aead/v1";
const FINGERPRINT_INFO: &[u8] =
    b"com.adaptivesurface.desktop/context-capsules/permission-fingerprint/v1";
const AAD_DOMAIN: &[u8] = b"AdaptiveSurface.ContextCapsuleEnvelope.AAD.v1";
const PERMISSION_DOMAIN: &[u8] = b"AdaptiveSurface.ContextCapsulePermissions.v1";

/// Each build flavor has a deliberately stable service namespace; changing it
/// would orphan that flavor's encrypted capsules. Tests inject a fake provider
/// and never touch Keychain.
pub const KEYCHAIN_SERVICE: &str = crate::app_flavor::CONTEXT_CAPSULE_KEYCHAIN_SERVICE;
pub const KEYCHAIN_ACCOUNT: &str = "master-key-v1";

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct PermissionFact {
    pub family: String,
    pub subject: String,
    pub value: String,
}

impl PermissionFact {
    pub fn new(family: impl Into<String>, subject: impl Into<String>, value: impl Into<String>) -> Self {
        Self {
            family: family.into(),
            subject: subject.into(),
            value: value.into(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EnvelopeMetadataV1 {
    pub envelope_version: u8,
    pub capsule_version: u8,
    pub capsule_id: String,
    pub captured_at_ms: u64,
    pub expires_at_ms: u64,
    pub permission_fingerprint: String,
    pub created_at_ms: u64,
    pub updated_at_ms: u64,
}

impl EnvelopeMetadataV1 {
    pub fn validate(&self) -> Result<(), CapsuleFailure> {
        if self.envelope_version != ENVELOPE_VERSION || self.capsule_version != CONTEXT_CAPSULE_VERSION {
            return Err(CapsuleFailure::unsupported_version());
        }
        self.validate_aad_shape()?;
        if self.created_at_ms > self.updated_at_ms {
            return Err(CapsuleFailure::corrupt());
        }
        Ok(())
    }

    fn validate_aad_shape(&self) -> Result<(), CapsuleFailure> {
        validate_identifier(&self.capsule_id)?;
        if self.expires_at_ms < self.captured_at_ms
            || self.captured_at_ms > JS_MAX_SAFE_INTEGER
            || self.expires_at_ms > JS_MAX_SAFE_INTEGER
            || self.created_at_ms > JS_MAX_SAFE_INTEGER
            || self.updated_at_ms > JS_MAX_SAFE_INTEGER
            || self.permission_fingerprint.len() != 64
            || !self.permission_fingerprint.bytes().all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
        {
            return Err(CapsuleFailure::corrupt());
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SealedPayloadV1 {
    pub metadata: EnvelopeMetadataV1,
    pub ciphertext: Vec<u8>,
    pub nonce: [u8; NONCE_BYTES],
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum KeyProviderError {
    NotFound,
    Invalid,
    Unavailable,
}

pub trait KeyProvider: Send + Sync {
    fn load(&self) -> Result<[u8; MASTER_KEY_BYTES], KeyProviderError>;
    fn load_or_create(&self) -> Result<[u8; MASTER_KEY_BYTES], KeyProviderError>;
    fn delete(&self) -> Result<(), KeyProviderError>;
}

pub trait NonceProvider: Send + Sync {
    fn next_nonce(&self) -> Result<[u8; NONCE_BYTES], CapsuleFailure>;
}

#[derive(Default)]
pub struct SystemNonceProvider;

impl NonceProvider for SystemNonceProvider {
    fn next_nonce(&self) -> Result<[u8; NONCE_BYTES], CapsuleFailure> {
        let mut nonce = [0_u8; NONCE_BYTES];
        SystemRandom::new()
            .fill(&mut nonce)
            .map_err(|_| CapsuleFailure::unavailable())?;
        Ok(nonce)
    }
}

#[derive(Default)]
pub struct MacOsKeychainKeyProvider;

#[cfg(target_os = "macos")]
impl KeyProvider for MacOsKeychainKeyProvider {
    fn load(&self) -> Result<[u8; MASTER_KEY_BYTES], KeyProviderError> {
        use security_framework::passwords::generic_password;
        use security_framework_sys::base::errSecItemNotFound;

        let service = keychain_service()?;
        match generic_password(nonsynchronizable_keychain_options(service.as_ref())) {
            Ok(bytes) => decode_master_key(bytes),
            Err(error) if error.code() == errSecItemNotFound => Err(KeyProviderError::NotFound),
            Err(_) => Err(KeyProviderError::Unavailable),
        }
    }

    fn load_or_create(&self) -> Result<[u8; MASTER_KEY_BYTES], KeyProviderError> {
        match self.load() {
            Ok(key) => Ok(key),
            Err(KeyProviderError::Unavailable) => Err(KeyProviderError::Unavailable),
            Err(KeyProviderError::Invalid) => Err(KeyProviderError::Invalid),
            Err(KeyProviderError::NotFound) => {
                let mut key = [0_u8; MASTER_KEY_BYTES];
                SystemRandom::new()
                    .fill(&mut key)
                    .map_err(|_| KeyProviderError::Unavailable)?;
                let service = keychain_service()?;
                match add_nonsynchronizable_key_if_absent(service.as_ref(), &key)? {
                    AtomicKeyAdd::Added | AtomicKeyAdd::AlreadyExists => {
                        // Always use the stored winner. A racing process can
                        // never be overwritten by this creation path.
                        self.load()
                    }
                }
            }
        }
    }

    fn delete(&self) -> Result<(), KeyProviderError> {
        use security_framework::passwords::delete_generic_password_options;
        use security_framework_sys::base::errSecItemNotFound;

        let service = keychain_service()?;
        match delete_generic_password_options(nonsynchronizable_keychain_options(
            service.as_ref(),
        )) {
            Ok(()) => Ok(()),
            Err(error) if error.code() == errSecItemNotFound => Ok(()),
            Err(_) => Err(KeyProviderError::Unavailable),
        }
    }
}

#[cfg(target_os = "macos")]
fn nonsynchronizable_keychain_options(
    service: &str,
) -> security_framework::passwords::PasswordOptions {
    let mut options =
        security_framework::passwords::PasswordOptions::new_generic_password(
            service,
            KEYCHAIN_ACCOUNT,
        );
    options.set_access_synchronized(Some(false));
    options
}

#[cfg(target_os = "macos")]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum AtomicKeyAdd {
    Added,
    AlreadyExists,
}

#[cfg(target_os = "macos")]
fn add_nonsynchronizable_key_if_absent(
    service: &str,
    key: &[u8; MASTER_KEY_BYTES],
) -> Result<AtomicKeyAdd, KeyProviderError> {
    use core_foundation::{
        base::TCFType,
        boolean::CFBoolean,
        data::CFData,
        dictionary::CFDictionary,
        string::CFString,
    };
    use security_framework_sys::{
        base::{errSecDuplicateItem, errSecSuccess},
        item::{
            kSecAttrAccount, kSecAttrService, kSecAttrSynchronizable, kSecClass,
            kSecClassGenericPassword, kSecValueData,
        },
        keychain_item::SecItemAdd,
    };

    let attributes = vec![
        (
            unsafe { CFString::wrap_under_get_rule(kSecClass) },
            unsafe { CFString::wrap_under_get_rule(kSecClassGenericPassword) }.into_CFType(),
        ),
        (
            unsafe { CFString::wrap_under_get_rule(kSecAttrService) },
            CFString::from(service).into_CFType(),
        ),
        (
            unsafe { CFString::wrap_under_get_rule(kSecAttrAccount) },
            CFString::from(KEYCHAIN_ACCOUNT).into_CFType(),
        ),
        (
            unsafe { CFString::wrap_under_get_rule(kSecAttrSynchronizable) },
            CFBoolean::from(false).into_CFType(),
        ),
        (
            unsafe { CFString::wrap_under_get_rule(kSecValueData) },
            CFData::from_buffer(key).into_CFType(),
        ),
    ];
    let attributes = CFDictionary::from_CFType_pairs(&attributes);
    let status = unsafe {
        SecItemAdd(attributes.as_concrete_TypeRef(), std::ptr::null_mut())
    };
    if status == errSecSuccess {
        Ok(AtomicKeyAdd::Added)
    } else if status == errSecDuplicateItem {
        Ok(AtomicKeyAdd::AlreadyExists)
    } else {
        Err(KeyProviderError::Unavailable)
    }
}

#[cfg(target_os = "macos")]
fn keychain_service() -> Result<Cow<'static, str>, KeyProviderError> {
    #[cfg(debug_assertions)]
    if let Some(value) = std::env::var_os("ADAPTIVE_SURFACE_QA_KEYCHAIN_SERVICE") {
        let value = value.into_string().map_err(|_| KeyProviderError::Unavailable)?;
        validate_qa_keychain_service(&value)?;
        return Ok(Cow::Owned(value));
    }
    Ok(Cow::Borrowed(KEYCHAIN_SERVICE))
}

#[cfg(all(target_os = "macos", debug_assertions))]
fn validate_qa_keychain_service(value: &str) -> Result<(), KeyProviderError> {
    const QA_SERVICE_PREFIX: &str = "com.adaptivesurface.desktop.qa.context-capsules.";
    if !value.starts_with(QA_SERVICE_PREFIX)
        || value.len() == QA_SERVICE_PREFIX.len()
        || value.trim() != value
        || value.len() > 255
    {
        Err(KeyProviderError::Unavailable)
    } else {
        Ok(())
    }
}

#[cfg(not(target_os = "macos"))]
impl KeyProvider for MacOsKeychainKeyProvider {
    fn load(&self) -> Result<[u8; MASTER_KEY_BYTES], KeyProviderError> {
        Err(KeyProviderError::Unavailable)
    }

    fn load_or_create(&self) -> Result<[u8; MASTER_KEY_BYTES], KeyProviderError> {
        Err(KeyProviderError::Unavailable)
    }

    fn delete(&self) -> Result<(), KeyProviderError> {
        Err(KeyProviderError::Unavailable)
    }
}

#[cfg(target_os = "macos")]
fn decode_master_key(bytes: Vec<u8>) -> Result<[u8; MASTER_KEY_BYTES], KeyProviderError> {
    bytes.try_into().map_err(|_| KeyProviderError::Invalid)
}

pub fn compute_permission_fingerprint(
    master_key: &[u8; MASTER_KEY_BYTES],
    facts: &[PermissionFact],
) -> Result<String, CapsuleFailure> {
    let key = derive_key(master_key, FINGERPRINT_INFO)?;
    let message = canonical_permission_facts(facts);
    let tag = hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256, &key), &message);
    Ok(hex_encode(tag.as_ref()))
}

pub fn permission_fingerprint_matches(expected: &str, actual: &str) -> bool {
    const COMPARISON_KEY: &[u8] = b"AdaptiveSurface.ContextCapsule.ConstantTimeCompare.v1";
    let key = hmac::Key::new(hmac::HMAC_SHA256, COMPARISON_KEY);
    let expected_tag = hmac::sign(&key, expected.as_bytes());
    hmac::verify(&key, actual.as_bytes(), expected_tag.as_ref()).is_ok()
}

pub fn seal_payload(
    master_key: &[u8; MASTER_KEY_BYTES],
    nonce: [u8; NONCE_BYTES],
    metadata: EnvelopeMetadataV1,
    plaintext: &[u8],
) -> Result<SealedPayloadV1, CapsuleFailure> {
    metadata.validate()?;
    if plaintext.len() > MAX_PLAINTEXT_BYTES {
        return Err(CapsuleFailure::corrupt());
    }
    let aad = canonical_aad(&metadata);
    let key_bytes = derive_key(master_key, AEAD_INFO)?;
    let unbound = aead::UnboundKey::new(&aead::AES_256_GCM, &key_bytes)
        .map_err(|_| CapsuleFailure::key_unavailable())?;
    let key = aead::LessSafeKey::new(unbound);
    let mut ciphertext = plaintext.to_vec();
    key.seal_in_place_append_tag(
        aead::Nonce::assume_unique_for_key(nonce),
        aead::Aad::from(aad),
        &mut ciphertext,
    )
    .map_err(|_| CapsuleFailure::corrupt())?;
    Ok(SealedPayloadV1 { metadata, ciphertext, nonce })
}

pub fn open_payload(
    master_key: &[u8; MASTER_KEY_BYTES],
    sealed: &SealedPayloadV1,
) -> Result<Vec<u8>, CapsuleFailure> {
    // Only bounded encoding shape is checked before AEAD verification. Version
    // and policy fields are not trusted until their canonical AAD authenticates.
    sealed.metadata.validate_aad_shape()?;
    if sealed.ciphertext.len() < AEAD_TAG_BYTES
        || sealed.ciphertext.len() > MAX_CIPHERTEXT_BYTES
    {
        return Err(CapsuleFailure::corrupt());
    }
    let aad = canonical_aad(&sealed.metadata);
    let key_bytes = derive_key(master_key, AEAD_INFO)?;
    let unbound = aead::UnboundKey::new(&aead::AES_256_GCM, &key_bytes)
        .map_err(|_| CapsuleFailure::key_unavailable())?;
    let key = aead::LessSafeKey::new(unbound);
    let mut in_out = sealed.ciphertext.clone();
    let plaintext_len = key
        .open_in_place(
            aead::Nonce::assume_unique_for_key(sealed.nonce),
            aead::Aad::from(aad),
            &mut in_out,
        )
        .map_err(|_| CapsuleFailure::corrupt())?
        .len();
    in_out.truncate(plaintext_len);
    sealed.metadata.validate()?;
    Ok(in_out)
}

fn derive_key(
    master_key: &[u8; MASTER_KEY_BYTES],
    info: &[u8],
) -> Result<[u8; MASTER_KEY_BYTES], CapsuleFailure> {
    struct KeyLength;
    impl hkdf::KeyType for KeyLength {
        fn len(&self) -> usize { MASTER_KEY_BYTES }
    }

    let salt = hkdf::Salt::new(hkdf::HKDF_SHA256, HKDF_SALT);
    let prk = salt.extract(master_key);
    let info_parts = [info];
    let okm = prk
        .expand(&info_parts, KeyLength)
        .map_err(|_| CapsuleFailure::key_unavailable())?;
    let mut output = [0_u8; MASTER_KEY_BYTES];
    okm.fill(&mut output)
        .map_err(|_| CapsuleFailure::key_unavailable())?;
    Ok(output)
}

fn canonical_aad(metadata: &EnvelopeMetadataV1) -> Vec<u8> {
    let mut output = Vec::with_capacity(256);
    append_bytes(&mut output, AAD_DOMAIN);
    output.push(CRYPTO_SUITE_VERSION);
    output.push(KEY_VERSION);
    output.push(metadata.envelope_version);
    output.push(metadata.capsule_version);
    append_string(&mut output, &metadata.capsule_id);
    output.extend_from_slice(&metadata.captured_at_ms.to_be_bytes());
    output.extend_from_slice(&metadata.expires_at_ms.to_be_bytes());
    append_string(&mut output, &metadata.permission_fingerprint);
    output.extend_from_slice(&metadata.created_at_ms.to_be_bytes());
    output.extend_from_slice(&metadata.updated_at_ms.to_be_bytes());
    output
}

fn canonical_permission_facts(facts: &[PermissionFact]) -> Vec<u8> {
    let mut ordered = facts.to_vec();
    ordered.sort();
    ordered.dedup();
    let mut output = Vec::with_capacity(256);
    append_bytes(&mut output, PERMISSION_DOMAIN);
    output.extend_from_slice(&(ordered.len() as u32).to_be_bytes());
    for fact in ordered {
        append_string(&mut output, &fact.family);
        append_string(&mut output, &fact.subject);
        append_string(&mut output, &fact.value);
    }
    output
}

fn append_string(output: &mut Vec<u8>, value: &str) {
    append_bytes(output, value.as_bytes());
}

fn append_bytes(output: &mut Vec<u8>, value: &[u8]) {
    output.extend_from_slice(&(value.len() as u32).to_be_bytes());
    output.extend_from_slice(value);
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut output = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        output.push(HEX[(byte >> 4) as usize] as char);
        output.push(HEX[(byte & 0x0f) as usize] as char);
    }
    output
}

#[cfg(test)]
mod tests {
    use super::*;

    fn metadata(fingerprint: String) -> EnvelopeMetadataV1 {
        EnvelopeMetadataV1 {
            envelope_version: 1,
            capsule_version: 1,
            capsule_id: "capsule:test".into(),
            captured_at_ms: 10,
            expires_at_ms: 20,
            permission_fingerprint: fingerprint,
            created_at_ms: 11,
            updated_at_ms: 12,
        }
    }

    #[test]
    fn authenticated_encryption_round_trips_and_permission_facts_are_order_independent() {
        let master = [7_u8; MASTER_KEY_BYTES];
        let left = vec![
            PermissionFact::new("context-source", "b", "2"),
            PermissionFact::new("apple-bridge", "enabled", "true"),
        ];
        let right = vec![left[1].clone(), left[0].clone()];
        let with_duplicate = vec![left[1].clone(), left[0].clone(), left[1].clone()];
        let left_fingerprint = compute_permission_fingerprint(&master, &left).unwrap();
        let right_fingerprint = compute_permission_fingerprint(&master, &right).unwrap();
        assert_eq!(left_fingerprint, right_fingerprint);
        assert_eq!(
            left_fingerprint,
            compute_permission_fingerprint(&master, &with_duplicate).unwrap(),
        );

        let sealed = seal_payload(
            &master,
            [3_u8; NONCE_BYTES],
            metadata(left_fingerprint),
            b"private capsule plaintext",
        )
        .unwrap();
        assert_eq!(open_payload(&master, &sealed).unwrap(), b"private capsule plaintext");
        assert!(!String::from_utf8_lossy(&sealed.ciphertext).contains("private capsule plaintext"));
    }

    #[test]
    fn every_policy_metadata_field_and_encrypted_byte_is_authenticated() {
        let master = [9_u8; MASTER_KEY_BYTES];
        let fingerprint = compute_permission_fingerprint(
            &master,
            &[PermissionFact::new("apple-bridge", "enabled", "false")],
        )
        .unwrap();
        let sealed = seal_payload(&master, [4_u8; NONCE_BYTES], metadata(fingerprint), b"secret").unwrap();

        let mut variants = Vec::new();
        let mut value = sealed.clone(); value.metadata.envelope_version = 2; variants.push(value);
        let mut value = sealed.clone(); value.metadata.capsule_version = 2; variants.push(value);
        let mut value = sealed.clone(); value.metadata.capsule_id.push('x'); variants.push(value);
        let mut value = sealed.clone(); value.metadata.captured_at_ms += 1; variants.push(value);
        let mut value = sealed.clone(); value.metadata.expires_at_ms += 1; variants.push(value);
        let mut value = sealed.clone();
        let replacement = if value.metadata.permission_fingerprint.starts_with('a') { "b" } else { "a" };
        value.metadata.permission_fingerprint.replace_range(0..1, replacement);
        variants.push(value);
        let mut value = sealed.clone(); value.metadata.created_at_ms += 1; variants.push(value);
        let mut value = sealed.clone(); value.metadata.updated_at_ms += 1; variants.push(value);
        let mut value = sealed.clone(); value.nonce[0] ^= 1; variants.push(value);
        let mut value = sealed.clone(); value.ciphertext[0] ^= 1; variants.push(value);

        for variant in variants {
            assert!(open_payload(&master, &variant).is_err());
        }
    }

    #[test]
    fn fingerprint_comparison_fails_for_narrowed_authority() {
        let master = [5_u8; MASTER_KEY_BYTES];
        let before = compute_permission_fingerprint(
            &master,
            &[PermissionFact::new("context-source", "mail", "content")],
        )
        .unwrap();
        let after = compute_permission_fingerprint(
            &master,
            &[PermissionFact::new("context-source", "mail", "detected")],
        )
        .unwrap();
        assert!(permission_fingerprint_matches(&before, &before));
        assert!(!permission_fingerprint_matches(&before, &after));
    }

    #[cfg(all(target_os = "macos", debug_assertions))]
    #[test]
    fn qa_keychain_override_is_isolated_and_strict_without_touching_keychain() {
        assert!(validate_qa_keychain_service(
            "com.adaptivesurface.desktop.qa.context-capsules.restart-test"
        )
        .is_ok());
        assert_eq!(
            validate_qa_keychain_service(KEYCHAIN_SERVICE),
            Err(KeyProviderError::Unavailable),
        );
        assert_eq!(
            validate_qa_keychain_service("com.adaptivesurface.desktop.qa.context-capsules."),
            Err(KeyProviderError::Unavailable),
        );
    }
}
