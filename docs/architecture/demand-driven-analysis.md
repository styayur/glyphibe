# Demand-driven analysis

## First result

Reading the page establishes the owner, repository, revision, file, source bytes and observed lines.
The browser calls `learning/session/open` on a dedicated worker. Rust binds those bytes to a
SHA-256 snapshot. Registering the source does not parse syntax. `learning/range` and
`learning/inspect` can then answer for that snapshot while a second worker is idle or indexing.
A new learning session replaces its predecessor only after its registration succeeds.

Analysis scope names the requested region. Scale names the object the reader is viewing.
Depth selects the explanation. The same line range can therefore produce a token explanation
at D1, a line explanation at D2 or a block explanation with control-flow evidence at D3.
A syntax tree contains whole-file grammatical context. The extractor can prune semantic
work independently of parsing. Unobserved lines, unknown targets and unproven boundaries
must remain distinguishable from observed evidence.

Graph and learning session lifetimes are independent. The legacy graph-finish workflow
continues to serve graph-backed learning. Opening a learning-only snapshot explicitly
selects it for subsequent learning queries in that instance. Reset releases both sessions.

## Engineering decisions

| Technique | Decision and reason |
| --- | --- |
| [rust-analyzer](https://rust-analyzer.github.io/book/contributing/architecture.html) | Separate the current syntax input from derived semantic queries. A small learning request can then run without a repository snapshot of graph facts. |
| [Salsa](https://salsa-rs.github.io/salsa/overview.html) | Keep explicit snapshot and policy keys for these queries. A general dependency database would need measured benefits across edits and proof of equivalent cache eviction on WASM. |
| [Tree-sitter](https://tree-sitter.github.io/tree-sitter/using-parsers/3-advanced-parsing.html) | Retain original source coordinates and enclosing syntax. Included ranges are useful for embedded languages, but a selected expression can depend on declarations and grammar outside it. |
| [clangd](https://clangd.llvm.org/design/indexing) | Keep the active-file request independent of the background index. Export bounded graph views and make the indexed coverage visible. |
| [Oxc](https://github.com/oxc-project/oxc) | A separate JS/TS frontend would need equivalent source evidence and binding results across native and WASM. It would leave the Python and Rust workloads unchanged. Defer substitution and a second semantic IR. |
| [Rayon](https://github.com/rayon-rs/rayon) | File-level parallelism is a candidate for native background indexing. Worker lifetime and byte budgets already matter in the browser. Defer adding a thread pool until per-stage profiling justifies its memory cost. |
| [Criterion](https://github.com/criterion-rs/criterion.rs) | Retain the paired release-profile harness and corpus from v1.3.2. Percentiles over individual requests answer the latency question directly. |
| [samply](https://github.com/mstange/samply) | Use stage timings to locate expensive requests. Native sampled stacks can resolve residual CPU bottlenecks. Native sampling alone cannot measure browser retrieval or first paint. |

For Spectrum, preserve the snapshot identity across all five scales, carry coverage through every
projection and resolve external symbols by module and declaration identity. Measure the frequency
of repeated cross-file queries before introducing interning or dependency-tracked invalidation.
