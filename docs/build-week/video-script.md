# Project Catch-Up video script

Target length: 2 minutes 55 seconds. Record the main flow in desktop dark mode
at 1440 by 900. Use the light and mobile captures only as optional proof shots.

## Recording preflight

1. Use `?judge=project-catchup` in a clean browser tab.
2. Confirm the dark-theme button is selected and the synthetic judge-mode label
   is visible.
3. Keep the context and inspector rails available for the desktop sequence.
4. Rehearse the fixed commands and the edited sentence exactly.
5. Confirm the receipt heading is visible and all five external-effect flags are
   `false`.
6. Before recording, run the corridor once using only the keyboard from the
   command input through the receipt.
7. Verify the route once at literal 200 percent Chrome zoom and once with macOS
   reduced motion enabled, then restore the intended recording settings.
8. Keep the final recording under three minutes and include audible narration.

## Private first-cut rehearsal

The first local pacing rehearsal is complete. Run:

```bash
bash scripts/render-build-week-video-draft.sh
```

The script uses `video-narration-draft.txt`, the five reviewed synthetic
screenshots, macOS voice `Daniel`, and the existing FFmpeg installation. It
creates the ignored artifact
`artifacts/build-week/video-draft/project-catchup-first-cut.mp4`.

Verified output on July 14, 2026 CEST:

- duration: 2 minutes 35.67 seconds;
- video: H.264, 1440 by 900, 30 fps, limited-range `yuv420p`;
- audio: AAC, mono, 22.05 kHz, mean volume -19.5 dB, peak -0.5 dB;
- size: about 4.0 MB;
- SHA-256: `945bde03659c5723420c185a3157056d8aab87f47feab88d954cb1086b7c4884`;
- representative frames at 5, 75, 105, and 140 seconds visually reviewed.

This is a private storyboard and narration rehearsal. It proves pacing, format,
copy, reviewed-fixture use, mobile framing, and the under-three-minute limit. It
is not the final live interaction recording and has not been uploaded. The
final video still needs the real keyboard-driven browser sequence, the verified
GPT-5.6 evidence sentence, and owner-approved publication.

## Timed narration and shots

### 0:00 to 0:18 - Problem

Screen: Start on the initial workspace.

> Project leads return to work and find the truth split across mail, calendars,
> files, and browser pages. The hard part is not finding one item. It is seeing
> what changed, what conflicts, and what needs a decision without losing the
> evidence.

### 0:18 to 0:40 - Request and safety boundary

Screen: Replay the fixed catch-up request. Keep the synthetic label visible.

> This is Adaptive Surface's Build Week Project Catch-Up. I ask it to catch me
> up on Demo Project, identify what changed and what needs my decision, then
> draft the response. Judge mode uses explicit fictional data. It needs no
> account or device permission and does not access Mail, Calendar, local files,
> connected accounts, native providers, or external action adapters.

### 0:40 to 1:12 - Evidence and Decision Brief

Screen: Show the skeleton, evidence arriving, conflict, missing evidence, and
citations.

> The workspace appears immediately. Five fictional records arrive across mail,
> calendar, file, and browser context. Instead of a generic summary, the typed
> builder carries source identities into every factual claim. It catches the
> conflict between Friday, July 17 and Monday, July 20, identifies the missing
> Legal response, and labels the recommended next action as an inference.

### 1:12 to 1:43 - Editable reply

Screen: Run the fixed follow-up. Change the subject to
`Re: Confirming the Demo Project decision`.

> I turn that into a reply and ask for a Friday follow-up. The source rail
> remains visible, the brief stays pinned, and the center becomes an editable
> reply. I can change the wording without losing the evidence. There is no Send
> action in judge mode.

### 1:43 to 2:15 - Approval and receipt

Screen: Show the exact reminder preview, choose Approve simulation, then show
the receipt and false flags.

> The reminder appears as an exact preview tied to one revision. I can deny it
> or approve the simulation. I will approve. The receipt says no reminder was
> created. Every external-effect flag is false. A suggestion never gains
> execution merely because it appeared in the interface.

### 2:15 to 2:44 - Build Week provenance

Screen: Show `BUILD_WEEK.md`, baseline commit, compact qualifying diff, and
passing no-call invariant test.

> Adaptive Surface existed before Build Week, so we recorded its baseline and
> separated prior work from this extension. The final narration here must name
> the exact verified GPT-5.6 contribution. Codex implemented the typed
> contracts, pure transitions, interface, regression tests, and browser QA.

Replace the GPT-5.6 sentence only after the exact session evidence is recorded.

### 2:44 to 2:58 - Close

Screen: Return to the complete workspace.

> The result is one grounded path from scattered context to a decision, an
> editable reply, and a safe next action. Today the demo is deterministic and
> fictional. The same contracts are designed for explicit user-approved local
> sources next.

## Required captured moments

- immediate `0 of 5 records` skeleton;
- completed `5 of 5` brief with conflict, missing evidence, and citations;
- edited reply beside pinned evidence and exact approval preview;
- receipt heading, no-reminder sentence, `executed: false`, and five false
  effect flags;
- optional 375 px mobile action shot.
