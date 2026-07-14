# Build Week QA and release evidence

This ledger separates automated proof, live browser proof, and owner-gated
release actions. It does not treat a generated screenshot or a passing unit
test as evidence that an external action occurred.

## Environment

- Workspace: macOS local checkout
- Branch: `build-week/project-catchup`
- Baseline: `f0981c33d8e2ed715bdf5764def39ef86f7dab25`
- Judge URL: `http://localhost:1420/?judge=project-catchup`
- Native app: not launched or modified
- Implementation dependencies: existing installation only
- Release rehearsal: fresh private clone and fresh `npm ci` under Node 20.20.0
  and npm 11.12.1

## Focused safety proof

| Check | Result |
| --- | --- |
| Project Catch-Up action, store, workspace, and boundary tests | Passed: 4 files, 26 tests |
| No-call invariant suite | Passed: 3 tests, including approve, deny, and ten consecutive rehearsals |
| Provider/model/control-plane state | Unchanged across the judge flow |
| External-effect receipt flags | Receipt reports mail, calendar, reminders, files, and network all `false` |
| MediaPipe vendor hashes | Passed: 7 pinned assets |
| Build Week release privacy gate | Passed for the complete 60-file candidate delta and 5 reviewed screenshots |
| Locked offline Rust check | Passed with 3 existing native compiler warnings |
| Locked offline Rust tests | Passed: 174 tests, 0 failed, 1 ignored |

## Browser matrix

| View | Evidence | Result |
| --- | --- | --- |
| 1440 by 900, dark | Complete brief, editable reply, approval, approve receipt, deny receipt | Passed |
| 1440 by 900, light | Complete brief and readable semantic tokens | Passed |
| 320 by 568, dark | Action preview, 44 px controls, no page overflow, no hidden tab stops | Passed after track-width correction |
| 375 by 667, dark | Mobile action controls visible together | Passed |
| 375 by 667 receipt | Receipt focused, dock scroll reset, receipt heading visible | Passed |
| 414 by 896 and short desktop widths | Earlier brief and action smoke checks | Passed |
| 1920 by 907 Chrome, keyboard only | Command to preview, edited subject, tab order, approval by Enter, receipt focus, preserved edit, zero-effect flags | Passed |
| 960 by 454 Chrome | 200 percent reflow-equivalent layout, vertical reachability, action controls, no horizontal overflow | Passed after breakpoint-state correction |

The browser checks confirmed human-readable source titles, UTC timestamps,
exact evidence IDs, explicit fixture origins, a visible synthetic-mode label,
no Send action, and explicit zero-effect receipts.

The 960 by 454 result halves the 1920 by 907 CSS viewport and therefore tests
the layout conditions expected at 200 percent zoom. It is recorded as a reflow
proxy because the available browser control could not change Chrome's native
zoom setting. It exposed a real stale-rail-state bug when crossing the 1100 px
breakpoint; the corrected route now resynchronizes the judge rails and uses one
vertical scroll path at very short heights. Literal Chrome zoom and a live
macOS reduced-motion preference remain recording-browser checks.

Reduced-motion behavior has code-level and automated proof: the global Motion
configuration follows the user preference, structural workspace animation is
disabled when that preference is active, the CSS reduce-motion query collapses
animation and transition duration, and the focused motion suites pass 7 of 7
tests across 2 files. This is not represented as a live OS-preference test.

## Screenshot inventory

| File | Purpose |
| --- | --- |
| `01-decision-brief-dark.jpg` | Completed cited brief in the primary dark recording theme |
| `02-reply-and-approval-dark.jpg` | Editable reply, pinned context, brief inspector, and exact action preview |
| `03-zero-effect-receipt-dark.jpg` | Preserved reply plus approved simulation receipt and false effect flags |
| `04-decision-brief-light.jpg` | Light-theme fallback and token proof |
| `05-mobile-action-preview-dark.jpg` | 375 px responsive action controls |

All five captures are JPEG files with matching extensions. They contain only
fictional judge data and were visually reviewed before their hashes were added
to the release privacy policy.

## Full release corridor

Run from the repository root:

```bash
npm run verify:release
cargo check --locked --offline --manifest-path src-tauri/Cargo.toml
cargo test --locked --offline --manifest-path src-tauri/Cargo.toml
git diff --check
```

`npm run verify:release` includes the focused privacy check, vendored Security
Pack verification, MediaPipe hash verification, TypeScript typecheck, full
Vitest suite, golden evaluations, browser companion build, and frontend
production build.

Latest local release result: passed with 65 Vitest files and 324 tests, 55 of
55 golden tasks with all metrics at 1.0, both frontend builds, 174 Rust tests
passed, 0 Rust failures, and 1 ignored Rust test. Vite retained its existing
large-chunk and ineffective Motion dynamic-import warnings. Rust retained its
existing EventKit deprecation and two speech-bridge unused-parameter warnings.

The same corridor passed from an isolated source snapshot containing only
tracked plus intended untracked working-tree files. That run repeated 65
Vitest files with 323 tests, all 55 golden tasks, both frontend builds, the
locked offline Rust check, and 174 passed Rust tests with 1 ignored. The
snapshot linked the existing `node_modules`, so it proves source portability
but not a fresh dependency installation.

The pushed release candidate `4083371db97c279cafcbf735097ae6057431d3c8`
then passed from a clean private clone. The remote and cloned SHA matched, the
clone started clean, `npm ci` installed 364 packages, the complete release
corridor passed, locked Rust check and tests passed using isolated caches, and
the clone remained clean afterward.

GitHub Actions run `29316177214` independently passed at the same SHA. Its
clean checkout, fresh `npm ci`, complete frontend release corridor, locked
Rust check, and locked Rust tests all completed successfully.

The fresh install reported 4 npm advisories overall. A production-only audit
reported 1 moderate and 1 high transitive advisory in `markdown-it` and
`linkify-it`, reached through `tldraw` -> `@tiptap/pm` ->
`prosemirror-markdown`. Fixes are available, but no automatic dependency or
lockfile change was made during the release rehearsal.

## Reproducibility boundary

The private branch is pushed, and its first release-candidate commit was
rehearsed from a clean clone with a fresh dependency installation. The
rehearsal used isolated npm and Cargo caches, verified the exact remote SHA,
ran `git diff --check` against the recorded baseline, and ended with a clean
worktree. The temporary rehearsal directory remains available for audit during
this release session.

## Owner-gated release checks

- Verify literal 200 percent Chrome zoom and live macOS reduced motion in the
  final recording browser. The keyboard-only corridor and equivalent 960 by
  454 reflow dimensions already pass.
- Confirm submitter type and country.
- Repository visibility is private and verified. Resolve project licensing
  separately before submission.
- Both official judge invitations are deliberately deferred. GitHub reported
  zero pending invitations and only `gother111` as a collaborator at
  `2026-07-14T07:49:16Z`.
- Record the exact GPT-5.6 development evidence and required `/feedback` ID.
- The Build Week branch is committed and pushed. Create the submission tag,
  upload the public video, and submit the Devpost entry only when authorized.

Three historical baseline screenshots and one QA workbook remain unchanged
outside the candidate delta because they contain an older local username or
path. Repository history therefore remains private-path-only unless the owner
explicitly approves remediation and a history/privacy review.
