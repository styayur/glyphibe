# Range-first analysis

Analysis scope names the source region to compute. Learning scale names the object being
examined (token, line, block, file or architecture). Explanation depth selects D1 through D4.
A client can change one without implicitly requesting a repository index.

"Analyze what you need, expand when you ask" means a request for line 8 does not
become a full-file explanation. The returned `RangeAnalysis` keeps the requested
range, the effective ranges, the expansion reasons and the coverage separate.

## Request

`AnalysisScopeRequest` (schema 1, `deny_unknown_fields`) carries a
repository-relative path, one of `selection`, `line_range`, `enclosing_block`,
`file` or `repository`, optional start/end line and column, and a coordinate
unit (`utf16_code_unit`, `utf8_byte` or `char`). Lines are one-based; columns are
zero-based in the declared unit.

Priority is explicit in the UI: a live selection wins over a URL anchor, an
anchor prefills the line range, and repository scope never starts implicitly.
`#L10`, `#L10-L20` and the `C` column variants are recognised by the content
script.

## Response

- `requested` — exactly what was asked for.
- `effective` — byte and line ranges actually materialized, each with
  `reasons` from the fixed wire set: `enclosing_block`, `declaration_context`,
  `import_context`, `referenced_symbol`, `control_flow_context`,
  `configuration_table`, `other_explicit_reason`. The requested range itself is
  always `other_explicit_reason`; context is never labelled as the request.
- `coverage` — requested/effective/parsed line counts, analyzed object counts,
  `complete` (only when the snapshot is complete and the request is fully
  covered) and notes. A partial GitHub render stays `complete: false`.
- `anchors`, `tokens`, `statements`, `blocks` — only objects overlapping an
  effective range, bounded (16 anchors, 24 merged context ranges).
- `profile` — `focused` (selection/line range/block), `full_file` or
  `repository_projection`.

## Enclosing block

A focused scope adds the smallest enclosing block for each requested boundary.
Module/root blocks and empty-name TOML roots are excluded: on a blank line the
result is the requested range plus a note that no enclosing block was proven,
not a silent promotion to whole-file analysis. This also keeps hot range cost
independent of file size.

## Configuration documents

TOML is a `config_document`: table structure, keys and values, with
`configuration_table` expansion. Commands declared in the document are data.
See [config-document-model.md](config-document-model.md).

## Failure and cancellation

Out-of-range lines, unobserved lines, non-integer coordinates and paths that are
not repository-relative are rejected. The extension keeps a monotonic request
sequence: a stale response is ignored, and a page-context change cancels the
worker session. The range cache can only be consulted after the snapshot is
bound and validated.
