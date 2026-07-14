# Minimal Interface Master Plan

Date: 2026-07-14

## Goal

Make Adaptive Surface feel calm and radically minimal without removing capability,
evidence, safety boundaries, accessibility, or developer diagnostics.

The governing interaction rule is:

> One question, one primary artifact, one obvious next action.

The presentation rule is:

> Show the result, reveal the reasoning, retain the proof.

## Independent review synthesis

Three independent Extra High reviews inspected the repository and existing release
screenshots before implementation.

| Review | Strongest contribution | Weak spot |
| --- | --- | --- |
| Quiet Surface | Exact file-level evidence, complete workflow coverage, and a strong Build Week compatibility warning | The full proposal was too broad to land safely as one refactor |
| Quiet Canvas | A reusable disclosure ladder plus concrete keyboard and focus criteria | A new disclosure framework and command-system merge would add architecture before proving the presentation change |
| Usefulness and trust | The clearest rule for what must stay visible: consequential actions, active privacy state, errors, and uncertainty | Several recommendations were directional rather than implementation-specific |

All three agreed that the problem is not primarily typography or color. The normal
product UI exposed internal process, proof, diagnostics, empty supporting regions,
and routine status at the same visual level as the user's work.

## Master disclosure model

### Always visible

- The primary artifact or answer.
- The persistent command input.
- One immediate action when an action is useful.
- Blocking errors.
- Active microphone or camera privacy state.
- Exact mutating action, target, timing, effect, and Approve/Deny controls.

### Contextual

- Evidence, provenance, sources, and reasoning.
- Transcript while listening and when deliberately reopened.
- Loading state while work is genuinely active.
- Uncertainty attached to the affected result.
- Receipt, rollback, and safety details.

### Settings or diagnostics

- Theme and gaze setup.
- Model endpoint, provider, runtime phase, and latency.
- Browser bridge, sync, indexing, and embedding diagnostics.
- Full paths, raw IDs, adapter names, and developer fixtures.

## Implementation stages

### 1. Quiet shell and workspace

- Keep the bottom command bar as the primary interaction.
- Replace persistent top controls with one accessible overflow menu.
- Move theme, gaze, demo, and developer entry points into that menu.
- Default Context and Inspector closed in normal mode.
- Do not render empty rails or empty rail explanations.
- Reduce the continuity bar to the current task in normal mode.

### 2. Artifact-first surfaces

- Hide routine idle, complete, available, fixture, and live badges.
- Hide confidence, voice latency, adapter, provider, and provenance by default.
- Remove generic Live activity and Agent-ready next filler.
- Keep technical data reachable through Details, Sources, or Activity disclosure.
- Keep approval-critical information visible at the decision point.

### 3. Contextual Search

- Give results the full width until the user selects one.
- Open evidence only after selection and restore focus when it closes.
- Start evidence and retrieval details collapsed.
- Reduce zero-result UI to one explanation and one recovery action, with diagnostics
  under Search details.

### 4. Category-based Settings

- Show one category at a time.
- Default to Essentials.
- Keep Context and privacy controls separate from Advanced operational details.
- Preserve every handler, permission boundary, diagnostic, and deep-link target.

### 5. Sequential context onboarding

- Present privacy choice, source discovery, and access review as separate steps.
- Keep source detection, folder selection, grant, indexing, dismissal, and revocation
  behavior unchanged.
- Move focus to each new step and announce progress.
- Keep access, storage, and revocation facts reachable before a grant.

### 6. Compatibility, verification, and release

- Keep the explicit Build Week judge route visually and behaviorally compatible.
- Do not change native permissions, Tauri capabilities, Rust commands, IPC, local
  data access, typed action contracts, or approval revisions.
- Run targeted tests, typecheck, the complete frontend test suite, golden evaluation,
  browser companion build, production build, and the release verification corridor.
- Build a fresh app bundle, preserve a timestamped rollback copy, and atomically
  replace the installed app.
- Keep Git commit, GitHub push, installation, and live launch as separate evidence
  states.

## Acceptance criteria

- Normal home shows one greeting, one short prompt, up to three suggestions, and the
  command input.
- Normal mode has no persistent theme trio, Gaze label, Command label, developer
  control, demo disclaimer, routine Camera off label, or voice telemetry.
- No empty Context, Inspector, or evidence region is rendered.
- The main artifact owns at least 75% of a wide viewport by default.
- Routine screens do not expose adapter, provider, fixture, runtime phase, latency,
  or intent-confidence language without deliberate disclosure.
- Evidence and diagnostics remain reachable with one deliberate action.
- Approval keeps the exact action, target, timing, consequence, and both decisions
  visible and reachable at narrow widths and 200% zoom.
- Hidden regions are inert or unmounted and contain no reachable focus targets.
- Icon-only controls have accessible names and at least 44 by 44 pixel targets.
- Light, dark, reduced-motion, keyboard, focus restoration, and screen-reader
  behavior remain supported.
- Existing stable IDs, typed surface contracts, permission gates, approval binding,
  evidence, and zero-effect judge invariants continue to pass.

## Release boundary

The Build Week route intentionally carries more visible proof than normal product
mode. Its synthetic label, exact approval boundary, citations, no-Send behavior, and
zero-effect receipt remain compatibility requirements. Product minimalism must not
erase demonstration evidence or weaken the safety model.
