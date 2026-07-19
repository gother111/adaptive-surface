use crate::providers::provider_status::{ProviderError, ProviderErrorKind, ProviderStatus};
use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_int, c_ulong};

#[link(name = "eventkit_bridge", kind = "static")]
extern "C" {
    fn adaptive_calendar_events_json(days_ahead: u32, limit: c_ulong, error_out: *mut *mut c_char) -> *mut c_char;
    fn adaptive_calendar_events_json_v2(
        days_back: u32,
        days_ahead: u32,
        limit: c_ulong,
        error_out: *mut *mut c_char,
    ) -> *mut c_char;
    fn adaptive_reminders_json(include_completed: bool, limit: c_ulong, error_out: *mut *mut c_char) -> *mut c_char;
    fn adaptive_eventkit_status_json(reminders: bool, error_out: *mut *mut c_char) -> *mut c_char;
    fn adaptive_eventkit_request_access_json(reminders: bool, error_out: *mut *mut c_char) -> *mut c_char;
    fn adaptive_calendar_create_event_json(
        title: *const c_char,
        start_at: *const c_char,
        end_at: *const c_char,
        calendar_name: *const c_char,
        notes: *const c_char,
        error_out: *mut *mut c_char,
    ) -> *mut c_char;
    fn adaptive_reminder_create_json(
        title: *const c_char,
        due_at: *const c_char,
        list_name: *const c_char,
        notes: *const c_char,
        error_out: *mut *mut c_char,
    ) -> *mut c_char;
    fn adaptive_reminder_update_json(
        reminder_id: *const c_char,
        due_at: *const c_char,
        completed_flag: c_int,
        error_out: *mut *mut c_char,
    ) -> *mut c_char;
    fn adaptive_eventkit_free(value: *mut c_char);
}

pub fn calendar_events_json(days_ahead: u32, limit: usize) -> Result<String, ProviderError> {
    call_eventkit_json("EventKitCalendarProvider", |error| unsafe {
        adaptive_calendar_events_json(days_ahead, limit as c_ulong, error)
    })
}

pub fn calendar_events_json_window(days_back: u32, days_ahead: u32, limit: usize) -> Result<String, ProviderError> {
    call_eventkit_json("EventKitCalendarProvider", |error| unsafe {
        adaptive_calendar_events_json_v2(days_back, days_ahead, limit as c_ulong, error)
    })
}

pub fn reminders_json(include_completed: bool, limit: usize) -> Result<String, ProviderError> {
    call_eventkit_json("EventKitRemindersProvider", |error| unsafe {
        adaptive_reminders_json(include_completed, limit as c_ulong, error)
    })
}

pub fn eventkit_status(reminders: bool, provider_name: &str) -> ProviderStatus {
    match eventkit_status_json(reminders, provider_name) {
        Ok(json) => {
            let authorized = json.contains("\"authorized\":true");
            if authorized {
                ProviderStatus::available(provider_name)
            } else {
                ProviderStatus::unavailable(
                    provider_name,
                    ProviderErrorKind::Permission,
                    format!("EventKit provider is not authorized in the Adaptive Surface app process. status={json}"),
                )
            }
        }
        Err(error) => ProviderStatus::unavailable(provider_name, error.kind, error.exact_error),
    }
}

pub fn eventkit_status_json(reminders: bool, provider_name: &str) -> Result<String, ProviderError> {
    call_eventkit_json(provider_name, |error| unsafe { adaptive_eventkit_status_json(reminders, error) })
}

pub fn eventkit_request_access_json(reminders: bool, provider_name: &str) -> Result<String, ProviderError> {
    call_eventkit_json(provider_name, |error| unsafe {
        adaptive_eventkit_request_access_json(reminders, error)
    })
}

fn to_cstring(provider_name: &str, label: &str, value: &str) -> Result<CString, ProviderError> {
    CString::new(value).map_err(|_| {
        ProviderError::new(
            provider_name,
            ProviderErrorKind::Adapter,
            format!("{label} contained an interior NUL byte."),
        )
    })
}

pub fn calendar_create_event_json(
    title: &str,
    start_at: &str,
    end_at: Option<&str>,
    calendar_name: Option<&str>,
    notes: Option<&str>,
) -> Result<String, ProviderError> {
    const PROVIDER: &str = "EventKitCalendarProvider";
    let title_c = to_cstring(PROVIDER, "Event title", title)?;
    let start_c = to_cstring(PROVIDER, "Event start date", start_at)?;
    let end_c = to_cstring(PROVIDER, "Event end date", end_at.unwrap_or(""))?;
    let calendar_c = to_cstring(PROVIDER, "Calendar name", calendar_name.unwrap_or(""))?;
    let notes_c = to_cstring(PROVIDER, "Event notes", notes.unwrap_or(""))?;

    call_eventkit_json(PROVIDER, |error| unsafe {
        adaptive_calendar_create_event_json(
            title_c.as_ptr(),
            start_c.as_ptr(),
            end_c.as_ptr(),
            calendar_c.as_ptr(),
            notes_c.as_ptr(),
            error,
        )
    })
}

pub fn reminder_create_json(
    title: &str,
    due_at: Option<&str>,
    list_name: Option<&str>,
    notes: Option<&str>,
) -> Result<String, ProviderError> {
    const PROVIDER: &str = "EventKitRemindersProvider";
    let title_c = to_cstring(PROVIDER, "Reminder title", title)?;
    let due_c = to_cstring(PROVIDER, "Reminder due date", due_at.unwrap_or(""))?;
    let list_c = to_cstring(PROVIDER, "Reminders list name", list_name.unwrap_or(""))?;
    let notes_c = to_cstring(PROVIDER, "Reminder notes", notes.unwrap_or(""))?;

    call_eventkit_json(PROVIDER, |error| unsafe {
        adaptive_reminder_create_json(title_c.as_ptr(), due_c.as_ptr(), list_c.as_ptr(), notes_c.as_ptr(), error)
    })
}

pub fn reminder_update_json(
    reminder_id: &str,
    due_at: Option<&str>,
    completed: Option<bool>,
) -> Result<String, ProviderError> {
    const PROVIDER: &str = "EventKitRemindersProvider";
    let id_c = to_cstring(PROVIDER, "Reminder identifier", reminder_id)?;
    let due_c = to_cstring(PROVIDER, "Reminder due date", due_at.unwrap_or(""))?;
    let completed_flag: c_int = match completed {
        None => -1,
        Some(false) => 0,
        Some(true) => 1,
    };

    call_eventkit_json(PROVIDER, |error| unsafe {
        adaptive_reminder_update_json(id_c.as_ptr(), due_c.as_ptr(), completed_flag, error)
    })
}

fn call_eventkit_json(
    provider_name: &str,
    call: impl FnOnce(*mut *mut c_char) -> *mut c_char,
) -> Result<String, ProviderError> {
    let mut error_ptr: *mut c_char = std::ptr::null_mut();
    let value_ptr = call(&mut error_ptr);

    if value_ptr.is_null() {
        let exact_error = read_and_free(error_ptr).unwrap_or_else(|| "Native EventKit bridge failed without details.".to_string());
        return Err(classify_eventkit_error(provider_name, exact_error));
    }

    read_and_free(value_ptr).ok_or_else(|| {
        ProviderError::new(
            provider_name,
            ProviderErrorKind::Adapter,
            "Native EventKit bridge returned invalid UTF-8.",
        )
    })
}

fn read_and_free(ptr: *mut c_char) -> Option<String> {
    if ptr.is_null() {
        return None;
    }

    let value = unsafe { CStr::from_ptr(ptr).to_string_lossy().to_string() };
    unsafe { adaptive_eventkit_free(ptr) };
    Some(value)
}

fn classify_eventkit_error(provider_name: &str, exact_error: String) -> ProviderError {
    let lower = exact_error.to_lowercase();
    let kind = if lower.contains("permission") || lower.contains("not authorized") || lower.contains("not granted") {
        ProviderErrorKind::Permission
    } else if lower.contains("timeout") {
        ProviderErrorKind::Timeout
    } else {
        ProviderErrorKind::Adapter
    };

    ProviderError::new(provider_name, kind, exact_error)
}
