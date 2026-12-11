# Learning model (v1.3.0 Lexis)

Glyphibe treats comprehension as navigation over five scales, not as one
repository-wide label per token:

| Scale | Object | Primary use |
| --- | --- | --- |
| token | one syntax token with its role and unique static binding | unknown word or identifier |
| line | one physical source line, related statements and enclosing blocks | a single instruction |
| block | module, function, method, class, lambda, closure, condition, loop or handler | a readable unit and its bounded control flow |
| file | parsed snapshot plus top-level blocks and graph node | file orientation |
| architecture | file node projected from the shared repository graph | where this file sits |

## SourceSpan and snapshots

Every coordinate is repository-relative and bounded to one parsed snapshot.

- Lines and columns are one-based. Columns count UTF-8 bytes internally.
- `start_byte`/`end_byte` are half-open UTF-8 offsets into that snapshot.
- Browser selections arrive as zero-based UTF-16 code units and are converted
  before any token is selected. Passing a byte column as a character column is a
  contract error, not a tolerated approximation.
- A `SourceSnapshot` records repository, revision, path, content hash, byte and
  line counts, whether it is complete, and the observed line ranges.
- A request outside the observed ranges returns a `partial` anchor. The engine
  never shifts a later rendered range to line 1 and never invents a token for a
  line that was not observed.

## Anchors

A `LearningAnchor` binds `id`, `scale`, `status`, snapshot identity, a primary
span, optional token or graph identifiers, candidates, notes, and the enclosing
block/file/architecture identifiers. Status is explicit:

- `complete`: the snapshot observed the target and the selected scale was found.
- `partial`: the target lies outside observed source or rendered/truncated data.
- `ambiguous`: more than one token intersects the selection; candidates are
  listed instead of silently choosing by name.
- `unknown`: syntax exists but no scale object could be proven; the physical line
  is the real fallback object.
- `stale`: available to clients that bind a snapshot and later discover different
  content.

Anchors are deterministic values for one snapshot. They are not persisted as
permanent graph nodes.

## Symbol resolution

One owned `SymbolResolver`, shared by the repository graph and learning
extraction, resolves declarations, lexical scopes, parameters, locals, imports
and aliases. A token receives `resolved = true` only when static name and scope
resolution finds exactly one declaration. Same-name identifiers are never
treated as the same variable. Member access, dynamic imports, reflection,
prototype mutation, macro expansion and unresolved cross-file names keep
`resolved = false` and disclose why.

## What is stored

The repository graph stores files, declarations, calls and dependencies. Tokens,
statements, blocks and control-flow edges are created lazily for a file a reader
is inspecting and cached per snapshot. They do not enter the global graph, do not
accumulate across files, and are discarded on session reset or snapshot change.
The cache is bounded and keyed by content hash.

## Control flow

Blocks carry a bounded CFG with entry, exit, statements, branches, loops, returns,
throws and catches. Branches retain true/false and loop-body edges. The model is
summarized for readers and is not flattened into a claim of runtime execution.
Budgets are disclosed when reached.

## APIs

The same Rust implementation is exposed through:

- CLI: `glyphibe learn <path> --line N --column N --scale token|line|block|file|architecture --depth 1..4`.
- WASM: `learning/capabilities`, `learning/snapshot`, `learning/register`,
  `learning/inspect`, `learning/project`, `learning/zoomIn`, `learning/zoomOut`,
  `learning/explain`, `learning/related`, `learning/evidence`.
- MCP: `learning_inspect`, `learning_explain`, `learning_project`,
  `learning_zoom`, `learning_related`, `learning_evidence`,
  `learning_capabilities`.

No TypeScript parser, resolver, data-flow model or explanation generator exists
in the extension. The panel renders kernel responses and the content script only
maps DOM selections and highlights returned spans.
