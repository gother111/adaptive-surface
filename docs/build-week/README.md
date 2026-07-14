# Build Week release package

This folder contains the judge-facing package for the Adaptive Surface Project
Catch-Up corridor. The application remains the source of truth. These files
explain how to run, evaluate, record, and submit the qualifying Build Week work.

## Package index

- [`architecture.md`](architecture.md): the bounded runtime and safety boundary
- [`qa.md`](qa.md): release checks, browser matrix, and known limits
- [`submission.md`](submission.md): Devpost-ready copy and unresolved owner fields
- [`video-script.md`](video-script.md): a timed narration and shot list under three minutes
- [`video-narration-draft.txt`](video-narration-draft.txt): reproducible first-cut narration
- [`screenshots/`](screenshots/): manually reviewed synthetic judge-mode captures

Run `bash scripts/render-build-week-video-draft.sh` from the repository root to
create the ignored private rehearsal artifact described in `video-script.md`.

## Judge route

```bash
npm ci
npm run dev
```

In a second terminal:

```bash
open "http://localhost:1420/?judge=project-catchup"
```

No account, native permission, local model, or private user data is required.
The route uses reserved `example.test` identities and fixed fixture URIs.

## Release boundary

The five screenshots in this folder were captured from the browser-only
synthetic route and are pinned by SHA-256 in
`privacy/build-week-release-policy.json`. `npm run privacy:verify-release`
checks the complete baseline-to-candidate delta, file types, and reviewed
screenshot hashes.

That delta check does not erase older repository history. Three historical
baseline screenshots and one historical QA workbook still contain a local
username or path. The repository was made private and GitHub reported
`PRIVATE` at `2026-07-14T07:49:16Z`. There were zero pending invitations and
`gother111` was the only collaborator. Both official judge invitations remain
deliberately deferred; the repository must remain private unless the owner
explicitly approves remediation and a history-level privacy review.
