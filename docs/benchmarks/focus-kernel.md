# Native learning kernel performance — v1.3.3 Focus

Measured on 2026-12-12 on the same Windows 10.0.26300 x64 machine, AMD Ryzen 7 H 255 (8 cores / 16 logical processors), 22.77 GiB usable physical memory, GNU Rust 1.100.1. Both revisions used the repository release profile with thin LTO and one codegen unit. This report describes the native kernel after source registration. Network retrieval, WASM serialization and rendering have their own measurements.

## Cold first result, paired by version

Each row requests lines 2–21 of the same generated Python file. The fixture repeats four-line functions with one parameter, assignment and return. A fresh process constructs a validated learning session with an empty graph and resolver, then starts the timer immediately before the first `analyze_scope` call. Both the syntax cache and range cache are empty. Thirty pairs per size alternate which version runs first. Each process exits before the next starts. The harness validates the requested coverage and nonempty tokens. The actual public v1.3.2 panel also required a graph; the paired comparison isolates the common kernel entry point.

| File lines | v1.3.2 p50 / p95 / max (ms) | v1.3.3 p50 / p95 / max (ms) | v1.3.2 peak working set p95 (MiB) | v1.3.3 peak working set p95 (MiB) |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 4.08 / 6.22 / 9.22 | 1.84 / 2.63 / 3.47 | 6.38 | 6.08 |
| 1,000 | 44.10 / 67.57 / 76.95 | 4.80 / 7.13 / 7.73 | 13.47 | 6.55 |
| 5,000 | 227.41 / 325.06 / 330.85 | 19.29 / 31.39 / 36.31 | 44.02 | 9.27 |
| 20,000 | 945.77 / 1,297.97 / 1,644.10 | 81.27 / 128.80 / 134.03 | 150.84 | 19.16 |

The 50 / 100 / 200 ms cold-first-query targets at 1,000 / 5,000 / 20,000 lines were met in this run. The p95 and maximum are based on independent fresh processes. P50 uses the 16th sorted sample; p95 uses the 29th. Peak working set is Windows' process high-water counter for resident pages across the entire observation. It includes the executable, runtime and source. It does not measure WASM linear memory or allocation ownership. The largest observed working sets at 20,000 lines were 155.70 MiB (v1.3.2) and 19.16 MiB (v1.3.3). [All 240 observed timings and memory counters](focus-kernel-samples.json)

## Reproduction

Use the source at v1.3.2 (`a1b29906eb982469aece24e00ffbfce087b1758b`) and [v1.3.3](https://github.com/styayur/glyphibe/tree/1ddbf69e2f73876f7ef725ca269ffca5b43b0025). Copy `crates/glyphibe-learning/tests/focus_comparison.rs` unchanged into the v1.3.2 test directory. Build the same test against both crates. Check the test source against `harness_sha256` in the [samples](focus-kernel-samples.json) before comparing runs.

```sh
cargo test --locked --release -p glyphibe-learning --test focus_comparison --no-run
python crates/glyphibe-learning/tests/compare_focus.py BASELINE_TEST_EXE FOCUS_TEST_EXE samples.json
cargo test --locked --release -p glyphibe-learning --test focus_performance -- --ignored --nocapture
cargo test --locked --release -p glyphibe-learning --test performance -- --ignored --nocapture
```

The driver takes the test executable paths reported by Cargo. The sample file records the common harness SHA-256. The Windows working-set column is available through the native process counter. On other systems the driver records timings and leaves that counter empty.

## Focus phase measurements

Each cell gives **p50 / p95 / maximum in milliseconds** over 30 samples. Fresh threads provide cold thread-local syntax caches. One thread measures syntax preparation (Tree-sitter parse, hashing, coordinates and module import metadata), then extracts semantic objects from that prepared syntax. Another fresh thread measures the first scope query and the warm operations that follow. Independent percentiles across those threads do not add up to a single request. Hot anchors repeat the same target immediately after a successful request of that scale. Scale switching includes the cost of changing the active semantic view.

| Operation | 100 lines | 1,000 lines | 5,000 lines | 20,000 lines |
| --- | ---: | ---: | ---: | ---: |
| Cold syntax preparation | 0.254 / 0.382 / 0.459 | 2.137 / 3.579 / 3.601 | 20.784 / 84.760 / 99.558 | 90.242 / 226.557 / 239.224 |
| First semantic extraction on prepared syntax | 0.664 / 1.017 / 1.035 | 0.651 / 0.914 / 1.089 | 1.082 / 2.450 / 4.963 | 1.034 / 2.449 / 3.822 |
| Cold first 20-line result | 1.088 / 1.507 / 1.517 | 2.875 / 5.152 / 17.612 | 20.653 / 66.124 / 76.155 | 88.242 / 228.952 / 435.942 |
| Repeated 20-line range, cache hit | 0.045 / 0.065 / 0.070 | 0.043 / 0.069 / 0.083 | 0.060 / 0.147 / 0.208 | 0.053 / 0.113 / 0.136 |
| Hot Token | 0.003 / 0.005 / 0.029 | 0.003 / 0.005 / 0.005 | 0.005 / 0.006 / 0.009 | 0.005 / 0.006 / 0.006 |
| Hot Line | 0.002 / 0.005 / 0.009 | 0.002 / 0.004 / 0.005 | 0.004 / 0.005 / 0.008 | 0.004 / 0.005 / 0.016 |
| Hot Block | 0.003 / 0.004 / 0.004 | 0.002 / 0.004 / 0.013 | 0.004 / 0.006 / 0.006 | 0.004 / 0.006 / 0.013 |
| Token → Line → Block | 0.191 / 0.272 / 0.308 | 0.194 / 0.353 / 0.405 | 0.315 / 0.512 / 1.863 | 0.332 / 0.464 / 0.756 |
| Block D3 explanation including local CFG | 0.629 / 0.899 / 0.910 | 0.578 / 0.985 / 1.017 | 1.027 / 2.173 / 3.156 | 1.034 / 5.925 / 7.587 |
| First explicit File on a warm tree | 3.089 / 4.525 / 4.536 | 34.778 / 52.664 / 54.779 | 372.005 / 816.894 / 850.554 | 1479.658 / 3795.725 / 3984.993 |

The 20,000-line cold first range **missed the 200 ms target in this independent run** (p95 228.952 ms). Syntax preparation reached 226.557 ms p95, and semantic extraction reached 2.449 ms p95. The isolated paired-process run above returned 128.80 ms p95 on the same input. These results establish host variability and the cost of parsing complete source. Scope pruning improves the semantic stage; more work on cold tree preparation would be needed for a reliable 200 ms ceiling. Hot Token and Line met 5 ms p95, Block met 10 ms and the three-scale switch met 50 ms at all four sizes.

On Calligra's pinned 17-line TOML fixture, 30 fresh source-only engines returned the first explicit File structure in 0.320 / 0.619 / 0.675 ms and its first explanation in 0.477 / 0.874 / 0.892 ms (p50 / p95 / maximum). The fixture contains three explicit command tables and twelve keys. The parser also represents their implicit parent. [Pinned TOML source](https://github.com/styayur/calligra/blob/583590dd6e3c2ca010de9d54a616dae46b917a55/.codeforge.toml)

## Original v1.3.2 performance record

The published v1.3.2 run reported 686.31 ms for the first 20-line call at 20,000 lines. A same-host rerun of that release harness recorded 1,290.40 ms. Both numbers are **single observations**. The original harness built the graph before its first learning call, so that call could reuse the graph parser's syntax tree. Its repeated range and scale metrics had 50 samples and the anchor metrics had 30. The first-result table above controls both caches independently. The Windows machine also ran other development jobs during this release work. [Original measurements and conditions](range-performance.md)

## Scope of the result

The complete Tree-sitter parse preserves nested grammar and original offsets. Semantic extraction seeks into the selected bytes and their ancestor paths; the pruning regression compared one with 5,000 unrelated sibling function bodies. Explicit File still requests full-file learning objects and can be materially slower than a small selection. A hot range result incurs cloning of its bounded response. Token, Line and Block timings in the phase measurements use the already prepared local source. Cold network, browser worker startup, and low-memory device behavior require separate evidence. [Range extractor design and grammar experiment](../architecture/range-extractor.md)
