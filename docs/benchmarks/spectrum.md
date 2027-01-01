# Spectrum performance observations · 2026-12-16

Windows x64, release WASM, Chromium 159.0.8154.6. Panel document tests and
native Chrome measurements are separate. The [Lucidity closeout](../development/v1.3.4-lucidity-closeout.md)
records a slowest first display of 1071.9 ms, median pre-collection heap of
10.42 MB and retained p95 of 4.19 MB. These are historical observations.

## Interleaved comparison

The [paired test](../../apps/extension/tests/e2e/paired.spec.ts) used the
unpacked Lucidity distribution and this branch's development ZIP with the
same manifest version. In the raw metadata the first entry is Spectrum
(WASM 111cfd51…), the second is Lucidity (3d57efa9…). Results use separate
keys. Each 30-pair run alternates order. Python and the pinned Calligra TOML
were replayed locally. The first run overlapped other engineering checks.
The repeat ran after the workspace tests. Both runs are retained. Times in
ms, nearest-rank p95. Memory in decimal MB.

| Measure | [First run](spectrum-loaded.json) Lucidity | Spectrum | [Repeat](spectrum-repeat.json) Lucidity | Spectrum |
| --- | ---: | ---: | ---: | ---: |
| First display median | 251.15 | 242.05 | 153.9 | 152.0 |
| First display p95 | 545.9 | 537.0 | 227.7 | 173.1 |
| First display maximum | 1884.4 | 541.9 | 719.3 | 349.3 |
| Token to line p95 | 57.5 | 36.8 | 31.3 | 30.3 |
| Line to block p95 | 44.6 | 51.6 | 30.5 | 31.1 |
| TOML display p95 | 363.8 | 742.1 | 166.6 | 183.0 |
| Explicit graph action p95 | 481.1 | 486.8 | 247.3 | 249.2 |
| Before GC median | 10.394 | 10.460 | 10.434 | 10.458 |
| After GC p95 | 4.251 | 4.259 | 4.186 | 4.259 |

All 60 Spectrum leads fit without horizontal overflow. No repository session
started before explicit expansion. Both versions sampled 6,356,992 bytes of
linear memory. The line-to-block and TOML tails worsened in both runs.
For the 946.2 ms Spectrum TOML maximum, 837.7 ms elapsed before the session
request. Its worker startup took 50 ms and range processing 15.1 ms. The
largest delay was before parsing. This does not identify which part of
scheduling, browser initialization or source delivery caused it.

[30 fresh panels on one live Python selection](spectrum-performance.json)
gave 253.4 / 354.9 / 483.9 ms median, p95 and maximum to first painted
explanation. Session open p95 was 83.7 ms, cold range worker 43.1 ms and
warm range 3.1 ms. Page navigation separately took 5147 ms. This small
fixture cannot close the inherited large-file cold-start issue.

## Native kernel

The four opt-in [GNU Windows release measurements](spectrum-kernel.txt)
ran serially via `cargo test --release -p glyphibe-learning --test focus_comparison --test focus_performance --test performance -- --ignored --nocapture --test-threads=1`.
The log retains the test output with local build paths removed. In the
30-sample focus test, p95 cold reads of a 20-line range took 1.405,
3.509, 25.859 and 112.893 ms for generated files of 100, 1,000, 5,000
and 20,000 lines. At 20,000 lines the separately measured syntax parse
cost 104.852 ms at p95, extraction cost 1.681 ms and a cache hit cost
0.107 ms. Full-file work after parsing took 1,404.812 ms at p95.
These measurements support deferring full-file work. The browser also
pays for page access, worker startup, serialization and painting. Native
timings cannot establish browser latency.

## Allocation investigation

The [stage probe](../../apps/extension/scripts/spectrum-heap.mjs) measures
renderer JS heap separately from the worker. [Six openings per build](spectrum-heap.json)
used the same public Python fixture. Median MB at first line, block, file,
architecture and forced collection respectively were 7.12, 7.57, 7.91,
8.24 and 3.64 for Lucidity and 7.15, 7.59, 7.94, 8.27 and 3.65 for Spectrum.
Around 4.62 MB was reclaimable at the final step. The allocation is already
present during ordinary rendering before any repository request. Context
JSON serialization waits for preview or copy. No evidence here attributes
the original increase over Focus to a particular function. Retained heap
is slightly higher in the repeat. Neither carried performance item is closed.

The [20,000-line soak](spectrum-residency.json) retained one worker and up
to 64 ranges over 129 requests. Sampled WASM memory grew from 19,660,800
to 19,922,944 bytes. Aggregate working set of nine processes grew from
869,027,840 to 988,356,608 bytes. One worker remained after graph cancellation.
Process totals include the browser, page and other processes. A bounded
cache does not prove a bound on process memory.

## Explicit repository queries

[Raw timings and answers](spectrum-projects.json) come from
[the cross-transport check](../../scripts/spectrum-check.mjs). One graph
construction per sample includes session setup, ingestion and finish. The
30 repeated first queries per slice include WASM ABI and JSON overhead.
Different projects reuse the same loaded module. These small slices cannot
predict the cost of the 300-file policy limit.

| Slice | Files | Graph ms | Query p95 ms |
| --- | ---: | ---: | ---: |
| Generic alias | 4 | 118.31 | 0.40 |
| Skimmer-Scraper | 2 | 77.85 | 2.93 |
| Calligra | 3 | 133.51 | 2.49 |
| CodeForge engines | 3 | 528.31 | 4.62 |
| CodeForge without manifests | 2 | 821.45 | 3.03 |

The [file-count experiment](../../scripts/spectrum-budget.mjs) adds tiny
Python callers of a single leaf to a fresh session, in batches of 32.
[Raw results](spectrum-budget.json) include 30 identical queries per case.
In Node with the release WASM, 10, 300 and 301 queued files took 30.59,
108.03 and 94.24 ms to build. Query p95 was 0.90, 1.71 and 1.54 ms.
At 300 files the report was 46,937 bytes with 64 upstream links and
eight paths. Both limits were disclosed. At 301 files coverage recorded
one omission. Six invalid requests per case left the next valid response
unchanged. The module was reused across cases. These inputs exercise
the file-count limit without approaching the byte or graph limits.

## Wider public source directories

[`node scripts/spectrum-roots.mjs`](../../scripts/spectrum-roots.mjs) reads
regular code blobs at the script’s pinned revisions. It expects local Git
directories named `codeforge-engine`, `calligra` and `Skimmer-Scraper`
under the parent of the working directory. From the Glyphibe repository
root, pass a different parent as the first argument if needed. Set
`GLYPHIBE_WASM` to the release kernel path if it differs from
`target/wasm32-unknown-unknown/release/glyphibe_browser.wasm`. Each directory gets a fresh release WASM instance
in Node, with 32-file batches, one finish and 30 identical line queries.
Timings exclude Git reads, module instantiation, network, incremental
checkpoints and UI. The [first run](spectrum-roots.json) and [repeat with
an extra focused operation check](spectrum-selected.json) are retained.
All times below are milliseconds.

| Directory | Files | Source bytes | Graph first / repeat | Query p95 first / repeat |
| --- | ---: | ---: | ---: | ---: |
| CodeForge crates/codeforge-engines/src | 5 | 73,968 | 204 / 219 | 2.22 / 1.54 |
| Calligra apps/api/app | 47 | 213,148 | 1,977 / 1,866 | 7.02 / 7.47 |
| Skimmer-Scraper src | 180 | 1,129,247 | 18,601 / 18,919 | 29.56 / 30.22 |

All selected code files were admitted. All three runs per comparison
reported unresolved calls and imports and hit the path example limit.
Skimmer additionally reported five syntax diagnostics. Coverage of files
does not imply completeness of relations. These timings reinforce keeping
repository expansion explicit. They cannot predict an end-to-end network
deadline.

## Repeat the browser comparison

Set GLYPHIBE_LUCIDITY and GLYPHIBE_SPECTRUM to the two unpacked
directories and GLYPHIBE_CALLIGRA to a local copy of the [pinned TOML file](https://github.com/styayur/calligra/blob/583590dd6e3c2ca010de9d54a616dae46b917a55/.codeforge.toml). Run
`npm run test:e2e --prefix apps/extension -- paired.spec.ts`. The separate
heap probe takes the same two directories as positional arguments, Lucidity
first. GLYPHIBE_MEMORY_E2E and GLYPHIBE_PERF_E2E enable the other measurements
when set to 1. See the [gate matrix](../development/spectrum-acceptance.md)
for packaging and live-service limits.
