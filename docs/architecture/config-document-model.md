# Configuration document model

TOML files (including Calligra's `.codeforge.toml`) are parsed by a dedicated
extractor. They are documents, not programs.

## Object model

| Scale | TOML object |
|---|---|
| Token | `config_key` and `config_value` tokens with byte/line spans |
| Statement | `config_entry` — one key/value entry, including its table context |
| Block | `table` — a table header with its entries; nested and array tables have their own names (`commands.test`, `jobs[0]`) |

Dotted keys, quoted/Unicode keys, arrays, inline tables, arrays of tables,
datetimes, comments and multiline strings all map to these three scales. Implicit
parent tables (created by `[a.b]` without `[a]`) derive a span from their
descendants instead of being dropped. Empty tables keep their header span. Block
and statement IDs include both start and end bytes (and the block name) so tables
that begin on line 1 cannot collide.

Validation is delegated to `toml_edit`, whose immutable `Document<String>` parse
preserves source spans. Invalid TOML is reported as an error and is not repaired.

## Execution boundary

The following are **data only** and are never executed, spawned, resolved or
fetched:

- `program`, `args`, `cwd`, `timeout_secs` and any command/script field;
- file paths mentioned in values (they are not opened);
- TOML-declared build/test/syntax commands.

Statements carry the limitation "values are shown as written and are never
executed"; file limitations repeat that TOML is a configuration document.
Escape hatch capabilities for TOML: token/line/block true, symbols, control flow
and data flow false.

## Range attribution

A selection or line range inside a table expands to `configuration_table` for
that table only; it never turns into a command run or a whole-repository
analysis. Cross-table line ranges report each contributing table. Partial
snapshots keep `complete: false` and disclose that only part of the file was
observed.

## Reserved interfaces

JSON and YAML are reserved parser backends (`ParserBackend`/`DocumentKind`).
v1.3.2 does not claim support for them and does not ship extraction or
execution semantics for those formats.

## Limits

- A configuration document is not type-checked against a schema; keys are shown
  as written.
- The extension still applies its 2 MiB per-file and shared repository byte
  budgets to TOML sources like any other file.
- Calligra acceptance uses the fixed commit
  `583590dd6e3c2ca010de9d54a616dae46b917a55` and the 17-line
  `.codeforge.toml` recorded in `crates/glyphibe-learning/tests/calligra_toml.rs`.
