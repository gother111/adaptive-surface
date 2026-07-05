use adaptive_surface_lib::contextd::browser_bridge::frame;
use adaptive_surface_lib::contextd::browser_bridge::{handle_native_message, NativeHostResponse};
use adaptive_surface_lib::contextd::{default_context_db_path, ContextdService};
use serde_json::json;
use std::io::{self, BufReader, BufWriter};

fn main() {
    let service = match ContextdService::open(default_context_db_path()) {
        Ok(service) => service,
        Err(error) => {
            let mut stdout = BufWriter::new(io::stdout().lock());
            let _ = frame::write_message(
                &mut stdout,
                &NativeHostResponse::Error {
                    reason: error.message,
                },
            );
            return;
        }
    };

    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut reader = BufReader::new(stdin.lock());
    let mut writer = BufWriter::new(stdout.lock());

    loop {
        let message = match frame::read_message(&mut reader) {
            Ok(Some(message)) => message,
            Ok(None) => break,
            Err(error) => {
                let reason = match error {
                    frame::FrameError::Oversized { .. } => "native message exceeded 1 MB".to_string(),
                    _ => error.to_string(),
                };
                if frame::write_message(
                    &mut writer,
                    &json!({
                        "type": "error",
                        "reason": reason,
                    }),
                )
                .is_err()
                {
                    break;
                }
                continue;
            }
        };

        let response = handle_native_message(&service, message);
        if frame::write_message(&mut writer, &response).is_err() {
            break;
        }
    }
}
