//! Local dictation commands backed by the SFSpeechRecognizer bridge.
//!
//! Transport design: the frontend polls `speech_poll_events` (~90 ms) while a
//! dictation session is active. Polling keeps the Obj-C bridge free of
//! cross-language callbacks (see `native_helpers/speech_bridge.m`).
//! Non-macOS builds return honest `unsupported` results, mirroring the
//! `desktop_control` module's platform split.

use serde::{Deserialize, Serialize};

#[allow(dead_code)] // Referenced only by the non-macOS platform stub.
pub const SPEECH_UNSUPPORTED_MESSAGE: &str =
    "Local dictation uses the macOS Speech framework and is unavailable on this platform build.";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeechProviderStatus {
    pub provider: String,
    pub active: bool,
    pub available: bool,
    pub on_device_supported: bool,
    pub on_device_active: bool,
    pub speech_auth_status: String,
    pub microphone_auth_status: String,
    pub locale_identifier: String,
}

impl SpeechProviderStatus {
    // Constructed only by the non-macOS platform stub.
    #[allow(dead_code)]
    fn unsupported() -> Self {
        Self {
            provider: "unsupported".to_string(),
            active: false,
            available: false,
            on_device_supported: false,
            on_device_active: false,
            speech_auth_status: "unsupported".to_string(),
            microphone_auth_status: "unsupported".to_string(),
            locale_identifier: "en-US".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeechDictationEvent {
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeechStartRequest {
    #[serde(default)]
    pub locale_identifier: Option<String>,
    #[serde(default = "default_prefer_on_device")]
    pub prefer_on_device: bool,
}

fn default_prefer_on_device() -> bool {
    true
}

#[cfg(target_os = "macos")]
mod platform {
    use super::{SpeechDictationEvent, SpeechProviderStatus, SpeechStartRequest};
    use std::ffi::{CStr, CString};
    use std::os::raw::c_char;

    #[link(name = "speech_bridge", kind = "static")]
    extern "C" {
        fn adaptive_speech_status_json(error_out: *mut *mut c_char) -> *mut c_char;
        fn adaptive_speech_start_json(
            locale_identifier: *const c_char,
            prefer_on_device: bool,
            error_out: *mut *mut c_char,
        ) -> *mut c_char;
        fn adaptive_speech_reset_segment(error_out: *mut *mut c_char) -> bool;
        fn adaptive_speech_stop(error_out: *mut *mut c_char) -> bool;
        fn adaptive_speech_poll_events_json(error_out: *mut *mut c_char) -> *mut c_char;
        fn adaptive_speech_free(value: *mut c_char);
    }

    fn read_and_free(ptr: *mut c_char) -> Option<String> {
        if ptr.is_null() {
            return None;
        }
        let value = unsafe { CStr::from_ptr(ptr).to_string_lossy().to_string() };
        unsafe { adaptive_speech_free(ptr) };
        Some(value)
    }

    fn call_json(call: impl FnOnce(*mut *mut c_char) -> *mut c_char) -> Result<String, String> {
        let mut error_ptr: *mut c_char = std::ptr::null_mut();
        let value_ptr = call(&mut error_ptr);

        if value_ptr.is_null() {
            let message = read_and_free(error_ptr)
                .unwrap_or_else(|| "Native speech bridge failed without details.".to_string());
            return Err(message);
        }

        // A success can still carry a non-null (ignored) error slot; free it.
        let _ = read_and_free(error_ptr);
        read_and_free(value_ptr)
            .ok_or_else(|| "Native speech bridge returned invalid UTF-8.".to_string())
    }

    fn call_flag(call: impl FnOnce(*mut *mut c_char) -> bool) -> Result<(), String> {
        let mut error_ptr: *mut c_char = std::ptr::null_mut();
        let ok = call(&mut error_ptr);
        let message = read_and_free(error_ptr);

        if ok {
            Ok(())
        } else {
            Err(message.unwrap_or_else(|| "Native speech bridge failed without details.".to_string()))
        }
    }

    pub fn status() -> Result<SpeechProviderStatus, String> {
        let json = call_json(|error| unsafe { adaptive_speech_status_json(error) })?;
        serde_json::from_str(&json)
            .map_err(|error| format!("Speech status JSON was invalid: {error}"))
    }

    pub fn start(request: SpeechStartRequest) -> Result<SpeechProviderStatus, String> {
        let locale = request
            .locale_identifier
            .unwrap_or_else(|| "en-US".to_string());
        let locale_c = CString::new(locale)
            .map_err(|_| "Locale identifier contained an interior NUL byte.".to_string())?;

        let json = call_json(|error| unsafe {
            adaptive_speech_start_json(locale_c.as_ptr(), request.prefer_on_device, error)
        })?;
        serde_json::from_str(&json)
            .map_err(|error| format!("Speech start JSON was invalid: {error}"))
    }

    pub fn stop() -> Result<(), String> {
        call_flag(|error| unsafe { adaptive_speech_stop(error) })
    }

    pub fn reset_segment() -> Result<(), String> {
        call_flag(|error| unsafe { adaptive_speech_reset_segment(error) })
    }

    pub fn poll_events() -> Result<Vec<SpeechDictationEvent>, String> {
        let json = call_json(|error| unsafe { adaptive_speech_poll_events_json(error) })?;
        serde_json::from_str(&json)
            .map_err(|error| format!("Speech events JSON was invalid: {error}"))
    }
}

#[cfg(not(target_os = "macos"))]
mod platform {
    use super::{
        SpeechDictationEvent, SpeechProviderStatus, SpeechStartRequest, SPEECH_UNSUPPORTED_MESSAGE,
    };

    pub fn status() -> Result<SpeechProviderStatus, String> {
        Ok(SpeechProviderStatus::unsupported())
    }

    pub fn start(_request: SpeechStartRequest) -> Result<SpeechProviderStatus, String> {
        Err(SPEECH_UNSUPPORTED_MESSAGE.to_string())
    }

    pub fn stop() -> Result<(), String> {
        Ok(())
    }

    pub fn reset_segment() -> Result<(), String> {
        Err(SPEECH_UNSUPPORTED_MESSAGE.to_string())
    }

    pub fn poll_events() -> Result<Vec<SpeechDictationEvent>, String> {
        Ok(Vec::new())
    }
}

#[tauri::command]
pub fn speech_status() -> Result<SpeechProviderStatus, String> {
    platform::status()
}

/// Starting dictation may block on the macOS permission prompts (up to 60 s
/// each in the bridge), so it runs on a blocking thread instead of the IPC
/// handler.
#[tauri::command]
pub async fn speech_start_dictation(
    request: Option<SpeechStartRequest>,
) -> Result<SpeechProviderStatus, String> {
    let request = request.unwrap_or(SpeechStartRequest {
        locale_identifier: None,
        prefer_on_device: true,
    });

    tauri::async_runtime::spawn_blocking(move || platform::start(request))
        .await
        .map_err(|error| format!("Speech start task failed to join: {error}"))?
}

#[tauri::command]
pub fn speech_stop_dictation() -> Result<(), String> {
    platform::stop()
}

#[tauri::command]
pub fn speech_reset_segment() -> Result<(), String> {
    platform::reset_segment()
}

#[tauri::command]
pub fn speech_poll_events() -> Result<Vec<SpeechDictationEvent>, String> {
    platform::poll_events()
}
