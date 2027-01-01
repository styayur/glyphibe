# Analysis scope model

`AnalysisScopeKind` names the user's intent. It is not an explanation depth and
not a cache level.

| Scope | Request needs | Effective context | Profile |
|---|---|---|---|
| `selection` | start line and optional columns/end line | requested bytes, block header, import context and referenced definition when available | focused |
| `line_range` | start line and optional end line | through the end of the final line, block headers at both ends and import context | focused |
| `enclosing_block` | at least a start line | requested line or the smallest proven block; fallback note when none | focused |
| `file` | path | whole source | full_file |
| `repository` | path (one file projected) | whole source plus repository projection note | repository_projection |

Expansion reasons are stable strings and appear in the public JSON:

```
enclosing_block, declaration_context, import_context, referenced_symbol,
control_flow_context, configuration_table, other_explicit_reason
```

In v1.3.2, `declaration_context` and `control_flow_context` were reserved.
The [current extractor](../../crates/glyphibe-learning/src/scope.rs) uses
`declaration_context` when a statement or token overlaps the selection and
extends beyond it. It still reserves `control_flow_context`.

Adding a reason is an additive
wire change; replacing or relabelling one is a schema change.

## Requested vs effective vs coverage

- **Requested range** is user coordinates, echoed back unchanged (defaults made
  explicit: unit, columns, end line).
- **Effective ranges** are byte intervals that were materialized. Overlapping
  intervals are merged and their reasons unioned; the merged note lists each
  contributing context.
- **Coverage** counts lines and objects, and `complete` is true only when the
  snapshot is complete and an effective range fully contains the request.
  Syntax errors and early stops at an extraction budget also prevent a complete
  result.

A response never claims that context is the selection, never reports an
unobserved line, and never reports partial coverage as complete.

## Mapping to scales

Token, line, block, file and architecture remain the learning scales. A range
analysis returns anchors at the requested start line (token if present, line,
block), while tokens/statements/blocks are bounded by effective ranges. Scale
projection and zoom continue to use snapshot-bound `LearningAnchor`s; an anchor
from a replaced snapshot is rejected.
