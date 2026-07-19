pub mod calendar_provider;
pub mod contacts_bridge;
pub mod contacts_provider;
pub mod eventkit_bridge;
pub mod mail_provider;
pub mod notes_provider;
pub mod photos_provider;
pub mod provider_status;
pub mod reminders_provider;
pub mod vision_ocr_bridge;

// The former /usr/bin/swift helper runner was removed on 2026-07-02: macOS
// privacy grants do not reliably extend to out-of-process helpers, so all
// native reads and writes now go through the in-process Obj-C bridges
// (eventkit_bridge, contacts_bridge). See
// docs/debug/native-provider-root-cause.md and
// docs/strategy/improvement-strategy-2026-07.md (P1.5).
