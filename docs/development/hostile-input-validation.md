# v1.3.1 hostile input validation

These defensive checks cover specific filenames, source text, pages, URLs
and messages. The tests treat source as data. Live-page stress and automated
fuzzing were outside this exercise.

Environment: Windows x64, Rust 1.98.1 (`x86_64-pc-windows-gnu`), Node 24,
Vitest with jsdom, Playwright Chromium 159. All results below are executed
assertions unless the row says otherwise.

## Learning kernel and parser

`crates/glyphibe-learning/tests/hostile_input.rs` (6 tests, all pass):

| Probe | Input | Assertion |
| --- | --- | --- |
| Deep nesting | 300 nested Python `if` blocks | Line anchor, enclosing block and D4 explanation remain bounded and non-empty |
| Huge single line | 20,000 `+ i` terms on one line | Token anchor completes or reports unknown; projection returns at most 10 anchors with a `bounded` note |
| Bidi and zero width | `U+202E`, `U+202C`, `U+200B` in a function name | Inspect returns an explicit status; no panic |
| Forged IDs | Unknown `token_id` and `block_id` | Explicit `unknown token` / `unknown block` errors |
| Far and reversed coordinates | Line 1,000,000; end before start | `partial`/`unknown` status with no token claim; reversed range does not panic |
| Oversized columns | `usize::MAX` and 1,000,000,000 | Span is clamped inside the physical line; no snapshot escape |

The parser also stops descending past an AST depth of 1024 and records an
`ast_depth` diagnostic (`nesting_budget_is_disclosed_not_silent`, 1,200 nested
parentheses). Deeply nested expressions previously made per-node source
positions quadratic: 4,000 terms took 1.06 s in a release probe and now take
about 74 ms.

## Content script DOM adapter

`apps/extension/tests/content-selection.test.ts` (8 tests, all pass):

| Probe | Input | Assertion |
| --- | --- | --- |
| HTML/SVG-like text | `<img src=x onerror=alert(1)>` and bidi controls inside a code line | Remains text; no `<img>` element is created; source text is preserved |
| Malformed URL escapes | `%E0%A4%A` in the path | `safeDecode` returns the raw text instead of throwing |
| Hostile line numbers | Rendered rows numbered 999999 and 1000000 | Reader returns `partial` with empty text rather than renumbering |
| Oversized selection | 30,000-character line selected end to end | Reported text capped at 20,000 characters; columns 0 and 30,000 preserved |
| Emoji and UTF-16 | Multi-byte selection | Columns are UTF-16 code units matching Chromium selection |
| Multi-line selection | Selection crosses source rows | Keeps both line and column pairs |
| Outside code | Selection outside the code container | Returns `null` |
| Partial render | Missing rows | `partial` flag retained |

The content script reads rows once per selection, coalesces `selectionchange`
reports at 120 ms, and catches detached ranges and mid-mutation snapshot
construction, allowing the adapter to discard an invalid selection. A live
mutation flood was not tested.

## Service worker boundaries

- `context/report` is accepted only when the sender is this extension's content
  script on `https://github.com/` (`isGitHubContentScript`). Hosts such as
  `https://github.com.evil.example/` are rejected (`security.test.ts`).
- Every other message and the `panel` port require an extension page
  (`chrome-extension://<id>/`) from this extension id.
- URL path segments are decoded with a non-throwing helper; repository and file
  paths are URL-encoded before API use.
- Files above 2 MiB of text are rejected with a `budget` error. Repositories are
  analysed within a file budget and the truncation is reported, not hidden.
- Malformed anchors, unknown IDs and mismatched snapshots are rejected by the
  learning engine before coordinates are applied.

## Not executed

| Category | Status | Reason |
| --- | --- | --- |
| Live GitHub page with a hostile README or malicious comments | `NOT_EXECUTED` | No such fixture hosted; adapter tests cover hostile text without a live page |
| Binary or non-UTF-8 file from the API | `NOT_EXECUTED` | No fixture; the 2 MiB text budget and language allow-list reject unsupported input |
| HTTP redirect to an unexpected host | `CODE_REVIEWED` | `fetch` follows redirects inside the extension context; no live redirect exercise |
| MutationObserver flood against a live page | `NOT_EXECUTED` | Unit-level coalescing and catch paths only |
| Automated DOM fuzzing with generated pages | `NOT_EXECUTED` | The probes above are targeted, not a fuzzing campaign |

## Status

`VERIFIED_LOCALLY` for the kernel, parser, DOM adapter and boundary unit tests.
`NOT_EXECUTED` for the live-page hostile categories listed above. None of the
`NOT_EXECUTED` rows is counted as a pass.
