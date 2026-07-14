# Project Catch-Up architecture

Project Catch-Up is one bounded vertical slice inside the existing Adaptive
Surface application. It demonstrates the product interaction model without
claiming that fictional judge data came from a real account or computer.

```mermaid
flowchart LR
  A["Exact catch-up request"] --> B["Explicit judge route"]
  B --> C["Versioned request contract"]
  C --> D["Five fictional evidence records"]
  D --> E["Progressive workspace frames"]
  E --> F["Grounded Decision Brief"]
  F --> G["Exact follow-up request"]
  G --> H["Pure typed patches"]
  H --> I["Editable reply"]
  H --> J["Revision-bound reminder preview"]
  J --> K{"Approve simulation or deny"}
  K --> L["Zero-effect receipt"]

  B -. "blocked" .-> M["Apple and local providers"]
  B -. "blocked" .-> N["Control plane and Foundation runner"]
  B -. "blocked" .-> O["Local model and email generation"]
  B -. "blocked" .-> P["Tauri, network, and external actions"]
```

## Contracts and state

- `src/project-catchup/contracts.ts` defines serializable request, evidence,
  brief, reply, preview, approval, and receipt contracts.
- `src/project-catchup/judge-workspace.ts` builds the deterministic skeleton,
  retrieval, synthesis, and final brief frames.
- `src/project-catchup/judge-actions.ts` contains pure transitions for the
  follow-up, reply edits, approval, denial, and receipt.
- `src/stores/useSurfaceStore.ts` exposes narrow judge-only entry points before
  the normal model, control-plane, provider, and action routes.
- `WorkspaceGrid` and `WorkspaceStage` bind those contracts to allowlisted
  renderers. No arbitrary model-generated HTML, React, CSS, or geometry is used.

Stable semantic IDs survive every surface transition. Source records remain in
the context rail, the Decision Brief moves to the inspector, the editable reply
becomes primary, and the action preview or receipt stays in the interaction
dock.

## Safety invariants

The judge route must satisfy all of these conditions:

1. It is available only at `?judge=project-catchup`.
2. The initial request and follow-up must match the bounded fixture exactly.
3. All source records are fictional, carry fixture provenance, and use reserved
   `example.test` identities.
4. Every factual brief claim names valid evidence IDs.
5. Reply edits update the existing stable surface and survive resolution.
6. Approval binds to the exact action proposal, preview ID, and preview revision.
7. Approval and denial both produce `executed: false` receipts.
8. Mail, calendar, reminders, files, and network flags remain `false`.
9. During judge-flow state transitions, the instrumented provider, model,
   control-plane, Context Fabric, Tauri, action, and `fetch` boundaries receive
   zero calls.

`src/test/project-catchup-judge-invariants.test.ts` instruments those boundaries
and runs clean approve, clean deny, and ten consecutive mixed rehearsals.

## Intentionally outside this corridor

The release does not add OAuth connectors, live mail sending, native reminder
creation, broader filesystem access, new Tauri commands, new permissions, a
general planner loop, or a runtime GPT dependency. The next product step is to
feed the same evidence contract from explicit user-approved sources.
