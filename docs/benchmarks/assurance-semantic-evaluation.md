# v1.3.1 semantic evaluation

Two corpora are reported separately. Neither is a third-party, human-labelled
ground-truth benchmark, and neither is presented as one.

- Authored corpus: `crates/glyphibe-learning/tests/semantic_eval.rs`.
- Generated corpus: `crates/glyphibe-learning/tests/generated_semantic_eval.rs`,
  produced by a deterministic template generator written for this cycle. The
  generated case names carry `generated-` and the file header states the
  provenance. Generated cases mirror shapes the authored corpus already
  exercises; identifier and constant variation only.

## Generated corpus

| Metric | Value |
| --- | --- |
| Cases | 275 |
| Languages | Python, Rust, JavaScript, TypeScript, TSX |
| Cases per language | 55 each |
| Checks per case | 5 |
| Total checks | 1,375 |
| Passed | 1,375 |
| Failed | 0 |
| Engine errors | 0 |
| Unknown anchors | 0 |
| Partial anchors | 0 |
| Check pass rate (precision proxy) | 100% |

Observed summary:

```text
generated semantic eval: 1375 checks, 1375 passed, 0 failed, 0 errors,
0 unknown, 0 partial; cases by language:
{"javascript": 55, "python": 55, "rust": 55, "tsx": 55, "typescript": 55}
```

The five checks per case are:

1. The token anchor is `complete` and the declaration symbol resolves with the
   probed name (no same-name guessing).
2. The line anchor is `complete` at the probe's physical line.
3. The block anchor encloses the token byte range.
4. The D1 explanation names the enclosing block and its function/method kind.
5. Capabilities report the declared language plus token and line support.

Computed rates: error rate 0%, unknown rate 0%, partial rate 0%. All languages
have identical case counts and identical check outcomes, so this corpus exposes
no measured language-to-language difference. That is a statement about these
templates, not evidence that the languages behave equally on arbitrary code.

## Authored corpus

| Metric | Value |
| --- | --- |
| Fixtures | 50 |
| Checks | 450 (9 per fixture) |
| Languages | Python 12, Rust 12, JavaScript 12, TypeScript 7, TSX 7 |
| Result | Pass |

Observed summary: `authored semantic eval: 50 fixtures, 450 checks`.

The authored fixtures were written by hand for v1.3.0 and re-run unchanged here.
They are the regression base; the brief correctly notes they are not 450
independent semantic cases.

## Coverage and gaps

| Area | Coverage |
| --- | --- |
| Declarations, parameters, locals, method names, type names, imports, members | Exercised across the five languages by the two corpora and unit tests |
| Function, method, conditional, loop, exception (JS `try`), nested scope | Generated shapes plus authored fixtures |
| Line shapes: single statement, multi-statement line, multi-line signature, comments, blank lines | Partly exercised by authored fixtures and content-script tests |
| UTF-8/UTF-16 conversion | Emoji/UTF-16 selection tests; snapshot conversion unit tests |
| Five-scale continuity (token → line → block → file → architecture and back) | WASM smoke (`block zooms out to file`, bounded projection) and learning tests |
| D1–D4 distinct depth content | Authored eval and learning unit tests; D3/D4 exercised over MCP |
| CFG branch/loop/exit accuracy | `CODE_REVIEWED`, not independently scored. Explanations describe static control flow and capabilities disclose it; no test asserts every branch edge against ground truth |
| Unsupported language and unknown object | CLI and MCP error paths reviewed; capabilities unit tests |
| Human independent review of a sample | `NOT_EXECUTED` — no independent human reviewer was available in this cycle |

## Status

`VERIFIED_LOCALLY` for the two corpora above. `CODE_REVIEWED` for CFG edge
accuracy. `NOT_EXECUTED` for human review of a sample and for third-party
ground-truth accuracy. The generated corpus must not be cited as human-labelled.
