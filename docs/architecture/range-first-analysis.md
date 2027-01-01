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
  `configuration_table`, `other_explicit_reason`. A selection, line range or repository
  projection starts with `other_explicit_reason`. An explicit block request
  uses `enclosing_block` or `configuration_table` when the block is known.
  A whole-file request has an empty reason list. Overlapping ranges combine
  their reasons. Read `requested` for the original coordinates.
- `coverage` — requested/effective/parsed line counts, analyzed object counts,
  `complete` (only when the snapshot is complete and the request is fully
  covered) and notes. A partial GitHub render stays `complete: false`.
- `anchors`, `tokens`, `statements`, `blocks` — only objects overlapping an
  effective range, bounded (16 anchors, 24 merged context ranges).
- `profile` — `focused` (selection/line range/block), `full_file` or
  `repository_projection`.

## Enclosing block

For source code, a selection or line range adds the header of the smallest
proven block at each boundary. Request `enclosing_block` to include the body.
A token or statement that extends beyond the selection can contribute
`declaration_context`. The [range extractor](range-extractor.md) uses the
whole syntax tree to find these boundaries.

If an explicit block request finds no enclosing block, the response records
the fallback to the requested range. A module root or unnamed TOML root
alone does not justify expanding the request to the whole file.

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
