# Semantic presentation in Lucidity

A reader should be able to tell what changes, what depends on it and where the evidence lives.
For example, selecting `total += price * units` exposes a possible read and update of `total`,
the operands `price` and `units`, and the two operators. A numerical reading explains
multiplication followed by the update. The Python explanation also warns about sequence
repetition, special methods and in-place updates. A JavaScript or TypeScript reader sees the
possibility of string concatenation. The names alone establish no business purpose, unit,
runtime type or value.

## One contract across surfaces

[LearningEngine::explain](../../crates/glyphibe-learning/src/explain.rs) builds a
[LearningExplanation](../../crates/glyphibe-core/src/learning.rs). Native clients and the
extension's WASM worker use the same Rust code. The existing CLI command, MCP tools,
`learning/explain` method, snapshot identities and learning schema version remain available.
The new optional `presentation` field has its own `version` of 1. A consumer can still read
`title`, `summary`, `sections`, `knowledge`, `navigation`, `evidence` and `limitations`
when this field is missing or its version is unknown. The localized title and summary are
reading text and can change across versions. Consumers should use structured fields for
logic. Rust applications constructing public structs with struct literals must include
the new fields. Older serialized explanations are accepted without them.

| Location | Purpose |
| --- | --- |
| `anchor` | Subject, scale, status, primary coordinates and snapshot identity |
| `title` and `summary` | Selected object and a localized answer at the requested depth |
| `presentation.role` and `kind` | Selected token role and relevant block or table kind |
| `presentation.parts[]` | Kind, source text or table name, localized detail and navigable source span |
| `presentation.example` | Optional original teaching snippet. It carries no source span or execution result |
| `presentation.uncertainties` and `truncated` | Visible caveats and whether presentation stopped early |
| `knowledge` | Original registry entries selected by operation, role and block. Prerequisites refer to registry entries |
| `navigation` | Available static destinations, each with its own evidence kind |
| `sections`, `limitations`, `evidence` | Depth-specific technical information, raw diagnostics and source evidence |

Each part's `span` is a source coordinate in the parent snapshot. Byte ranges are half-open.
Displayed fragments may be shortened with an ellipsis. An outline table label can include
its hierarchical name. Navigation always uses the recorded coordinates. Preserve original
UTF-8 bytes when looking up a span. GitHub selections use zero-based UTF-16 columns, whereas
the parser's source spans have one-based lines and columns. See the
[learning model](learning-model.md) and [range extractor](range-extractor.md).

## Five questions

| Scale | Reader's question | Source evidence |
| --- | --- | --- |
| Token | What does this word do here? | Role, enclosing operation, optional example and uniquely resolved declaration |
| Line | What is read or updated? | Logical statement, possible reads and writes, calls and operators. A line inspection with an inclusive `end_line` covers the selected range |
| Block | What enters, can happen and can leave? | Parameters, source-ordered branches, loops, calls and explicit returns. Some Rust tails and expression-bodied arrows also provide result expressions |
| File | Where can I start? | Top-level declarations, exports, import statements or typed configuration fields |
| Architecture | What can I follow from here? | Local module references. Indexed clients may also have directional graph evidence. Imports alone cannot confirm a destination or establish a business module |

The four depths answer different questions. D1 states the visible operation. D2 explains
how syntax groups the operands or clauses. D3 connects possible inputs, bindings, control
and outputs. D4 explains a constraint worth checking when making a change. For example,
splitting a compound update can change evaluation order or evaluate its target twice.
No depth attributes a motive to the author.

## Evidence and resource boundaries

- The reader borrows the syntax tree used by range extraction. A bounded traversal seeks
  directly to overlapping children and retains logical operands across physical lines.
  The presentation limit is 96 parts. The local traversal limits visits to 2,048 nodes and
  the expression walk to 256 nodes per operation. A long selection can be split into
  smaller requests. Results indicate truncation.
- File and architecture inspection use a module outline and top-level syntax. Cold
  inspection does not build the complete token, statement, per-line or control-flow index.
  Explicit whole-file range requests and projections into smaller objects retain their
  existing semantics. Detailed control flow is requested only at block depth 3 or 4.
- [TOML extraction](../../crates/glyphibe-parser/src/learning_extract/toml_extract.rs)
  derives value types from parsed data and groups fields by their table identities.
  Configuration outlines collect a bounded field directory without generating tokens
  or statements. A Python `program` in the same table as a string-array `args` can suggest
  how the values fit together. The consumer defines their behavior. No declared command
  runs and no path is checked. Empty tables and some nested inline fields may be absent
  in the compact directory.
- A separate request to `learning/related` with `{anchor, references: true}` expands
  [nearby uses](../../crates/glyphibe-learning/src/references.rs) on demand. The ordinary
  request with just an anchor retains its response. Each expanded reference adds
  `access` with a value of `read`, `write`, `read_write` or `call`. Candidates must resolve
  to the same declaration location in the same complete snapshot. The search covers at
  most 128 lines on either side, 64 KiB and 32 matches. Empty results can mean unresolved
  bindings or insufficient coverage. Runtime dispatch and aliasing remain unknown.
- Syntax may be partial, malformed or unsupported. The reader can report an operation
  without proving its result. Previewing a call never proves its target. No source code
  is evaluated, no repository is downloaded by this layer and no provider is contacted.

## Reviewable fixtures

[Presentation cases](../../crates/glyphibe-learning/tests/presentation.rs) check concrete
phrases, operation kinds and exact source substrings in Python, Rust, JavaScript,
TypeScript and TSX. [The pinned Calligra fixture](../../crates/glyphibe-learning/tests/calligra_toml.rs)
checks three named tables, twelve fields, the neighboring program and the distinction
between declaration and interpretation. [Browser dispatch tests](../../crates/glyphibe-browser/src/lib.rs)
exercise missing-field deserialization, stale evidence rejection and a shadowing example
that distinguishes a compound update from a read. These are engineering checks. They
cannot establish how well a learner understood the examples.


### Sample review from a packaged candidate

**VERIFIED_LOCALLY** for the following sample outputs. The candidate kernel had SHA-256
`3d57efa9a0cd5093c3fba43a3becf261691a27ab4092b35c9086041909eae23a`.
A Node client used the [WASM smoke test's memory and call helpers](../../scripts/wasm-smoke.mjs)
to open a source-only session, inspect the position and explain the same anchor at each
depth. Only the summary is quoted here. The typed parts and warnings remain separate.
These are engineering observations on this build, with no learner responses.

For `velocity += acceleration * dt;` in a TypeScript file, the independent expectation
is that both operands contribute to the right side, and the previous target participates
in its update. There is no proof of velocity units or a numeric-only JavaScript addition.

| Depth | Observed Chinese summary | What to check |
| --- | --- | --- |
| D1 | 计算 acceleration 与 dt 的乘积，再用 += 更新 velocity。 | Right-hand product and target identified |
| D2 | += 是复合赋值。右边即使包含多个运算，也作为一个整体参与更新。 | Operation grouping explained |
| D3 | 可能读取 velocity, acceleration, dt，计算结果可能写入 velocity。 | Target appears as input and possible output |
| D4 | 为中间结果命名能让计算步骤更清楚。拆开更新操作时，要保留求值顺序，避免对目标求值两次。 | A constraint on rewriting, with no claim of author intent |

The accompanying warning was “JavaScript 的 + 可以做数值加法，也可以拼接字符串。这里无法确定运行时类型。”

| Source and selection | Observed D1 summary | Independent check |
| --- | --- | --- |
| Python `return sum(items)`, token `return` | Exit the current function and optionally give a result to its caller. | The context points to `sum(items)`, separate from the authored example |
| [Python function](../../tests/fixtures/python/main.py#L4-L7), Block | The function calculate(value: int) checks value > 0. Possible return expressions include double(value), 0. | The positive branch and fallback differ. Neither is predicted to run |
| Rust `let text = &v;`, Line | Bind text to the reference &v. The borrow itself does not transfer ownership. | No claim that the borrow checker accepted the surrounding program |
| [Pinned Calligra field](https://github.com/styayur/calligra/blob/583590dd6e3c2ca010de9d54a616dae46b917a55/.codeforge.toml#L3), token `args` | In commands.syntax, args has type array of strings and value ["scripts/verify_web.py", "typecheck"]. Alongside program, this suggests a Python script path and arguments. | Table name and two strings are observed. The consumer, execution behavior and path existence are unverified |
