use super::applescript::{quote_applescript, run_osascript};
use super::models::{
    AppleCommandResult, AppleMailMessage, AppleMailMessageDetail, MailBodyFetchRequestV1,
    MailBodyFetchResponseV1, MailComposeRequest, MailQuery, MailScanPageV1, MailScanRequestV1,
};
use crate::providers::mail_provider;

pub fn load_mail_messages(query: MailQuery) -> Result<Vec<AppleMailMessage>, String> {
    mail_provider::list(query).map_err(|error| error.message())
}

pub fn read_mail_message(id: String) -> Result<AppleMailMessageDetail, String> {
    mail_provider::read(id).map_err(|error| error.message())
}

pub fn scan_mail_page(request: MailScanRequestV1) -> Result<MailScanPageV1, String> {
    mail_provider::scan_page(request).map_err(|error| error.message())
}

pub fn fetch_mail_bodies(
    request: MailBodyFetchRequestV1,
) -> Result<MailBodyFetchResponseV1, String> {
    mail_provider::fetch_bodies(request).map_err(|error| error.message())
}

/// Opens a pre-filled draft in Apple Mail and hands control to the user.
/// This is deliberately a hand-back action (Operator/Atlas pattern): Adaptive
/// Surface never sends mail. The user reviews the draft in Mail and presses
/// Send themselves. Requires the Automation (Apple Events) permission and is
/// approval-gated upstream; it may launch Mail, which the approval copy states.
pub fn open_mail_compose(request: MailComposeRequest) -> Result<AppleCommandResult, String> {
    let subject = request.subject.trim();
    let body = request.body.trim();
    if subject.is_empty() && body.is_empty() {
        return Err("A subject or body is required before opening a draft in Mail.".to_string());
    }

    let recipient_line = request
        .to
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|address| {
            format!(
                "    make new to recipient at end of to recipients of newMessage with properties {{address: {}}}\n",
                quote_applescript(address)
            )
        })
        .unwrap_or_default();

    let script = format!(
        r#"tell application "Mail"
    set newMessage to make new outgoing message with properties {{subject: {subject}, content: {body}, visible: true}}
{recipients}    activate
end tell
return "ok""#,
        subject = quote_applescript(subject),
        body = quote_applescript(body),
        recipients = recipient_line,
    );

    run_osascript(&script)?;

    Ok(AppleCommandResult {
        id: String::new(),
        ok: true,
        message: format!(
            "Opened a draft in Mail{} for review. Nothing was sent — press Send in Mail to send it.",
            request
                .to
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(|to| format!(" to {to}"))
                .unwrap_or_default()
        ),
    })
}
