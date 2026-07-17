# Context Capsule Cross-Launch Persistence

Status: implemented release candidate as of 2026-07-17. Source-level and
isolated native verification must pass before the installed application is
replaced. This record describes the implemented privacy boundary and the
remaining product limitations; it is no longer a proposal for unapproved work.

## 1. Outcome and truth boundary

Adaptive Surface can retain a privacy-minimized Context Capsule across app
launches and present an honest task-orientation brief after the user explicitly
opens it.

The durable capsule is a continuity index. It is not:

- an exact renderable workspace snapshot;
- a cache of Mail, Calendar, file, connector, or model content;
- evidence that a source is still current;
- authority to execute an action or reuse an approval;
- a forensic-erasure mechanism.

Same-launch resume may restore the complete in-memory workspace. Cross-launch
recovery returns only bounded semantic state with a closed-vocabulary
`taskIdentity` and `resumeMode: orientation_requires_refresh`. The user must
explicitly refresh permitted sources before the surface can claim their current
state.

## 2. Implemented data boundary

The durable TypeScript projection is validated again by a strict Rust mirror.
It is capped at 32 KiB and excludes raw component props, exact runtime
snapshots, transcripts, prompts, hidden reasoning, message recipients,
subjects, bodies, excerpts, message IDs, paths, connector tokens, source
payloads, execution logs, and approval presentation state.

Durable task identity is deliberately coarse:

- one workflow object kind from a fixed allowlist;
- one objective kind from the objective registry;
- an item count from zero to eight plus a bounded `hasMore` flag;
- up to four fixed criterion kinds;
- up to eight fixed source-family kinds;
- the fixed cross-launch resume mode.

Arbitrary labels, IDs, names, email addresses, file paths, subjects, and bodies
cannot become durable task identity. Unknown fields, enum values, versions,
duplicate IDs, oversized identifiers, oversized collections, invalid
timestamps, and non-durable projections fail closed.

## 3. Native storage and encryption

The control-plane database migrates transactionally from schema v2 to schema
v3 and verifies the complete expected schema before accepting it. Unknown
future versions and malformed existing schemas fail closed.

The `context_capsules` table stores only:

- bounded identifiers and version numbers;
- capture, expiry, creation, and update timestamps;
- a keyed permission fingerprint;
- a fresh nonce;
- authenticated ciphertext.

Each payload uses AES-256-GCM with a new 96-bit nonce. Domain-separated HKDF
derivations produce distinct encryption and permission-fingerprint keys from a
random 256-bit master key. Policy-critical envelope metadata is encoded
canonically as associated data, so metadata or ciphertext tampering fails
authentication.

The production master key is a non-synchronizing macOS Keychain generic
password under:

```text
service: com.adaptivesurface.desktop.context-capsules
account: master-key-v1
```

The key, plaintext, ciphertext, nonce, and decrypted capsule are never logged.
There is no plaintext fallback. Tests use injected key and nonce providers.
The isolated native QA path permits only a strictly validated QA service name
and a separate application-data directory.

## 4. Retention and deletion

- Maximum durable capsules: eight.
- Expiry: seven days from capture.
- Expired rows are purged when headers are listed and after relevant writes.
- Delete-one removes the row and deletes the master key when it was the final
  row.
- Confirmed clear-all removes all rows and deletes the current local key.
- SQLite `secure_delete` and a best-effort WAL truncate checkpoint reduce
  obsolete encrypted generations.

Key deletion occurs before the final SQLite commit when deleting the last row.
This intentionally fails secure: a rare later commit failure can leave
unreadable ciphertext. The UI then reports that completion could not be
confirmed and requires a re-list/retry; it must not claim success.

Logical row deletion plus key destruction applies to this installation. It is
not a guarantee that APFS snapshots, device backups, or forensic media contain
no historical encrypted bytes.

## 5. Permission and revocation authority

Every save and load binds to native permission facts, including:

- the native Apple bridge gate and its durable consent epoch;
- current native Apple provider authorization status;
- current Contextd source/grant state;
- the validated renderer permission context as defense in depth;
- the capsule contract version.

Paths and other sensitive permission values are input to a keyed fingerprint,
not stored as plaintext capsule metadata.

The Apple gate restores its durable authority before the Tauri command surface
is constructed. A new disable intent advances the native consent epoch and
invalidates capsules from the prior epoch. Frontend bridge updates are
serialized and retried; the native compare-and-set authority prevents stale
updates from silently becoming current. Load checks expiry and permission state
before decryption, repeats the checks after authenticated open, obtains a fresh
native permission snapshot, and finally verifies that the exact encrypted row
is still current before returning it.

This closes same-process stale-save/load and delete/load races and makes shared
database revocation fail closed. The normal product assumption remains one GUI
process. Deliberately launching several application instances with `open -n`
is unsupported: another already-running process may retain its in-memory Apple
read gate until restart, although durable capsule save/load still checks the
shared authority.

No Mail, Calendar, filesystem, connector, Automation, Accessibility,
microphone, or speech permission is added or broadened by Context Capsule
persistence.

## 6. Typed command surface

Only these versioned Tauri commands are exposed:

```text
save_context_capsule
list_context_capsule_headers
load_context_capsule
delete_context_capsule
clear_context_capsules
```

List returns generic, privacy-minimized headers and does not decrypt continuity
state. Load returns one capsule only after the user chooses it and every native
check passes. Native failures map to a closed safe vocabulary such as
`expired`, `source_access_changed`, `key_unavailable`, `corrupt`,
`unsupported_version`, and `unavailable`; raw Rust, Keychain, or SQLite
diagnostics never cross the frontend boundary.

## 7. Frontend lifecycle

In-session capture remains synchronous and exact. Durable save is separate and
best effort, so a storage failure cannot block task switching or workspace
clear.

On startup:

1. the native layer purges expiry and returns generic headers only;
2. the empty workspace shows `Saved context is available`;
3. the user explicitly chooses one capsule;
4. the native layer decrypts and validates that capsule only;
5. the UI shows a fixed-vocabulary `You were / Since then / Next` orientation;
6. the UI states that permission was checked but source freshness was not;
7. source refresh is an explicit next step.

Recovery updates existing workspace state rather than appending a chat
transcript. It never reconstructs arbitrary JSX, HTML, CSS, geometry, or
component props from persisted data.

Settings exposes the seven-day/eight-capsule policy, current availability,
retryable sync state, and a confirmed `Clear all saved context` action. Its copy
is scoped to the current installation and does not overstate forensic erasure.

## 8. Implemented work packages

### CP-1: Contracts and scrubbers

- TypeScript and Rust V1 mirrors with shared fixtures.
- Closed enums, strict unknown-field rejection, scalar/byte/count bounds, and
  durable-only `taskIdentity` validation.
- Privacy-safe headers and safe error envelopes.

### CP-2: Encrypted repository and migration

- Transactional schema v2-to-v3 migration and schema verification.
- AES-256-GCM, HKDF key separation, canonical associated data, and fresh nonce.
- Keychain master-key lifecycle, retention, expiry, delete-one, clear-all, and
  best-effort encrypted-generation checkpointing.

### CP-3: Typed Tauri integration

- Five allowlisted commands registered in the existing invoke handler.
- Native permission-fact derivation and durable Apple consent authority.
- Serialized service access plus final encrypted-row identity recheck.

### CP-4: Recovery experience

- Non-blocking durable save after capture.
- Header-only startup discovery and explicit one-capsule load.
- Stale-request suppression, delete-one, confirmed clear-all, retry state, and
  fixed-vocabulary task orientation.
- Exact same-launch resume remains a separate path.

### CP-5: Release verification

Required evidence before installation:

```bash
npm run verify:release
npm run atlas:check -- --source "$ATLAS_SOURCE"
CARGO_BUILD_JOBS=1 CARGO_TARGET_DIR=/tmp/adaptive-surface-native-tests \
  cargo check --locked --manifest-path src-tauri/Cargo.toml
CARGO_BUILD_JOBS=1 CARGO_TARGET_DIR=/tmp/adaptive-surface-native-tests \
  cargo test --locked --manifest-path src-tauri/Cargo.toml
git diff --check
```

The isolated native acceptance must additionally prove:

1. a synthetic capsule survives two QA launches;
2. no private synthetic sentinel appears in SQLite plaintext;
3. only a generic header is visible before explicit load;
4. the recovered brief requires source refresh;
5. the QA key exists in the QA Keychain service without revealing its value;
6. delete/clear remains absent after restart;
7. the SQLite database reports schema v3 and `quick_check = ok`.

Production acceptance must back up the existing local databases and installed
app, validate the app/DMG identity and architecture, install with a rollback
path, launch the exact installed executable, run status-only capability
diagnostics, quit, and recheck the database. Bundle verification, Gatekeeper
acceptance, and notarization are reported separately.

## 9. Rollback

The safe rollback is to restore the previous `/Applications/Adaptive
Surface.app` from the release backup and leave the schema-v3 database intact.
An older binary should not be pointed at or used to downgrade the schema.
Disabling the UI path stops new saves and loads; deleting the v3 table or
downgrading its schema marker requires a separately approved destructive
migration.

## 10. Remaining product work

Encrypted cross-launch continuity is implemented, but these broader outcomes
remain separate:

- automatic authoritative-source reconstruction and trustworthy `Since then`
  deltas;
- supported concurrent GUI instances;
- full human screen-reader, magnification, forced-colors, localized RTL, and
  reduced-motion acceptance;
- controlled product studies;
- signed Developer ID and notarized distribution when credentials are
  available.
