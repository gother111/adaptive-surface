# Context Capsule Cross-Launch QA, 2026-07-17

Status: `LIVE_ACCEPTED_ISOLATED_QA` for privacy-safe cross-launch orientation.

This record covers an isolated QA app identity and data directory. It does not
claim installed-production-app acceptance, live provider correctness,
notarization, or exact restoration of source-backed workspace content.

## Scope and isolation

- QA bundle identifier: `com.adaptivesurface.desktop.qa`.
- Per-run Keychain service:
  `com.adaptivesurface.desktop.qa.context-capsules.20260717-130109`.
- Isolated data directory:
  `artifacts/native-qa/context-capsule-20260717-130109/`.
- The scenario used a synthetic message draft. No personal source or live Mail
  content was required.

## Accepted two-launch sequence

1. The QA app created a synthetic draft and showed its bounded fields in the
   same launch.
2. Clearing the workspace captured a durable semantic capsule.
3. The QA Keychain item was confirmed present without reading or printing its
   secret value.
4. The isolated SQLite repository reported schema version 3 and
   `PRAGMA quick_check = ok`. Two encrypted capsule rows were present.
5. A binary search of the database and WAL did not find the synthetic draft
   sentinels. This is evidence against plaintext storage in those files, not a
   forensic-erasure claim for snapshots or backups.
6. After quitting and relaunching under the same isolated identity, startup
   exposed only generic saved-context availability and a count. It did not
   reveal the draft fields before explicit load.
7. Explicitly loading the capsule rendered a three-part orientation brief:
   the prior operation, the fact that source freshness had not been checked,
   and the next step to refresh permitted sources. The recovered surface
   explicitly stated that live details were closed and did not restore the
   synthetic draft body.

## Defect found and corrected during QA

The first explicit-load run exposed a typed-boundary mismatch: the resume
renderer rejected the durable projection's optional `taskIdentity` field and
fell back to generic component props. The parser boundary was aligned with the
strict durable V1 contract, and the cross-launch renderer was changed to use
only the fixed-vocabulary orientation model. The corrected app was rebuilt and
the explicit-load sequence above was observed live.

A later small change suppresses the generic orient route's review-only
`Continue` action for `resume_summary`, so it cannot compete with the required
source-refresh guidance. That final action-suppression change is covered by the
automated workspace and fluid-motion tests; it is not claimed here as a second
rendered acceptance run.

## Supporting verification

- Final frontend suite: 156 files and 1,500 tests passed.
- Golden evaluation: 58 of 58 passed.
- Native Rust tests: 260 passed and 3 ignored, with no failures.
- Atlas verification: 64,800 workflows, 94 named surfaces, and eight cognitive
  grammars passed.
- The production app bundle and DMG were built separately after the isolated
  QA run and were later installed. That later installation is not treated as
  evidence for this isolated QA identity.

## Remaining boundaries

- Cross-launch recovery is an orientation checkpoint, not an exact render
  snapshot and not proof that source content is fresh.
- Deliberately running multiple GUI processes is unsupported. A second process
  can retain its in-memory Apple-read gate until restart, although durable
  capsule access rechecks shared consent state and fails closed.
- A failed permission-off IPC request is remembered only in the current
  frontend process until the persisted native disable succeeds.
- Keychain-first deletion can leave inaccessible ciphertext if the following
  database transaction fails; the UI reports that outcome as unconfirmed.
- Logical deletion and key destruction do not guarantee forensic removal from
  APFS snapshots or external backups.
- Installed-app launch and schema migration were verified separately. Recovery
  under the production identity, live native capability diagnostics,
  notarization, empirical human studies, and full assistive-technology
  acceptance remain separate release evidence.
