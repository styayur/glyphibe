# v1.3.1 assurance performance

Manual harness: `crates/glyphibe-learning/tests/performance.rs`, ignored by
default because timings are environment-bound.

```sh
cargo +stable-x86_64-pc-windows-gnu test -p glyphibe-learning --release \
  --test performance -- --ignored --nocapture
```

For each generated Python file the [v1.3.1 harness](https://github.com/styayur/glyphibe/blob/v1.3.1/crates/glyphibe-learning/tests/performance.rs#L66-L107)
times graph analysis and `LearningEngine` construction together. The next
timer stops after the first token inspection, before the explanation.
The harness then takes 30 samples each for token, line and block queries
at positions spread through the file.

## Environment

| Item | Value |
| --- | --- |
| Host | Windows 10.0.26300, x64 |
| CPU | AMD Ryzen 7 255, 8 cores / 16 threads |
| Memory | 24 GB |
| Build | `--release`, `x86_64-pc-windows-gnu` |
| Kernel | Native Rust library, not WASM |
| Date | 2026-12-11 |

## Results

Measured on the v1.3.1 working tree (includes the AST depth budget).

| File lines (actual) | Cold analysis | First token inspection |
| --- | ---: | ---: |
| 100 | 2.97 ms | 2.49 ms |
| 1,000 | 31.28 ms | 29.32 ms |
| 5,000 | 173.66 ms | 143.09 ms |
| 20,000 | 756.20 ms | 632.39 ms |

Warm queries over the parsed file: token p95 ≤ 0.45 ms, line p95 ≤ 0.05 ms,
block p95 ≤ 0.53 ms across all four sizes. The largest single sample was
1.12 ms (block at 20,000 lines). These are calls into an already parsed
snapshot; they do not re-parse.

## Target assessment

| Target | Result |
| --- | --- |
| Token/line/block p95 ≤ 150 ms inside a parsed file | Met by a wide margin (worst p95 0.53 ms) |
| Cold analysis of a regular file ≤ 500 ms | Met at 100/1,000/5,000 lines (≤ 174 ms); **not met at 20,000 lines (756 ms)** |
| No repeated WASM initialization on scale switch | `CODE_REVIEWED`: one kernel session per repository snapshot; the browser build calls `gb_call` on the retained module. Browser instrumentation `NOT_EXECUTED` |
| No unbounded task queue on rapid selection | `CODE_REVIEWED` and `VERIFIED_LOCALLY` at unit level: 120 ms coalescing, row scan once per selection |
| No sustained idle CPU | `NOT_EXECUTED` for the browser; no idle profiler run |
| Cancellation releases resources | `CODE_REVIEWED`; live cancel measured only when API quota allows |

Cold analysis took 756 ms for the 20,000-line stress case, 256 ms over the
target. The 5,000-line file took 174 ms on this host.

## Browser sampling

`apps/extension/tests/e2e/performance.spec.ts` with
`GLYPHIBE_PERF_E2E=1`, packaged `dist/` in Playwright Chromium 159 (headed),
live fixture `tests/fixtures/python/main.py`, 5 runs per metric:

| Metric | p50 | p95 | Samples (ms) |
| --- | ---: | ---: | --- |
| Panel shell open (`sidepanel.html` → `.topbar`) | 60 ms | 133 ms | 133, 74, 60, 60, 54 |
| File analysis (reported by the panel) | 76 ms | 86 ms | 81, 65, 73, 86, 76 |
| Structure → explanation retarget | 100 ms | 114 ms | 114, 102, 100, 91, 97 |

The [plan](../development/assurance-plan.md) calls for 30 samples per
operation. Each browser row has five. At that sample size, the nearest-rank
p95 is the largest observation.

## Not measured in this cycle

- Browser cold/hot start, native side-panel open, WASM init time, five-scale
  switching, definition jump, related queries, rapid selection, page switching,
  worker rebuild and service-worker sleep/wake in branded Chrome.
- Peak memory and long-run resource growth.
- Live large-repository analysis (anonymous GitHub API budget was not spent on
  a 20k-file campaign).

These remain `NOT_EXECUTED`; the native harness above is not a substitute for
browser measurements.
