# Devpost submission draft

This document is ready for owner review. Bracketed values are unresolved and
must not be inferred or submitted automatically.

## Project metadata

- Name: **Adaptive Surface: Project Catch-Up**
- Tagline: **A cited project brief, editable reply, and safe next action from one request.**
- Category: **Work & Productivity**
- Built with: `Codex`, `React 19`, `TypeScript`, `Vite`, `Zustand`,
  `Tailwind CSS`, `Vitest`, `Tauri 2`, `Rust`
- GPT-5.6: add to the technology list only after exact development-session
  evidence is verified. It is not a judge-runtime dependency.

## The problem

Project leads and operations teams often return to a fast-moving project with
its current state scattered across mail, calendars, files, and browser pages.
Finding one item is easy. Understanding what changed, what conflicts, what is
still missing, and what needs a decision is not.

Traditional assistants often produce a summary detached from its evidence or
jump too quickly from a suggestion to an action. The user then has to rebuild
the reasoning and decide whether the automation can be trusted.

## What we built

Adaptive Surface: Project Catch-Up turns one request into a continuous,
grounded decision workspace.

The user asks:

> Catch me up on Demo Project from today, identify what changed and what needs
> my decision, then draft the response.

An immediate workspace skeleton appears while five explicitly fictional
records arrive from mail, calendar, file, and browser source types. A typed
deterministic builder produces a Decision Brief containing what changed,
conflicting information, decisions required, missing evidence, and a
recommended next action.

Every factual claim carries exact evidence IDs and human-readable provenance.
The demonstration includes two conflicting launch dates and a missing Legal
response, forcing the product to expose uncertainty instead of smoothing it
over.

The user can then run:

> Turn that into a reply and remind me to follow up Friday.

The source context remains visible, the brief stays pinned, and the main
surface becomes an editable reply. User edits are preserved while an exact
reminder preview appears behind a revision-bound approval gate.

Approval and denial both produce a durable receipt. The judge flow does not
invoke mail, reminder, file, native-provider, model, control-plane, or external
API action paths. Its instrumented `fetch` boundary receives zero flow calls.
The receipt records `executed: false` and shows every external-effect flag as
`false`.

## How it works

Feature-local versioned contracts define the request, evidence package,
grounded brief, editable reply, reminder preview, approval record, and receipt.
Stable semantic surface IDs preserve context as the workspace changes. Pure
state transitions reject the wrong session, near-match commands, stale preview
revisions, mismatched IDs, duplicate follow-ups, and repeated approvals.

The browser judge route uses fixed synthetic fixtures, reserved `example.test`
identities, and fixture URIs. It needs no connected account, native permission,
Ollama service, or user data. The interface and state transitions are real. The
source data and external effects are intentionally simulated.

## Potential impact

For project leads, delivery managers, and operations teams, the value is one
auditable path from scattered context to a grounded decision and a safe next
action. In the demonstrated scenario, the workspace surfaces a hidden date
conflict, identifies missing Legal confirmation before action, keeps evidence
beside the reply, and preserves human control at the action boundary.

The next product step is to feed the same typed contracts from explicit
user-approved sources. That live-provider step is not presented as part of the
current judged demo.

## Qualifying Build Week work

Adaptive Surface existed before the submission period. Baseline commit
`f0981c33d8e2ed715bdf5764def39ef86f7dab25` is recorded in `BUILD_WEEK.md`.
The qualifying extension adds Project Catch-Up contracts and routing, the
synthetic evidence package, progressive workspace, grounded Decision Brief,
editable reply, exact approval simulation, zero-effect receipt, responsive and
accessible UI, regression tests, no-call invariants, and release evidence.

## Codex, Claude Fable 5, and GPT-5.6 evidence

The broad product plan was challenged in independent Codex and Claude Fable 5
planning passes, exchanged, and reconciled into the bounded Project Catch-Up
corridor. Codex then inspected the repository, recorded the baseline,
implemented the typed transitions and interface, and built the focused test and
browser QA corridor.

Before submission, replace this paragraph with the exact verified GPT-5.6
development-session evidence required by the rules. Do not claim GPT-5.6 as a
runtime dependency. The judge state transitions make zero calls through the
instrumented model, provider, Tauri, action, and `fetch` boundaries.

## Devpost fields

| Field | Draft value |
| --- | --- |
| Submitter type | `[OWNER CONFIRM]` |
| Country of residence | `[OWNER CONFIRM]` |
| Category | `Work & Productivity` |
| Repository URL | Private branch: `https://github.com/gother111/adaptive-surface/tree/build-week/project-catchup`; final submission tag pending |
| Test link | `[OPTIONAL HOSTED URL]` |
| `/feedback` session ID | `[REQUIRED]` |
| Plugin or dev-tool instructions | `Not applicable. Submitted as a Work & Productivity application.` |
| Public video URL | `[REQUIRED PUBLIC YOUTUBE OR VIMEO URL]` |

## Judge instructions

```text
No credentials, connected accounts, native permissions, or local model are required.

Prerequisite: Node.js 20.20.0 or newer.

git clone <REPOSITORY_URL>
cd adaptive-surface
git checkout <SUBMISSION_TAG_OR_COMMIT>
npm ci
npm run dev

Open http://localhost:1420/?judge=project-catchup

Wait for the cited Decision Brief. Run the pre-filled follow-up:
"Turn that into a reply and remind me to follow up Friday."

Edit the reply subject or body. Choose "Approve simulation" or "Deny reminder."
The receipt must preserve the edit and show that every simulated external-action
effect flag remains false.

Optional verification: npm run verify:release
```

## Repository access

The repository is private. GitHub reported `PRIVATE` at
`2026-07-14T07:49:16Z`, with zero pending invitations and only `gother111` as a
collaborator. Access for `testing@devpost.com` and
`build-week-event@openai.com` is deliberately not configured yet by owner
instruction. Record each invitation's UTC timestamp and actual GitHub state if
that release action is approved later, and keep required access through judging.

Do not submit the `main` URL. It does not contain the qualifying branch work,
and project licensing remains unresolved.

## Release rehearsal

The pushed release candidate
`4083371db97c279cafcbf735097ae6057431d3c8` passed a clean private clone under
Node 20.20.0 and npm 11.12.1. A fresh `npm ci`, `npm run verify:release`, locked
Rust check, and locked Rust tests all passed, and the cloned worktree remained
clean. The branch may gain evidence-only commits after this tested
implementation commit; use the final owner-approved tag in the submission.
