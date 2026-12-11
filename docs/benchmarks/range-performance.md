# Range performance record — v1.3.2

Measured on 2026-12-11, Windows x64 (10.0.26300), Rust 1.100.1,
`x86_64-pc-windows-gnu`, release profile (`lto = "thin"`, `codegen-units = 1`),
Node.js 26.14.0. These are local measurements, not hosted-CI evidence.

Harness:

```sh
cargo test -p glyphibe-learning --release --test performance -- --ignored --nocapture
```

The harness generates a uniform Python corpus of 100 / 1,000 / 5,000 / 20,000
lines. It records the first range analysis after engine construction (cold range
parse + extraction), then 50 timed samples per metric after five warm-up calls.
The tree of the single benchmark file stays cached; each timed sample requests a
distinct start line so the range cache cannot satisfy it. `full_file_hot` repeats
an explicit full-file request 50 times. `scale_switch` measures an enclosing-block
analysis issued immediately after line-range work. TOML timings use the 17-line
Calligra shape (three command tables) and 30 samples.

Timing scope: in-process Rust learning kernel only. Worker startup, WASM serialization,
network retrieval, Chromium rendering and the desktop UI are **not** included.
Source retrieval, hashing and UI stages were exercised separately by the
extension tests and E2E run; they are not folded into these numbers.

## Token / line / block anchors (hot, first file parse excluded)

| Lines | Token p95 | Line p95 | Block p95 |
|---|---|---|---|
| 100 | 0.00 ms | 0.00 ms | 0.00 ms |
| 1,000 | 0.01 ms | 0.00 ms | 0.01 ms |
| 5,000 | 0.02 ms | 0.01 ms | 0.04 ms |
| 20,000 | 0.37 ms | 0.03 ms | 0.32 ms |

Targets: token/line p95 ≤ 5 ms; block p95 ≤ 10 ms. **Met** at every size.

## Range-first analysis (hot, distinct ranges)

| Lines | 20-line p50 / p95 / max | 100-line p50 / p95 / max | Scale switch p95 | Full file hot p95 |
|---|---|---|---|---|
| 100 | 0.04 / 0.05 / 0.05 ms | 0.17 / 0.18 / 0.44 ms | 0.01 ms | 0.16 ms |
| 1,000 | 0.10 / 0.13 / 0.15 ms | 0.45 / 0.54 / 0.56 ms | 0.11 ms | 3.13 ms |
| 5,000 | 0.24 / 0.29 / 0.33 ms | 0.70 / 0.86 / 2.18 ms | 0.30 ms | 28.81 ms |
| 20,000 | 1.15 / 1.51 / 1.88 ms | 1.89 / 2.42 / 2.89 ms | 1.66 ms | 135.02 ms |

Targets: 1,000-line 20-line range ≤ 100 ms; 5,000 ≤ 150 ms; 20,000 ≤ 200 ms;
scale switch ≤ 50 ms. **Met** (p95). An earlier run exposed a defect where a
range edge on a blank line selected the whole-file module block; that inflated
p95 to 155 ms at 20,000 lines. The focused scopes now ignore module/root blocks,
so an unproven enclosing block falls back to the requested range with a note.

## Cold full-file analysis

| Lines | Graph analysis | Learning cold (tree parse + extraction) | First 20-line range |
|---|---|---|---|
| 100 | 3.13 ms | 1.95 ms | 2.04 ms |
| 1,000 | 23.82 ms | 17.45 ms | 17.79 ms |
| 5,000 | 152.26 ms | 102.02 ms | 100.83 ms |
| 20,000 | 612.01 ms | **626.46 ms** | **686.31 ms** |

Target: 20,000-line full cold ≤ 500 ms. **Not met on this machine**: learning
cold is 626.46 ms and graph analysis 612.01 ms. Tree-sitter parsing and full
extraction are unchanged in v1.3.2; the elimination of duplicate parsing applies
once the shared tree cache is warm within the process (cold graph + learning no
longer parse twice across requests, but the first request still pays one parse
plus extraction). This is disclosed as a known performance defect, not reported
as a pass. It does not change range correctness, and all hot range targets are
met.

## Configuration documents (TOML)

| Metric | Value |
|---|---|
| Cold range analysis (17 lines) | 0.53 ms |
| First explanation | 0.55 ms |
| Hot range p50 / p95 / max | 0.04 / 0.06 / 0.07 ms |

Targets: 17-line structure p95 ≤ 50 ms and first explanation ≤ 100 ms. **Met**.

## Reproduction notes

- Numbers are environment-bound; a quiet machine produced lower values than a
  busy one (e.g. 20,000-line learning cold ranged 478–745 ms across runs).
- The harness asserts nothing about wall-clock values; `docs/development/v1.3.2-acceptance.md`
  records what was and was not executed.
- Memory was not instrumented in this release. The range cache bounds itself to
  64 focused entries of at most 4,000 objects and never stores repository
  projections or oversized full-file results; no peak-RSS claim is made.
