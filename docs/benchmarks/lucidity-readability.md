# Lucidity reading tasks

These checks ask whether the reader exposes enough evidence to answer a specific question. The expected answers below come from the source and language rules. A matching screenshot, an element containing some text or a completed worker call is insufficient on its own.

[Original Python fixture](../../tests/fixtures/python/main.py) · [Rust content checks](../../crates/glyphibe-learning/tests/presentation.rs) · [Packaged browser tasks](../../apps/extension/tests/e2e/lucidity.spec.ts) · [Live navigation](../../apps/extension/tests/e2e/lens.spec.ts) · [Native captures](../development/lucidity-chrome.md)

| Task | Action | What a reviewer should find |
| --- | --- | --- |
| 1. Keyword | Select Python `return` | It hands a result back to the caller. An original example is separate from this statement. |
| 2. Operator | Select `+=` in Python or TypeScript | The existing target participates in the update. Python may use special methods. JavaScript can concatenate strings. |
| 3. Calculation | Read `velocity += acceleration * dt;` in JS and TS | Multiply the two right-hand operands and use the product to update `velocity`. No claim about physics, units or actual values. |
| 4. Multi-line calculation | Select the middle of a parenthesized Python multiplication, then continue to the return | The multiplication retains its assignment context. The following call and return have separate source spans. |
| 5. Definition | Select `total` in `return total` in the score fixture | The definition button reaches the assignment on L2 in one action. A same-spelled identifier outside scope is insufficient. |
| 6. Inputs and results | Open Block for `calculate` | Input `value`. The source contains returns of `double(value)` and `0`. |
| 7. Branch | Read Python L5–7 | The first return is guarded by `value > 0`. No prediction of the actual branch. |
| 8. Loop | Read Python L31–35 | `item` comes from `values`. The loop assigns to `result`. No execution count. |
| 9. Callers | Ask who calls `calculate` | The source calls `calculate` at L23 in `pipeline`, declared at L22. Trace points to L22 and marks this edge as inferred. |
| 10. Impact | Inspect the same function's possible impact | Direction and bounds are explicit. A reachable caller deserves review. No guaranteed breakage. |
| 11. Configuration | Open [Calligra L3](https://github.com/styayur/calligra/blob/583590dd6e3c2ca010de9d54a616dae46b917a55/.codeforge.toml#L3) | String array in `commands.syntax`. The nearby Python program suggests a script and arguments. The reader and path remain unverified. File shows three tables and twelve fields. |
| 12. File structure | Open File on a TSX module and Rust source | Exported items and imports can be distinguished. A Rust borrow must preserve its source operator. |
| 13. Expand a token | Token → Block → Token on `calculate` | The original word and location survive the round trip. |
| 14. Follow an import | From the TypeScript `run` block, select `helper` on the import line, then open its source | Only a requested relative source is retrieved. Unconfirmed paths have no successful navigation claim. |
| 15. Orient | File → Architecture on the orders fixture | An outward reference to `math` appears without starting an index. Repository scope needs a separate request. |
| 16. Term | Open a term for `return` | A short relevant definition leads to optional learning. |
| 17. Evidence | Open the evidence on the cart assignment | One disclosure reveals the exact source. **Source** highlights the observed line. |
| 18. Limit | Read physical line 2 when line 3 is missing or request the repository offline | The original numbering and a visible warning survive. A network error offers retry. |
| 19. No selection | Enter 2–2 on the triple fixture | A single return is explained. Repeating it hits the cache. Editing source invalidates it. |
| 20. Continue reading | Select several words and change GitHub line anchors quickly | The latest location wins. A saved depth carries forward. Old evidence cannot replace a newer result. |

## Results by evidence type

**VERIFIED_LOCALLY** describes checks on specific source examples. It does not imply that every file, language feature or learner would give the same result.

| Tasks | Observed result | Evidence |
| --- | --- | --- |
| 1, 5, 13, 16, 17 | The actual return expression and the example were distinct. The definition took one press, the evidence one disclosure. Returning from Block preserved the selected word. A term opened its short definition. | [Installed Chrome](../development/lucidity-chrome.md), [scale round trip](../../apps/extension/tests/e2e/lens.spec.ts) and [score and cart tasks](../../apps/extension/tests/e2e/lucidity.spec.ts) |
| 2–4, 12 | The update names both operands and the target. The explanation distinguishes possible concatenation from Python in-place behavior. Multiline statements keep their context, Rust retains the borrow, and the TSX outline exposes three imports and eight exports. The Rust file has two module references and seven declarations or exports. | [Independent content assertions](../../crates/glyphibe-learning/tests/presentation.rs) and [sample outputs](../architecture/semantic-presentation.md) |
| 6–10 | The block gives both returns, the branch predicate and the input. The Python aggregate block lists `values`, `result = h.add(result, double(item))` and the possible return of `result`. Trace separates incoming and outgoing links. Impact warns that reachable code need not break. | [Block](../images/lucidity/block.png), [caller](../images/lucidity/trace.png), [impact](../images/lucidity/impact.png) and [orders loop](../../apps/extension/tests/e2e/lucidity.spec.ts) |
| 11, 18 | The three groups each had four fields. The selected string array and the unknown consumer behavior were visible. The offline warning was initially offscreen and passed after a scroll fix. | [Calligra table view](../images/lucidity/toml-file.png), [connection failure](../images/lucidity/offline.png) and [partial page](../../apps/extension/tests/e2e/lucidity.spec.ts) |
| 14, 15 | Reading a block then selecting its relative import made zero cross-file reads. Opening that source fetched one helper and opened it at the pinned revision. The local map listed a module reference with no graph session. | [Controlled two-file fixture](../../apps/extension/tests/e2e/focus.spec.ts) and [orders map](../../apps/extension/tests/e2e/lucidity.spec.ts) |
| 19, 20 | Manual entry produced the requested range. Repeated requests reused the range. A source edit invalidated it. Rapid selections settled on the last word. | [Range and edit checks](../../apps/extension/tests/e2e/focus.spec.ts), [manual range](../images/lucidity/manual.png) and [native sequence](../development/lucidity-chrome.md) |

For the same Chinese L4 Token at 360 × 855, the default answer moved from 988.50 px to 166.23 px. Its length fell from 56 to 24 UTF-16 units. Both versions needed zero extra clicks after selection. Focus needed scrolling to read the answer. Lucidity did not. Fully visible controls went from 22 to 18 and rendered controls from 29 to 18. The repeated warning, provenance and citation groups went from three groups of three to none on the default page. The five internal field names checked in the narrow-panel test had no visible matches. No horizontal page overflow was observed in that test. The default depth changed from D2 to D1. [The timing study](lucidity-performance.md) separately fixes both at D1.

## Study boundary

No human learners participated. Comprehension scores, time to a correct answer, perceived difficulty, retention and user feedback are **NOT_EXECUTED**. The interaction counts concern controls and actions in the product. Browser latency measures paint opportunities, not how fast someone understands the code. See [the proposed comparison](../research/vibecoder-comprehension.md) for a participant protocol.
