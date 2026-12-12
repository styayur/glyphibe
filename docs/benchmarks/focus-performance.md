# Focus performance

## First learning result

Opening a source snapshot and requesting a selection or line range uses the learning worker. The source graph and repository index start from explicit actions. Measurements below distinguish browser retrieval and paint, native learning latency and repository graph work.

| Workload | Observations | Evidence |
| --- | --- | --- |
| Cold native learning, 20 requested lines in 20,000 | 30 fresh processes per version. v1.3.2 p50/p95/max 945.77/1297.97/1644.10 ms. Focus 81.27/128.80/134.03 ms. p95 process peak working set fell from 150.84 to 19.16 MiB. | [Paired samples and independent stage timings](focus-kernel.md) |
| Independent breakdown, same file size | Focus cold learning p95 228.952 ms missed the 200 ms goal in this run. Syntax preparation p95 226.557 ms, range extraction 2.449 ms. Warm Token/Line/Block p95 0.006/0.005/0.006 ms. | [100 through 20,000 lines and 17-line TOML](focus-kernel.md) |
| Browser, actual GitHub pages | Panel tests time real source recognition, the range request, explanation and paint, and report separately on the network fallback. Large-file repeated queries measure worker count, retained objects and WASM memory. | [Browser runs and sample boundaries](focus-browser.md) |
| Repository index | Across 30/100/300 pinned public inputs, one worker publishes endpoint-closed views. At 300 files the indexed count and denominator distinguish a completed index from a deadline checkpoint. | [Graph measurements, ceiling, paging and cancellation](focus-graph.md) |

The 20,000-line runs show that cold parsing can still exceed the latency goal. They use different sampling designs and load conditions. Keep both results when assessing the release. A cached range measures a later interaction. The graph timings exclude network transfer and browser paint. Worker linear memory, Windows process working set and browser RSS each measure different allocations.

## Questions for Spectrum

1. Profile cold syntax preparation on additional large files from each supported language. Compare syntax-tree reuse across verified edits with a cold full-context parse. Check parent chains, source offsets and invalidation on every comparison.
2. Measure how often checkpoint linking and graph-index rebuilds revisit unchanged files. Evaluate a per-file index with incremental relinking against the existing full index, comparing every endpoint and edge before changing storage.
3. Measure the frequency and cost of expanding real imports across files. Advance from a proven module to its declarations under the existing source, account and revision budgets. Preserve coverage for ambiguous bindings.
