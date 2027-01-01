# Public examples

See the [Python](../tests/fixtures/python), [Rust](../tests/fixtures/rust),
[JavaScript](../tests/fixtures/javascript) and [TypeScript](../tests/fixtures/typescript)
fixtures. Each language directory is a separate analysis root.
`calls.expected.json` contains manually annotated distinct call pairs; dynamic
calls deliberately remain unresolved.

From the repository root, run `glyphibe analyze tests/fixtures/python`, then `glyphibe --repo
tests/fixtures/python search calculate`. Open that folder in the desktop to
explore its graph and teaching. Glyphibe parses these examples as data and
never executes them.
