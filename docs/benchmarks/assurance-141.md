# Assurance II performance record

Windows x64, Node 24.24.0, Chromium 159.0.8154.6. Baseline is the verified public Spectrum ZIP. Candidate uses the local Windows GNU release WASM. Each pair alternates order, with two independent browser profiles, fixed Python and TOML inputs and a fresh panel document per sample. The first observation includes startup work. Later panels reuse a running browser. These are not OS cold boots or native side-panel timings. No warm-up values discarded.

| Metric in ms unless noted | [Concurrent](assurance-141-loaded.json) 1.4.0 | 1.4.1 | [Repeat](assurance-141-repeat.json) 1.4.0 | 1.4.1 |
| --- | ---: | ---: | ---: | ---: |
| Python median | 140.85 | 142.05 | 199.65 | 192.20 |
| Python nearest-rank p95 | 175.2 | 216.1 | 362.0 | 352.1 |
| Python max | 2571.5 | 415.0 | 362.7 | 618.9 |
| TOML p95 | 191.5 | 220.6 | 295.3 | 249.9 |
| Line p95 | 31.2 | 31.1 | 36.4 | 36.9 |
| Block p95 | 28.5 | 30.9 | 37.6 | 38.9 |
| Graph p95 | 309.0 | 303.4 | 447.4 | 448.1 |
| Pre-GC JS heap p95, bytes | 10935812 | 10899216 | 10920492 | 10920464 |
| Post-GC JS heap p95, bytes | 3905432 | 3899680 | 3905468 | 3899628 |

Concurrent builds used different drives for the baseline and candidate. The repeat ran both from the same drive after compilation, with baseline first. Other host activity was uncontrolled. The [interrupted run](assurance-141-interrupted.json) retains all 28 completed pairs. Pair 29 timed out waiting for the factorial selection while its heading was already displayed. The probe now checks for an explanation started after the originating selection even when it arrived before the second Playwright evaluation. It still requires the right heading, explanation, paint frames and six-second deadline. The full repeat passed 30 pairs.

The 2571.5 ms baseline started its session request at 2336.3 ms. The interrupted run includes a 2602.3 ms candidate opening with a request at 196.6 ms and worker time of 2111.7 ms including module readiness. No single cause or complete fix is established. [129 requests on 20,000 lines](assurance-141-residency.json) retained one worker and at most 64 ranges. Nine browser processes grew from 830,185,472 to 930,312,192 working-set bytes. Panel JS heap excludes the worker and cannot settle whether process residency plateaus.

## Kernel comparison

Run [assurance-pairs.mjs](../../scripts/assurance-pairs.mjs) and [assurance-config.mjs](../../scripts/assurance-config.mjs) with Node and two positional paths to the old and new kernels. The [96 query pairs](assurance-141-query.json) compare complete reports. For 300 files the warm median for a caller file changed from 1.206 to 0.132 ms and the upstream line query from 2.679 to 1.198 ms. The raw series includes initial construction at i=0 for each graph. The [256 configuration replacements](assurance-141-config.json) check all tokens for the changed field against both results and verify content identity. Median open plus range time changed from 3.607 to 3.563 ms and p95 from 6.680 to 6.909 ms.

Run the extension Playwright suite with paired.spec.ts, GLYPHIBE_ASSURANCE pointing to the unpacked candidate, GLYPHIBE_LUCIDITY to unpacked 1.4.0 and GLYPHIBE_CALLIGRA to the pinned TOML file in the JSON. Set GLYPHIBE_LUCIDITY_FIRST=1 for reversed order. Run memory.spec.ts with GLYPHIBE_MEMORY_E2E=1 and optionally GLYPHIBE_MEMORY_EXTENDED=1 for 1,024 changes.
