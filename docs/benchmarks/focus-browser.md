# Focus in the packaged browser extension

Measured on Windows x64 10.0.26300 with an AMD Ryzen 7 H 255 (8 cores, 16 threads), 22.8 GiB usable RAM, Node.js 26.14.0 and Playwright Chromium 159.0.8154.6. The measurements exercise the packaged MV3 panel document in a browser tab. For branded Chrome's native side panel see the [v1.3.3 acceptance matrix](../development/v1.3.3-acceptance.md#acceptance-matrix). [Raw samples](focus-browser-samples.json).

## First explanation

Thirty fresh panel documents and workers per version opened on the same [pinned Python fixture](https://github.com/styayur/glyphibe/blob/a1b29906eb982469aece24e00ffbfce087b1758b/tests/fixtures/python/main.py) with lines 4–7 selected in GitHub's rendered source. One GitHub navigation and one browser profile per version allowed IndexedDB cache hits on later samples. The baseline used the official v1.3.2 ZIP (SHA-256 `afdd058301dac58cbed49b1f55e7c53bd05bc0c297cb1aaab782152c367dbbcf`). The locally built Focus release-mode kernel had SHA-256 `15db13ab8d9f6f4dfb96dbdeba39dbb5ef9d4a7eb9f978b82319480d4b1292f7`. The workload and hardware were the same. CPU contention and GitHub response times varied between runs.

Values are p50 / p95 / maximum in milliseconds. The rendering marker samples two animation frames after the first explanation text enters the DOM. It measures a browser rendering opportunity. The physical monitor presentation time remains unmeasured. “Worker” includes the WASM ABI and serialization. Round trips additionally include dispatch and transport. The kernel report separately times native parsing and extraction.

| Measurement | v1.3.2 | v1.3.3 |
| --- | --- | --- |
| Panel navigation to rendered explanation | 770.3 / 6,684.5 / 6,699.1 | 314.7 / 766.5 / 928.4 |
| Source retrieval/cache response to rendered explanation | 547.7 / 5,782.9 / 6,123.3 | 185.5 / 372.2 / 494.6 |
| Learning session opened to rendered explanation | — | 94.9 / 204.0 / 285.7 |
| Get active page context | 22.9 / 168.3 / 281.2 | 23.9 / 49.7 / 56.0 |
| Read and verify source cache | 16.8 / 132.6 / 139.3 | 8.6 / 59.2 / 60.7 |
| Open lightweight WASM session | — | 87.5 / 187.1 / 207.1 |
| First range request and response | 19.9 / 193.6 / 244.1 | 37.5 / 115.3 / 122.1 |
| Anchor inspection | 41.0 / 479.7 / 997.5 | 4.7 / 17.8 / 21.6 |
| Explanation request and response | 20.3 / 169.2 / 403.7 | 19.0 / 50.0 / 100.3 |
| Explanation response to rendering marker | 29.3 / 99.3 / 175.5 | 20.2 / 48.4 / 72.4 |
| First range inside worker | 11.9 / 126.8 / 192.3 | 36.0 / 109.4 / 113.0 |
| Repeated range inside worker | 1.9 / 9.4 / 17.2 | 1.8 / 3.1 / 10.9 |

The ordinary first explanation used 1 worker and peaked at 6,356,992 observed WASM linear-memory bytes in these samples. Browser-side interception recorded method names and timings only. Every v1.3.2 sample issued `session/new`; every v1.3.3 sample reached the explanation without this graph call. The older worker's linear-memory size is unavailable. Its first-range timing may follow work that its eager file graph already performed.

## Network and decoding

A fresh navigation to visible GitHub source took 4,962 ms for v1.3.2 and 5,529 ms for v1.3.3 (one navigation each). This interval includes page network loading and GitHub rendering. The extension's DOM source path receives JavaScript text directly. In the v1.3.3 timing series, the first page-source fetch and later cache reads are recorded separately in the raw data.

An independent network-fallback request read `crates/glyphibe-learning/src/lib.rs` at the same pinned commit through the real service worker. It retrieved 50,660 UTF-8 bytes in 1945.8 ms including metadata, file download and return to the panel. Streaming UTF-8 decode occupied 0.10 ms at the browser timer's resolution. This is one uncached file request, so a network p95 is unavailable.

## Retained state and cancellation

A separate packaged-browser run opened a generated 20,000-line Python DOM fixture, submitted 129 range requests, then requested and cancelled a file graph. The sequence used 80 different two-line inputs after the first 20-line anchor. The test sampled the kernel's retained caches and worker responses. Windows working-set values are simultaneous samples across Chromium processes returned by CDP. The process peak is the largest individual process high-water mark in that sample. Summed working sets can count shared pages more than once.

| Requests | Prepared sources / learning files / range entries | Live workers | Sampled peak WASM bytes | Sampled browser working set (bytes) | Largest process peak working set (bytes) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1 / 1 / 1 | 1 | 19,660,800 | 815,501,312 | 222,457,856 |
| 33 | 1 / 1 / 33 | 1 | 19,660,800 | 883,896,320 | 222,457,856 |
| 65 | 1 / 1 / 64 | 1 | 19,857,408 | 896,585,728 | 240,242,688 |
| 97 | 1 / 1 / 64 | 1 | 19,857,408 | 898,707,456 | 240,242,688 |
| 129 | 1 / 1 / 64 | 1 | 19,857,408 | 940,732,416 | 240,242,688 |

The parser's thread-local tree cache is outside the engine object counts. At the cancellation check the panel retained 1 worker for learning. The evidence covers this finite session. Long-duration behavior, the continuous browser-wide peak and the change in memory use against v1.3.2 remain unverified.

## Reproduction

Build the release-mode WASM and the extension, then run the existing Playwright entry point in `apps/extension`. Set `GLYPHIBE_BROWSER_CHANNEL=chromium`, `GLYPHIBE_E2E_HEADLESS=1`, `GLYPHIBE_REPO_E2E=1`, `GLYPHIBE_MEMORY_E2E=1`, `GLYPHIBE_PERF_E2E=1`, `GLYPHIBE_NETWORK_PERF=1` and `GLYPHIBE_E2E_FILE` to the pinned fixture above. Run `npm run test:e2e`. To repeat the v1.3.2 timing series, set `GLYPHIBE_COMPARE_V132=1` and `GLYPHIBE_EXTENSION` to its extracted public ZIP, then run `npm run test:e2e -- performance.spec.ts`. No test credential is needed for these public measurements.

## Final native selection build

A physical double-click on GitHub uses its read-only cursor textarea. The final selection adapter checks that widget against observed source and physical line numbers. A second series on [the recorded source](https://github.com/styayur/glyphibe/tree/fa36aeee3ad2c4dfb860c42ca4eefb2c18062ee9) used the same WASM and 30 new panel documents. Panel open to rendered explanation measured 225.4 / 301.4 / 417.1 ms (p50 / p95 / maximum). From source ready it measured 156.7 / 244.7 / 250.2 ms, and from session open 70.3 / 96.6 / 115.4 ms. The cold worker range measured 21.6 / 33.9 / 34.6 ms. The repeated worker range measured 0.9 / 1.8 / 3.6 ms.

The independent fresh network fallback returned 50,660 bytes in 2,277.9 ms in one sample. Decode was below the timer's resolution. The 20,000-line test again retained one source, one learning file and 64 cached ranges after 129 submissions, with 19,857,408 bytes of observed linear memory. One learning worker remained after graph cancellation. The final packaged run passed 14 scenarios and skipped four credential/quota cases. Both timing series remain available because host load and page retrieval varied. [Final samples, environment and checks](focus-browser-final.json)
