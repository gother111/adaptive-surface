use crate::providers::provider_status::{ProviderError, ProviderErrorKind};
use serde::{Deserialize, Serialize};
use std::ffi::CStr;
use std::os::raw::{c_char, c_ulong};

const PROVIDER_NAME: &str = "PhotoKitPhotosProvider";
const DEFAULT_ASSET_LIMIT: usize = 500;
const MAX_ASSET_LIMIT: usize = 10_000;
const DEFAULT_ALBUM_LIMIT: usize = 500;
const MAX_ALBUM_LIMIT: usize = 2_000;

#[link(name = "photokit_bridge", kind = "static")]
#[allow(dead_code)]
extern "C" {
    fn adaptive_photos_status_json(error_out: *mut *mut c_char) -> *mut c_char;
    fn adaptive_photos_request_access_json(error_out: *mut *mut c_char) -> *mut c_char;
    fn adaptive_photos_assets_json(max_assets: c_ulong, error_out: *mut *mut c_char) -> *mut c_char;
    fn adaptive_photos_albums_json(max_albums: c_ulong, error_out: *mut *mut c_char) -> *mut c_char;
    fn adaptive_photos_free(value: *mut c_char);
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PhotosAuthorizationSnapshot {
    pub status_raw: i64,
    pub status: String,
    pub authorized: bool,
    pub access_level: String,
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderPhotoAsset {
    pub(crate) local_identifier: String,
    pub(crate) creation_date: Option<String>,
    pub(crate) modification_date: Option<String>,
    pub(crate) pixel_width: u32,
    pub(crate) pixel_height: u32,
    pub(crate) location: Option<ProviderPhotoLocation>,
    pub(crate) favorite: bool,
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderPhotoLocation {
    pub(crate) lat: f64,
    pub(crate) lon: f64,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderPhotoAlbum {
    pub(crate) title: String,
    pub(crate) local_identifier: String,
    #[serde(default)]
    pub(crate) asset_local_identifiers: Vec<String>,
}

pub fn status_snapshot() -> Result<PhotosAuthorizationSnapshot, ProviderError> {
    let json = call_photos_json(PROVIDER_NAME, |error| unsafe { adaptive_photos_status_json(error) })?;
    decode_status_json(&json)
}

#[allow(dead_code)]
pub fn request_access_snapshot() -> Result<PhotosAuthorizationSnapshot, ProviderError> {
    let json = call_photos_json(PROVIDER_NAME, |error| unsafe { adaptive_photos_request_access_json(error) })?;
    decode_status_json(&json)
}

pub(crate) fn list_assets(max_assets: usize) -> Result<Vec<ProviderPhotoAsset>, ProviderError> {
    let limit = normalized_limit(max_assets, DEFAULT_ASSET_LIMIT, MAX_ASSET_LIMIT);
    let json = call_photos_json(PROVIDER_NAME, |error| unsafe {
        adaptive_photos_assets_json(limit as c_ulong, error)
    })?;
    decode_assets_json(&json)
}

pub(crate) fn list_albums(max_albums: usize) -> Result<Vec<ProviderPhotoAlbum>, ProviderError> {
    let limit = normalized_limit(max_albums, DEFAULT_ALBUM_LIMIT, MAX_ALBUM_LIMIT);
    let json = call_photos_json(PROVIDER_NAME, |error| unsafe {
        adaptive_photos_albums_json(limit as c_ulong, error)
    })?;
    decode_albums_json(&json)
}

fn normalized_limit(value: usize, default: usize, max: usize) -> usize {
    if value == 0 {
        default
    } else {
        value.min(max)
    }
}

fn decode_status_json(value: &str) -> Result<PhotosAuthorizationSnapshot, ProviderError> {
    serde_json::from_str(value).map_err(|error| {
        ProviderError::new(
            PROVIDER_NAME,
            ProviderErrorKind::Adapter,
            format!("Photos status returned invalid JSON: {error}"),
        )
    })
}

pub(crate) fn decode_assets_json(value: &str) -> Result<Vec<ProviderPhotoAsset>, ProviderError> {
    serde_json::from_str(value).map_err(|error| {
        ProviderError::new(
            PROVIDER_NAME,
            ProviderErrorKind::Adapter,
            format!("Photos assets returned invalid JSON: {error}"),
        )
    })
}

pub(crate) fn decode_albums_json(value: &str) -> Result<Vec<ProviderPhotoAlbum>, ProviderError> {
    serde_json::from_str(value).map_err(|error| {
        ProviderError::new(
            PROVIDER_NAME,
            ProviderErrorKind::Adapter,
            format!("Photos albums returned invalid JSON: {error}"),
        )
    })
}

fn call_photos_json(
    provider_name: &str,
    call: impl FnOnce(*mut *mut c_char) -> *mut c_char,
) -> Result<String, ProviderError> {
    let mut error_ptr: *mut c_char = std::ptr::null_mut();
    let value_ptr = call(&mut error_ptr);

    if value_ptr.is_null() {
        let exact_error = read_and_free(error_ptr)
            .unwrap_or_else(|| "Native PhotoKit bridge failed without details.".to_string());
        return Err(classify_photos_error(provider_name, exact_error));
    }

    read_and_free(value_ptr).ok_or_else(|| {
        ProviderError::new(
            provider_name,
            ProviderErrorKind::Adapter,
            "Native PhotoKit bridge returned invalid UTF-8.",
        )
    })
}

fn read_and_free(ptr: *mut c_char) -> Option<String> {
    if ptr.is_null() {
        return None;
    }

    let value = unsafe { CStr::from_ptr(ptr).to_string_lossy().to_string() };
    unsafe { adaptive_photos_free(ptr) };
    Some(value)
}

fn classify_photos_error(provider_name: &str, exact_error: String) -> ProviderError {
    let lower = exact_error.to_lowercase();
    let kind = if lower.contains("permission")
        || lower.contains("not authorized")
        || lower.contains("denied")
        || lower.contains("restricted")
    {
        ProviderErrorKind::Permission
    } else if lower.contains("timeout") {
        ProviderErrorKind::Timeout
    } else {
        ProviderErrorKind::Adapter
    };

    ProviderError::new(provider_name, kind, exact_error)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_assets_with_optional_metadata_only_fields() {
        let assets = decode_assets_json(
            r#"[
              {
                "localIdentifier": "asset-1",
                "creationDate": "2025-10-15T09:30:00Z",
                "modificationDate": null,
                "pixelWidth": 4032,
                "pixelHeight": 3024,
                "location": { "lat": 59.3293, "lon": 18.0686 },
                "favorite": true
              },
              {
                "localIdentifier": "asset-2",
                "creationDate": null,
                "modificationDate": null,
                "pixelWidth": 1,
                "pixelHeight": 1,
                "favorite": false
              }
            ]"#,
        )
        .expect("assets should decode");

        assert_eq!(assets.len(), 2);
        assert_eq!(assets[0].local_identifier, "asset-1");
        assert_eq!(assets[0].creation_date.as_deref(), Some("2025-10-15T09:30:00Z"));
        assert_eq!(assets[0].location.as_ref().map(|location| location.lat), Some(59.3293));
        assert!(assets[0].favorite);
        assert!(assets[1].location.is_none());
    }

    #[test]
    fn decodes_album_membership_identifiers_without_asset_content() {
        let albums = decode_albums_json(
            r#"[
              {
                "title": "October Conference",
                "localIdentifier": "album-1",
                "assetLocalIdentifiers": ["asset-1", "asset-2"]
              },
              {
                "title": "Empty",
                "localIdentifier": "album-2"
              }
            ]"#,
        )
        .expect("albums should decode");

        assert_eq!(albums[0].title, "October Conference");
        assert_eq!(albums[0].asset_local_identifiers, vec!["asset-1", "asset-2"]);
        assert!(albums[1].asset_local_identifiers.is_empty());
    }

    #[test]
    fn decodes_status_snapshot() {
        let status = decode_status_json(
            r#"{
              "statusRaw": 3,
              "status": "authorized",
              "authorized": true,
              "accessLevel": "readWriteSdkReadCapable"
            }"#,
        )
        .expect("status should decode");

        assert!(status.authorized);
        assert_eq!(status.status, "authorized");
    }
}
