# Learning semantic evaluation

The v1.3.0 learning model is checked by an authored corpus in
`crates/glyphibe-learning/tests/semantic_eval.rs`. All fixtures and expectations
are original, reviewed static inputs under MPL-2.0; no repository content, private
data, captured sessions or provider output is used.

## Corpus

- 50 fixtures: 12 JavaScript, 12 Python, 12 Rust, 7 TypeScript, 7 TSX.
- Each fixture names one declaration token, its expected resolved symbol and the
  enclosing declaration and kind a reader should see.
- Each fixture runs nine independent checks:
  1. the token span points at the selected identifier;
  2. the declaration has one resolved symbol with the expected name;
  3. a line anchor is complete and on the same physical line;
  4. a block anchor encloses the selected token;
  5. the block explanation names the expected declaration and syntax kind;
  6. the explanation is non-empty and keeps disclosed limitations;
  7. a projection returns objects and discloses its bound;
  8. an unobserved line is `partial`, carries no token and says so;
  9. language capabilities are declared for token and line scales.
- Total: 50 fixtures, 450 checks. The [v1.3.0 test](https://github.com/styayur/glyphibe/blob/v1.3.0/crates/glyphibe-learning/tests/semantic_eval.rs)
  enforces a minimum of 250 checks. It can still pass after some fixtures
  are removed. Compare both printed totals when checking coverage.

## Command

```sh
cargo test -p glyphibe-learning --test semantic_eval -- --nocapture
```

Observed on 2026-12-11 with the local Windows GNU target:

```text
authored semantic eval: 50 fixtures, 450 checks
test authored_semantic_eval_corpus ... ok
test result: ok. 1 passed; 0 failed
```

## What this measures and what it does not

It measures documented anchor identity, symbol-resolution honesty, scale
enclosure, explanation disclosure, bounded projection and partial-page behavior
for authored fixtures. It does **not** establish real-world accuracy, compare
against an independent oracle, or replace third-party benchmark evidence. The
fixtures intentionally avoid dynamic dispatch, macros and reflection; those cases
are covered by explicit unresolved/limitation tests instead of fabricated ground
truth.
