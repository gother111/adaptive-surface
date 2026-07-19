use crate::providers::{
    contacts_bridge, eventkit_bridge, mail_provider, notes_provider, photos_provider,
};
use crate::providers::provider_status::ProviderErrorKind;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum RequestableApplePermission {
    Calendar,
    Reminders,
    Contacts,
    Photos,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum MacosPrivacyTarget {
    FullDiskAccess,
    Calendar,
    Reminders,
    Contacts,
    Photos,
    Automation,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ApplePermissionItem {
    pub id: String,
    pub label: String,
    pub status: String,
    pub authorized: bool,
    pub requestable: bool,
    pub detail: String,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ApplePermissionSnapshot {
    pub app_bundle_identifier: String,
    pub checked_at: u64,
    pub items: Vec<ApplePermissionItem>,
    pub did_open_external_app: bool,
}

pub fn load_snapshot(app_bundle_identifier: String) -> Result<ApplePermissionSnapshot, String> {
    let calendar = eventkit_status_item(false, "calendar", "Calendar")?;
    let reminders = eventkit_status_item(true, "reminders", "Reminders")?;
    let contacts = contacts_status_item()?;
    let photos = photos_status_item()?;
    let mail = mail_status_item();
    let notes = notes_status_item();

    Ok(ApplePermissionSnapshot {
        app_bundle_identifier,
        checked_at: epoch_ms(),
        items: vec![calendar, reminders, contacts, photos, mail, notes],
        did_open_external_app: false,
    })
}

pub fn request_permission(permission: RequestableApplePermission) -> Result<(), String> {
    let result = match permission {
        RequestableApplePermission::Calendar => eventkit_bridge::eventkit_request_access_json(
            false,
            "EventKitCalendarProvider",
        )
        .map(|_| ()),
        RequestableApplePermission::Reminders => eventkit_bridge::eventkit_request_access_json(
            true,
            "EventKitRemindersProvider",
        )
        .map(|_| ()),
        RequestableApplePermission::Contacts => {
            contacts_bridge::request_access_json("ContactsFrameworkProvider").map(|_| ())
        }
        RequestableApplePermission::Photos => {
            photos_provider::request_access_snapshot().map(|_| ())
        }
    };

    result.map_err(|_| {
        format!(
            "macOS did not grant {} access. Review it in System Settings and try again.",
            permission_label(permission)
        )
    })
}

pub fn open_privacy_settings(target: MacosPrivacyTarget) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let status = Command::new("/usr/bin/open")
            .arg(privacy_settings_url(target))
            .status()
            .map_err(|_| "System Settings could not be opened.".to_string())?;
        if status.success() {
            Ok(())
        } else {
            Err("System Settings could not be opened.".to_string())
        }
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = target;
        Err("Apple privacy settings are available only on macOS.".to_string())
    }
}

fn eventkit_status_item(
    reminders: bool,
    id: &str,
    label: &str,
) -> Result<ApplePermissionItem, String> {
    let provider = if reminders {
        "EventKitRemindersProvider"
    } else {
        "EventKitCalendarProvider"
    };
    let json = eventkit_bridge::eventkit_status_json(reminders, provider)
        .map_err(|_| format!("{label} permission status could not be checked."))?;
    let value: Value = serde_json::from_str(&json)
        .map_err(|_| format!("{label} permission status could not be checked."))?;
    Ok(native_authorization_item(
        id,
        label,
        &value,
        format!("{label} uses Apple's in-process EventKit framework. Reads do not open the {label} app."),
    ))
}

fn contacts_status_item() -> Result<ApplePermissionItem, String> {
    let json = contacts_bridge::contacts_status_json("ContactsFrameworkProvider")
        .map_err(|_| "Contacts permission status could not be checked.".to_string())?;
    let value: Value = serde_json::from_str(&json)
        .map_err(|_| "Contacts permission status could not be checked.".to_string())?;
    Ok(native_authorization_item(
        "contacts",
        "Contacts",
        &value,
        "Contacts uses Apple's in-process Contacts framework. Contact notes are never requested."
            .to_string(),
    ))
}

fn photos_status_item() -> Result<ApplePermissionItem, String> {
    let status = photos_provider::status_snapshot()
        .map_err(|_| "Photos permission status could not be checked.".to_string())?;
    let display_status = if status.authorized {
        if status.status == "limited" {
            "limited"
        } else {
            "ready"
        }
    } else {
        normalized_native_status(&status.status)
    };
    Ok(ApplePermissionItem {
        id: "photos".to_string(),
        label: "Photos".to_string(),
        status: display_status.to_string(),
        authorized: status.authorized,
        requestable: status.status == "not_determined" || status.authorized,
        detail: "Photos uses PhotoKit metadata only. macOS grants read/write-level library authorization for this read API, but Adaptive Surface exposes no PhotoKit write, pixel, thumbnail, or face commands."
            .to_string(),
    })
}

fn mail_status_item() -> ApplePermissionItem {
    let status = mail_provider::status();
    let (display_status, detail) = if status.status == "available" {
        (
            "ready",
            "Mail metadata is readable from the local Envelope Index. Read commands do not open Mail; drafts and sends remain approval-gated.",
        )
    } else if matches!(status.error_kind, Some(ProviderErrorKind::Permission)) {
        (
            "needs-full-disk-access",
            "macOS is blocking the local Mail index. Enable Adaptive Surface in Full Disk Access, then refresh this check.",
        )
    } else {
        (
            "unavailable",
            "The local Mail index is not currently available. Open Mail yourself to let it sync, then refresh this check.",
        )
    };
    ApplePermissionItem {
        id: "mail".to_string(),
        label: "Mail".to_string(),
        status: display_status.to_string(),
        authorized: display_status == "ready",
        requestable: false,
        detail: detail.to_string(),
    }
}

fn notes_status_item() -> ApplePermissionItem {
    let diagnostics = notes_provider::notes_diagnostics();
    let detail = if diagnostics.notes_running {
        "Notes is open, so the narrow AppleScript fallback can be tested by an explicit Notes command. macOS may ask for Automation access."
    } else {
        "Safe local Notes decoding is not available yet. Notes must already be open for the narrow AppleScript fallback; Adaptive Surface will not open it."
    };
    ApplePermissionItem {
        id: "notes".to_string(),
        label: "Notes".to_string(),
        status: "limited".to_string(),
        authorized: false,
        requestable: false,
        detail: detail.to_string(),
    }
}

fn native_authorization_item(
    id: &str,
    label: &str,
    value: &Value,
    detail: String,
) -> ApplePermissionItem {
    let raw_status = value
        .get("status")
        .and_then(Value::as_str)
        .unwrap_or("unknown");
    let authorized = value
        .get("authorized")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    ApplePermissionItem {
        id: id.to_string(),
        label: label.to_string(),
        status: if authorized {
            "ready".to_string()
        } else {
            normalized_native_status(raw_status).to_string()
        },
        authorized,
        requestable: raw_status == "not_determined" || authorized,
        detail,
    }
}

fn normalized_native_status(status: &str) -> &str {
    match status {
        "not_determined" => "not-determined",
        "denied" => "denied",
        "restricted" => "restricted",
        "write_only" => "write-only",
        "limited" => "limited",
        _ => "unavailable",
    }
}

fn permission_label(permission: RequestableApplePermission) -> &'static str {
    match permission {
        RequestableApplePermission::Calendar => "Calendar",
        RequestableApplePermission::Reminders => "Reminders",
        RequestableApplePermission::Contacts => "Contacts",
        RequestableApplePermission::Photos => "Photos",
    }
}

fn privacy_settings_url(target: MacosPrivacyTarget) -> &'static str {
    match target {
        MacosPrivacyTarget::FullDiskAccess => {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"
        }
        MacosPrivacyTarget::Calendar => {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars"
        }
        MacosPrivacyTarget::Reminders => {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_Reminders"
        }
        MacosPrivacyTarget::Contacts => {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_Contacts"
        }
        MacosPrivacyTarget::Photos => {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_Photos"
        }
        MacosPrivacyTarget::Automation => {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation"
        }
    }
}

fn epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn authorization_status_is_redacted_and_actionable() {
        let item = native_authorization_item(
            "calendar",
            "Calendar",
            &json!({ "status": "not_determined", "authorized": false, "statusRaw": 0 }),
            "EventKit status".to_string(),
        );

        assert_eq!(item.status, "not-determined");
        assert!(item.requestable);
        assert!(!item.authorized);
        assert!(!serde_json::to_string(&item).unwrap().contains("statusRaw"));
    }

    #[test]
    fn privacy_settings_targets_are_a_fixed_allowlist() {
        assert_eq!(
            privacy_settings_url(MacosPrivacyTarget::FullDiskAccess),
            "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"
        );
        assert_eq!(
            privacy_settings_url(MacosPrivacyTarget::Automation),
            "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation"
        );
    }
}
