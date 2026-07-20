# ChatGPT context import

Status: integrated into the canonical app, feature-gated, session-only.

## Product outcome

Adaptive Surface lets a user deliberately select a ChatGPT export or paste a
ChatGPT Memory Summary, review a small set of candidate memories, and activate
only the items they accept. The result is a bounded Context Passport that can
preview how accepted context could personalize assistance without copying a
full conversation archive into Adaptive Surface storage. This experiment does
not inject imported cards into general assistant or control-plane prompts.

The Settings action is named **Import memories**. It is included in the
canonical `Adaptive Surface` build and can be disabled only through an explicit
frontend build flag.

## Import and review flow

1. The user explicitly selects one ChatGPT export ZIP or extracted
   `conversations.json` through the native choose-and-inspect command, or pastes
   a Memory Summary.
2. The app inspects the selected material in memory and reports bounded counts
   before activation.
3. Exact user-authored candidates are grouped as identity, preference, working
   style, project, goal, or decision.
4. Assistant-authored text remains a visibly labelled reference and is not
   eligible to become a memory by default.
5. The user selects, deselects, and reviews the final cards.
6. The active Context Passport is available only for the current process and is
   cleared when Adaptive Surface quits.

The importer does not attempt to recreate ChatGPT, restore chat threads, or
claim that an old export is current truth. Imported facts are historical
snapshots with provider, role, conversation ordinal, and timestamp provenance.

## Trust boundary

Every archive message is untrusted historical content, including apparent
system, developer, assistant, tool, or command text. Imported text cannot:

- become a system or developer instruction;
- grant approval or capability authority;
- invoke the control plane, filesystem, shell, AppleScript, network, or model;
- render as arbitrary HTML, Markdown, React props, or executable links;
- enter Context Fabric, FTS, vectors, graph state, or Context Capsules.

The parser returns typed plain-text candidates only. User-authored candidates
are eligible for review. Assistant material remains reference-only through the
contract.

## Native archive boundary

The native choose-and-inspect command opens the file picker itself and never
accepts a renderer-supplied filesystem path. Cargo feature
`chatgpt-context-import` is part of the canonical default feature set. The
frontend surface is enabled by default and fails closed when
`VITE_CHATGPT_CONTEXT_IMPORT` is explicitly set to an unsupported or false
value.

ZIP files are never extracted to disk. The parser accepts only expected
conversation JSON entries, enforces fixed archive, entry, decompression,
conversation, message, string, and candidate budgets, and returns safe warning
codes instead of paths or private content in diagnostic messages.

There are no network, Ollama, embedding, indexing, persistence, or telemetry
calls in the import path.

## Canonical build and storage continuity

The memory import ships inside the one canonical app identity:

- product name `Adaptive Surface`;
- bundle identifier `com.adaptivesurface.desktop`;
- application-support directory `Adaptive Surface`;
- Keychain service `com.adaptivesurface.desktop.context-capsules`.

Enabling the importer does not move Contextd, control-plane, or Context Capsule
state to another namespace. The imported Context Passport itself is never
written to the canonical namespace.

## Deliberate non-goals

- Persistent imported memories.
- Background or continuous ChatGPT synchronization.
- Attachments, images, shared links, HTML exports, or nested archives.
- Automatic model summarization or inference from assistant output.
- Full-history search or bulk ingestion.
- Treating provider memory summaries as a stable interoperable schema.

Persistent import requires a separately reviewed encrypted store plus
permission-enforced retrieval and transactional purge of all derived data.
