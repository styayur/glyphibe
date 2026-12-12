# Intent-driven reading

The entry point is a selected source span or an inclusive pair of lines. The panel translates explicit actions into a small set of kernel requests. No free-form prompt or external model is involved. A reader can widen the view, follow a relationship or look up a term without learning the names of the underlying APIs.

## Request routing

| Intent | User action | Local work and boundaries |
| --- | --- | --- |
| Understand | Select a word, statement or several lines | Open the observed source, request `learning/range`, inspect the chosen coordinates, then call `learning/explain`. Render the versioned presentation, navigation and knowledge already in the result |
| Trace | Open a definition, expand References or ask who calls a function | Use a resolved definition span directly. Request nearby uses with `learning/related` and `references: true` only when expanded. Caller and callee actions explicitly request a file graph and query `graph/related_symbols` |
| Impact | Ask what might be affected by a change | Use `impact` with the selected graph node, direction and bounded distance. Show truncation and possible effects separately from observed direct links |
| Orient | Switch to File or Architecture, browse objects or show a graph | The first two actions use `learning/inspect` and `learning/explain` on the existing source. Browsing objects and drawing the graph request graph work. Repository downloads require an explicit repository action |
| Learn | Open a term, its prerequisites or the registry search | Use the localized concept already in the explanation, then request `knowledge/path` or `knowledge/search` as needed. Question, hint, answer and review stay optional |

A file outline never requests a whole-file learning range. Ordinary scale changes use the original source coordinates. A multi-line Line query passes both endpoints. A selected span overlapping several Rust tokens opens the statement view. A token click in the explanation reveals the supporting GitHub lines and reads the addressed token using the kernel's byte coordinates. DOM-originated columns stay zero-based UTF-16. The reader never equates positions from these two coordinate systems.

## State ownership

[App.tsx](../../apps/extension/src/panel/App.tsx) owns the current GitHub context, the active anchor, explicit intent and user preferences. [LearningView.tsx](../../apps/extension/src/panel/LearningView.tsx) uses the kernel's typed semantic parts to choose the reading layout. The UI performs no expression parsing. A prior valid integer depth in Chrome local storage is retained, including a deliberately chosen D2. Missing or invalid values start at D1. Preference loading finishes before automatic selection analysis.

The [local reference lookup](../../crates/glyphibe-learning/src/references.rs) rechecks the selected declaration against the snapshot. It is limited to the same file, at most 128 lines on either side, 64 KiB and 32 matches. An empty result gives no evidence about more distant uses. A local definition jump and nearby lookup do not request a graph. An explicit **Open imported source** action can fetch candidates for a literal relative import at a pinned revision. The Rust resolver establishes whether a unique target exists.

The learning worker is separate from the graph worker. A context, source or credential-generation change cancels pending work and resets the current session. Sequence numbers reject obsolete range and explanation responses. For visible file text the learning worker starts loading the packaged module while the panel retrieves the source. It receives the actual source only after the authorization generation check. Opening settings requests the cache list and can request capabilities for the current path. A normal first read needs no capability query, registry search, source excerpt or graph worker.

## Graph coverage

Graph requests preserve the [Focus implementation](../../apps/extension/src/panel/graph-analysis.ts) for incremental checkpoints, the graph deadline, streaming limits and page cursors. A direct relationship query requests up to 80 edges within 256 KiB. The panel ignores unproven same-name matches. A resolved span or containing source node determines the focus. A requested graph can be cancelled independently of the current-file reader.

The neighborhood, dense and cluster layouts are display choices for a bounded graph. The current file's imports are visible without repository indexing. Naming a module cannot verify its target path. The panel reports missing coverage and budget exhaustion, keeps raw diagnostics under the information button and offers retry on graph failure. For a configuration document, the Rust reader supplies table names, typed entries and evidence of neighboring fields. It never runs a declared program or checks a script path by executing it.

See the [semantic presentation contract](semantic-presentation.md), [design notes](../design/lucidity-design-system.md) and [browser guide](../user-guide/browser-extension.md).
