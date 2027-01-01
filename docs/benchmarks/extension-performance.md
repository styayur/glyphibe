# Extension browser performance (v1.2.0)

Measured on 2026-12-06 with the packaged extension (`apps/extension/dist`,
version 1.2.0) in Playwright's bundled Chromium 159 on Windows 10.0.26300 x64.
Artifact: `apps/extension/test-results/performance-records-panel-analysis-and-retarget-timings/performance.json`,
produced by `tests/e2e/performance.spec.ts` and retained from the actual run.
The sampling test is opt-in locally (`GLYPHIBE_PERF_E2E=1`) because it needs a
stable live GitHub page; CI runs the functional E2E suite instead.

## Method

- Page: `https://github.com/styayur/glyphibe/blob/main/tests/fixtures/python/main.py`
  with lines 4–7 selected.
- For each of five runs: open the packaged side-panel document, wait for the
  shell, wait for the `calculate` explanation, then switch Structure → factorial
  → Explain.
- `shell_ms`: wall time from `goto` to the visible top bar.
- `file_analysis_ms`: the panel's own timer, from the analysis start (context
  request, page-source read, kernel worker start, WASM instantiate, parse,
  enrich, explain mapping and indexing) to the ready state.
- `structure_to_explanation_ms`: wall time for tab click, search fill, row click,
  Explain click and the factorial heading.
- With five samples the nearest-rank p95 equals the maximum. More samples
  would be needed to estimate tail latency reliably.

## Results

First run:

| Measure | p50 | p95 | Samples |
| --- | --- | --- | --- |
| Panel shell visible | 90 ms | 177 ms | 177, 121, 90, 73, 88 |
| File analysis ready (cold worker each run) | 119 ms | 120 ms | 120, 120, 119, 89, 116 |
| Structure → explanation retarget | 122 ms | 389 ms | 389, 104, 138, 122, 115 |

Re-run later on the same day, after rebuilding the kernel and extension with the
range-selection fix, five fresh samples:

| Measure | p50 | p95 | Samples |
| --- | --- | --- | --- |
| Panel shell visible | 72 ms | 169 ms | 169, 74, 64, 72, 61 |
| File analysis ready (cold worker each run) | 73 ms | 90 ms | 90, 68, 73, 87, 69 |
| Structure → explanation retarget | 117 ms | 149 ms | 149, 134, 103, 95, 117 |

The [v1.2.0 fixture](https://github.com/styayur/glyphibe/blob/v1.2.0/tests/fixtures/python/main.py)
has 35 source lines and a final newline. Across all ten observations the
shell opened in at most 177 ms (target <1 s), file analysis with a fresh
worker took at most 120 ms and retargeting took at most 389 ms (target
<500 ms). The analysis times are below 300 ms, but the test did not
measure reuse of a warm worker.

These numbers do not generalize to large repositories. A
repository-wide run fetches over the network and parses up to 2,000 files; its
duration depends on GitHub, file count and machine load.

## Not measured

- Idle CPU and memory after the panel settles.
- Opening the native Chrome side panel (automation uses the panel document as a tab).
- Large private repositories and rate-limited repository runs.
- Firefox, Edge or Safari.
- Sustained interaction frame rate for the Sigma views.

Measurements are environment-bound and are not performance guarantees.
