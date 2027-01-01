# Paired reading measurements

[Final comparison](#final-comparison) · [Reader comparison](#reader-comparison) · [Installed Chrome](../development/lucidity-chrome.md) · [Reading tasks](lucidity-readability.md)

The [v1.3.4 Playwright harness](https://github.com/styayur/glyphibe/blob/2e4ab2a24eae6a79a1d0c1eb84e3dea235f79df3/apps/extension/tests/e2e/paired.spec.ts) loads two independently unpacked archives with separate profiles. Playwright Chromium 159.0.8154.6 runs side-panel documents in tabs on Windows x64. [Native Chrome](../development/lucidity-chrome.md) is assessed separately.

The harness replays the Python fixture and the SHA-256 checked Calligra source as numbered rows at their pinned URLs. This excludes GitHub network and hydration variability. Each pair alternates version order. Each version keeps its browser and starts a new panel and worker with D1 and English at 360 × 855. The page preselects `calculate`, changes to `factorial`, then requests Line, Block, Mechanism and a graph. A separate new panel reads TOML L3. Two animation frames after the relevant update give a paint opportunity. They do not measure GPU presentation. Focus has no TOML explanation, so its first rendered field is the control for Lucidity's explanation. No results were discarded.

## Pilot under contention

[All 30 pilot pairs](lucidity-pilot.json) used an early 1.3.4 build. They overlapped with compilation and desktop graphics tests. Initial explanation p95 was 1583.6 ms for Focus and 2110.4 ms for Lucidity. The worker's first range p95 was 89.1 and 201.4 ms, compared with medians of 19.7 and 21.8 ms. Pre-collection JS heap p95 was 10,700,128 and 14,159,024 bytes. These exceeded the 20% alert. The pilot's rendered-control count included children of closed details and is unsuitable for usability conclusions. Native evidence supplies the actual control counts.

The follow-up records the worker session and first explanation response separately, keeps the original pre-collection measurement, and adds the retained JS heap after garbage collection. WASM linear memory is sampled independently. The reporting percentile is nearest rank, sample 29 of 30. The original graph click latency includes graph generation and UI work after the explicit action. The separate graph paint interval starts at the panel's receipt of the graph worker's finish response and ends after canvas creation and two frames. Neither metric times menu discovery.

## Investigation and repair

[Second candidate, 30 pairs](lucidity-rc2.json) with ZIP SHA-256 `15d5514af790219f33acaac44a33563529f2df375aa820bb4a1e14800e915636` repeated the sequence separately. Python first paint p95 went from 423.9 to 433.6 ms, and the range worker from 46.1 to 45.4 ms. TOML p95 rose from 263.4 to 324.8 ms (+23.3%), crossing the alert. TOML medians were 165.8 and 180.2 ms. The new reader performs an additional explanation after range extraction. The worker also buffered the entire local WASM before compilation.

The [worker](../../apps/extension/src/worker/kernel.worker.ts) can now compile a packaged WASM response as it arrives, with the previous byte path for other MIME types. This does not add a worker, analysis request or remote fetch. We recorded session start, worker startup, range and explanation response times for TOML while keeping the same timing endpoints.

[Third candidate, 30 pairs](lucidity-rc3.json) with ZIP SHA-256 `ca741f3f0d091a3e502003e33d729b3676bc5ac09174aac1d2d5d4c211e444cb` gave TOML p95 of 214.1 and 214.6 ms. Worker startup p95 was 64.2 and 59.1 ms. Range worker p95 was 21.0 and 17.3 ms. The first Python paint p95 was 385.2 and 296.9 ms, but the first candidate panel in that series took **1286.4 ms**, including 1205.6 ms to session readiness. No cold sample was removed. The observations do not isolate a causal effect of streaming from scheduling and cache effects.

Median used JS heap before collection varied considerably in the second and third series. In the third, it rose from 5,448,712 to 10,409,524 bytes even though p95 fell from 10,780,536 to 10,419,096. Retained p95 after collection was 4,306,676 and 4,181,956 bytes. Neither the CDP JS heap nor linear WASM pages measure total browser memory.

A separate [20,000-line exercise](lucidity-memory-rc2.json) sampled the browser processes on Windows and the learning cache after 129 requests. It retained one prepared source, one learning file and 64 ranges. Sampled linear memory peaked at 19,922,944 bytes. One learning worker remained after graph cancellation. The last process working set totaled 1,009,422,336 bytes across nine processes including the page, browser and renderer. It cannot be attributed to the extension alone.

## Fourth candidate

[Run A](lucidity-rc4a.json) and [Run B](lucidity-rc4b.json) each used 30 pairs from ZIP `9c0a074ca449e4d27ec853bf24151d4f0d76eb25855a17a7573acd7825c0eb9d`. The two runs start with independent profiles. The table pools all 60 pairs using rank 57 for p95, then shows the p95 change within each run. Times are milliseconds. Positive percentages indicate higher costs.

| Task | Focus p50 | Lucidity p50 | Focus p95 | Lucidity p95 | p95 change | Run A | Run B |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Panel to Python explanation | 191.8 | 185.2 | 529.1 | 339.2 | -35.9% | -33.5% | -8.0% |
| Next token | 163.8 | 159.2 | 176.2 | 172.9 | -1.9% | -5.5% | -3.9% |
| Token → Line | 26.8 | 28.3 | 37.7 | 31.0 | -17.8% | -19.5% | +0.3% |
| Line → Block | 22.8 | 30.3 | 30.9 | 31.2 | +1.0% | -4.0% | +1.6% |
| Both scale transitions | 51.4 | 56.0 | 62.0 | 61.8 | -0.3% | -9.7% | +14.2% |
| D1 → D3 | 30.4 | 22.8 | 32.3 | 30.4 | -5.9% | +15.1% | -3.2% |
| TOML first field or explanation | 169.0 | 182.7 | 259.9 | 255.2 | -1.8% | -8.4% | -15.4% |
| Graph request to canvas | 365.3 | 254.0 | 521.0 | 383.8 | -26.3% | +54.7% | -22.9% |
| Graph finish to canvas | 294.1 | 181.9 | 370.9 | 264.1 | -28.8% | -29.6% | -28.7% |
| JS heap before GC, bytes | 5,719,020 | 10,411,684 | 10,638,312 | 10,421,280 | -2.0% | -3.7% | -2.1% |
| JS heap after GC, bytes | 4,320,276 | 4,182,184 | 4,362,804 | 4,182,308 | -4.1% | -4.1% | -4.3% |
| Peak sampled linear memory, bytes | 6,291,456 | 6,356,992 | 6,291,456 | 6,356,992 | +1.0% | +1.0% | +1.0% |
| First range in worker | 23.5 | 24.2 | 45.1 | 46.2 | +2.4% | +77.5% | +2.5% |
| TOML worker startup | 38.3 | 38.6 | 62.8 | 56.5 | -10.0% | -6.4% | -28.3% |
| TOML range in worker | 14.1 | 14.4 | 20.2 | 18.5 | -8.4% | -25.7% | -4.5% |

Run A crossed the alert for the first range in the worker and for graph click latency. In pair 20, the first range took 92.7 ms in Focus and 268.6 ms in Lucidity. The candidate graph took 808.3 ms, of which 277.2 ms followed the graph finish message. This places most of that delay before canvas rendering. The second run did not repeat either increase. Both runs included startup. Every reading phase before requesting a graph had one worker at peak and no graph session.

The [live GitHub panel series](lucidity-performance-rc4.json) measured 30 fresh panels on an actual L4–7 selection without a paired control. Its first paint p95 was 534.4 ms. A [separate live download](lucidity-network-rc4.json) read 50,660 bytes. [Repeated large-file navigation](lucidity-residency-rc4.json) again retained one source tree and 64 ranges with one worker after graph cancellation.

## Check after the cancellation fix and dependency refresh

[Run A](lucidity-rc6a.json) and [Run B](lucidity-rc6b.json) tested ZIP `d6507b73b818d1efa77dc90f4437eca7253d97e1a7a658a4a9128b220412d36c` with the same endpoints.

| Task | Focus p50 | Lucidity p50 | Focus p95 | Lucidity p95 | p95 change | Run A | Run B |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Panel to Python explanation | 184.4 | 174.1 | 231.0 | 288.8 | +25.0% | +74.6% | -13.3% |
| Next token | 162.9 | 159.1 | 175.1 | 168.3 | -3.9% | -4.9% | -4.7% |
| Token → Line | 25.9 | 27.9 | 32.9 | 31.1 | -5.5% | -6.0% | -5.8% |
| Line → Block | 22.9 | 29.6 | 30.9 | 31.1 | +0.6% | +0.6% | +0.3% |
| Both scale transitions | 51.6 | 53.4 | 61.6 | 61.4 | -0.3% | -0.2% | -1.3% |
| D1 → D3 | 30.5 | 22.9 | 31.2 | 30.5 | -2.2% | -1.6% | -2.6% |
| TOML first field or explanation | 165.8 | 179.9 | 233.2 | 242.2 | +3.9% | +13.2% | +10.5% |
| Graph request to canvas | 366.3 | 245.8 | 437.0 | 296.3 | -32.2% | -14.6% | -42.1% |
| Graph finish to canvas | 292.4 | 173.4 | 363.1 | 217.0 | -40.2% | -36.8% | -41.8% |
| JS heap before GC, bytes | 6,175,896 | 10,411,324 | 10,864,332 | 10,420,048 | -4.1% | -4.2% | -4.1% |
| JS heap after GC, bytes | 4,341,168 | 4,181,708 | 4,364,676 | 4,181,844 | -4.2% | -4.2% | -4.2% |
| Peak sampled linear memory, bytes | 6,291,456 | 6,356,992 | 6,291,456 | 6,356,992 | +1.0% | +1.0% | +1.0% |
| First range in worker | 23.4 | 23.4 | 29.1 | 35.7 | +22.7% | +9.6% | -11.3% |
| TOML worker startup | 38.8 | 37.9 | 58.1 | 50.9 | -12.4% | +9.7% | -9.1% |
| TOML range in worker | 13.4 | 13.6 | 19.9 | 16.5 | -17.1% | +6.0% | +0.0% |

This triggered a further investigation. The pooled p95 rose 25.0% for the first explanation and 22.7% for the first range. Median range time was 23.4 ms for each. In run A, the two slowest candidate first paints were 1646.6 and 403.3 ms. The session was ready at 1497.0 and 322.2 ms respectively. Range work took 30.3 and 41.7 ms. In run B, the first paint p95 fell 13.3%. The reader still requested the entire settings cache list on opening and waited for visible source retrieval before starting the learning worker. We deferred the list to Settings and began loading the local module in the existing learning worker while hashing and retrieving visible source. The source payload still requires a generation check. No graph or second learning worker was added.

## Reader comparison

**VERIFIED_LOCALLY** on Windows. [Run A](lucidity-rc7a.json), [Run B](lucidity-rc7b.json) and [Run C](lucidity-rc7c.json) are consecutive 30-pair repetitions with fresh profiles. The seventh local archive SHA-256 is `b91675c6c6778c7298f049bbd037b837896d8e7f6a09aeaae53466f1c01ef6ac`. The official [Focus archive](https://github.com/styayur/glyphibe/releases/download/v1.3.3/Glyphibe-1.3.3-chrome-extension.zip) SHA-256 is `bcb9b6c84e45c63f9b5868e0d9c3bea0a89484811d946c681958c8bd96c129c1`. Each raw record identifies both packaged kernels.

The first five numeric columns use all 90 observations per version (p50 rank 45 and p95 rank 86). Each of the last three columns is the within-run p95 change. Timing units are milliseconds. Delays in earlier iterations prompted changes and remain documented above. Each comparison is between matched inputs within a series. Do not compare absolute times across different series or attribute all differences to the code changes.

| Task | Focus p50 | Lucidity p50 | Focus p95 | Lucidity p95 | p95 change | Run A | Run B | Run C |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Panel to Python explanation | 128.0 | 116.5 | 187.1 | 175.4 | -6.3% | -22.9% | +16.6% | -8.3% |
| Next token | 159.4 | 156.1 | 169.5 | 163.5 | -3.5% | -1.3% | -4.1% | -3.4% |
| Token → Line | 23.1 | 23.0 | 29.5 | 29.9 | +1.4% | +0.0% | -1.0% | +7.6% |
| Line → Block | 22.7 | 23.1 | 27.3 | 30.3 | +11.0% | +30.2% | +11.0% | +5.2% |
| Both scale transitions | 45.8 | 46.0 | 52.9 | 54.8 | +3.6% | +0.4% | -0.2% | +16.2% |
| D1 → D3 | 23.0 | 22.9 | 30.0 | 28.8 | -4.0% | +0.0% | -6.2% | -20.7% |
| TOML first field or explanation | 109.6 | 115.8 | 152.4 | 155.4 | +2.0% | +0.9% | +1.7% | +6.0% |
| Graph request to canvas | 216.3 | 146.5 | 285.3 | 209.2 | -26.7% | -28.2% | -40.2% | -28.2% |
| Graph finish to canvas | 170.1 | 104.1 | 222.8 | 150.9 | -32.3% | -34.6% | -45.1% | -33.8% |
| JS heap before GC, bytes | 6,197,648 | 10,411,944 | 10,815,936 | 10,468,316 | -3.2% | -3.9% | -2.8% | -2.7% |
| JS heap after GC, bytes | 4,315,252 | 4,182,104 | 4,364,152 | 4,244,860 | -2.7% | -4.2% | -2.7% | -4.2% |
| Peak sampled linear memory, bytes | 6,291,456 | 6,356,992 | 6,291,456 | 6,356,992 | +1.0% | +1.0% | +1.0% | +1.0% |
| First range in worker | 13.3 | 13.1 | 19.7 | 20.4 | +3.6% | +2.2% | -27.9% | +26.5% |
| TOML worker startup | 25.5 | 23.8 | 34.4 | 31.8 | -7.6% | +3.6% | -12.4% | -11.6% |
| TOML range in worker | 7.6 | 7.7 | 11.4 | 12.3 | +7.9% | +29.2% | -0.8% | +31.9% |

### Interpreting the alert

- None of the pooled p95 measurements crossed +20%. Line → Block did in run A, from 23.5 to 30.6 ms. The median was 22.7 and 22.6 ms. The p95 difference fell to 3.0 ms in B and 1.5 ms in C. The combined two-step sequence remained below the alert in each run.
- The Python range worker in C rose from 18.9 to 23.9 ms at p95. The TOML range worker in A and C increased by 2.6 and 3.7 ms. In B it fell by 0.1 ms. The full TOML path, including its additional explanation, stayed within +6% of the control in each run. Worker startup now overlaps retrieval. Its measured interval begins with the first request, so some compilation can precede it. Panel-open latency counts this time in full.
- Cold startup remains variable. In A the first Lucidity panel took 1351.7 ms, including 1245.0 ms to session readiness. The slowest Focus panel across the three runs took 664.5 ms. B and C had Lucidity maxima of 309.4 and 225.2 ms. These are three fresh profiles per product. They are insufficient to characterize a first-install tail.
- Median pre-collection JS heap was **68% higher**. The p95 before collection fell 3.2%, retained p95 fell 2.7%, and sampled WASM grew by 65,536 bytes. Transient allocation and collection timing warrant investigation. This is not a claim of lower total memory use.
- One small source fixture and one configuration cannot establish a performance guarantee for every repository. Large cold trees and dense graph indexing remain separate [Focus limitations](focus-performance.md).

The seventh package also completed the [20,000-line soak](lucidity-residency-rc7.json), with 64 retained ranges, one prepared tree, 19,922,944 peak sampled linear bytes and one learning worker after graph cancellation. In a separate [30-panel live GitHub series](lucidity-performance-rc7.json), the L4–7 explanation p95 was 138.1 ms. A standalone [public source read](lucidity-network-rc7.json) checked streaming retrieval. Neither test is part of the 90 pairs.

### Reproduce

Use the v1.3.4 checkout with the extension development dependencies and Playwright Chromium installed. Extract the two unmodified archives into separate directories. Set `GLYPHIBE_FOCUS` and `GLYPHIBE_LUCIDITY` to those directories. Point `GLYPHIBE_CALLIGRA` at the raw [pinned TOML](https://github.com/styayur/calligra/blob/583590dd6e3c2ca010de9d54a616dae46b917a55/.codeforge.toml). The harness verifies its bytes. Run `npm run test:e2e --prefix apps/extension -- paired.spec.ts --output pairs-a` from the repository root. Use fresh directories for each repetition, for example `pairs-b` and `pairs-c`. Playwright clears the output directory before testing. Keep every pair in each generated `pairs.json`.

## After the worker startup fix

An [extension test in CI](https://github.com/styayur/glyphibe/actions/runs/48954636108/job/150569628998) exposed an ordering problem between restoring a credential and accepting a new one. The eighth ZIP `a59eb34b13768a008fe87b51ab28df0f09f31b87da83248fde10a260b902a285` waits for restoration and any required purge before using account-scoped state. [Run A](lucidity-rc8a.json), [Run B](lucidity-rc8b.json) and [Run C](lucidity-rc8c.json) repeated the 90-pair sequence.

| Task | Focus p50 | Lucidity p50 | Focus p95 | Lucidity p95 | p95 change | Run A | Run B | Run C |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Panel to Python explanation | 111.0 | 106.5 | 130.9 | 124.5 | -4.9% | -7.5% | -5.3% | -3.3% |
| Next token | 160.5 | 158.5 | 168.7 | 164.1 | -2.7% | -5.3% | -0.4% | -1.8% |
| Token → Line | 22.8 | 23.1 | 26.8 | 29.8 | +11.2% | +19.2% | +1.7% | +24.6% |
| Line → Block | 22.8 | 23.1 | 30.5 | 30.1 | -1.3% | -3.0% | -3.6% | -1.0% |
| Both scale transitions | 45.5 | 46.1 | 53.7 | 53.3 | -0.7% | +0.6% | -1.7% | -0.2% |
| D1 → D3 | 23.0 | 22.7 | 30.4 | 29.7 | -2.3% | -2.0% | -0.7% | -4.9% |
| TOML first field or explanation | 101.0 | 102.7 | 109.1 | 118.0 | +8.2% | -0.5% | +6.9% | +15.1% |
| Graph request to canvas | 201.9 | 141.1 | 218.9 | 150.6 | -31.2% | -31.2% | -31.5% | -31.5% |
| Graph finish to canvas | 159.5 | 100.4 | 176.1 | 108.9 | -38.2% | -39.2% | -34.5% | -38.2% |
| JS heap before GC, bytes | 5,269,072 | 10,412,200 | 10,808,656 | 10,477,408 | -3.1% | -2.8% | -3.6% | -3.6% |
| JS heap after GC, bytes | 4,334,436 | 4,182,104 | 4,365,580 | 4,244,348 | -2.8% | -2.7% | -4.2% | -4.2% |
| Peak sampled linear memory, bytes | 6,291,456 | 6,356,992 | 6,291,456 | 6,356,992 | +1.0% | +1.0% | +1.0% | +1.0% |
| First range in worker | 11.3 | 11.3 | 14.8 | 16.2 | +9.5% | +7.6% | +5.7% | -0.7% |
| TOML worker startup | 24.1 | 21.6 | 27.7 | 25.6 | -7.6% | -9.7% | -7.0% | -0.4% |
| TOML range in worker | 6.7 | 6.8 | 8.2 | 8.6 | +4.9% | +9.5% | +1.2% | +11.0% |

In C, Token → Line individually crossed the alert. The combined pair of transitions did not. First paint, graph and TOML end-to-end costs remained within the alert in all three runs. The next package adds only a visible recovery message when the initial session status request fails.

## Final comparison

**VERIFIED_LOCALLY** with the ninth packaged candidate, SHA-256 `ef9b3093042375c4af85c178ab9c5f4553e6ab3921e776707c60a04e63a3ca5d`. [Run A](lucidity-rc9a.json), [Run B](lucidity-rc9b.json) and [Run C](lucidity-rc9c.json) are three 30-pair repetitions at the original endpoints. The table pools their observations at ranks 45 and 86. The last three columns retain the separate p95 changes.

| Task | Focus p50 | Lucidity p50 | Focus p95 | Lucidity p95 | p95 change | Run A | Run B | Run C |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Panel to Python explanation | 109.5 | 104.3 | 123.3 | 113.7 | -7.8% | -7.8% | -4.9% | -12.0% |
| Next token | 159.6 | 157.9 | 170.2 | 162.6 | -4.5% | -5.4% | -2.4% | -2.5% |
| Token → Line | 22.9 | 23.1 | 26.8 | 30.4 | +13.4% | +20.9% | +0.3% | +23.8% |
| Line → Block | 23.0 | 23.2 | 28.3 | 30.1 | +6.4% | +11.9% | +3.4% | +5.7% |
| Both scale transitions | 45.8 | 46.0 | 52.8 | 54.5 | +3.2% | +11.1% | +2.6% | +10.8% |
| D1 → D3 | 23.1 | 22.7 | 30.7 | 29.4 | -4.2% | -2.0% | -4.2% | -4.5% |
| TOML first field or explanation | 100.5 | 100.8 | 110.3 | 114.4 | +3.7% | +0.4% | +10.3% | +7.5% |
| Graph request to canvas | 199.0 | 140.7 | 218.6 | 153.4 | -29.8% | -30.1% | -28.0% | -26.5% |
| Graph finish to canvas | 157.5 | 100.7 | 173.2 | 110.7 | -36.1% | -37.2% | -35.0% | -33.2% |
| JS heap before GC, bytes | 5,268,468 | 10,423,152 | 10,787,060 | 10,431,796 | -3.3% | -3.3% | -3.3% | -3.3% |
| JS heap after GC, bytes | 4,334,468 | 4,183,440 | 4,365,620 | 4,185,788 | -4.1% | -4.1% | -4.2% | -4.1% |
| Peak sampled linear memory, bytes | 6,291,456 | 6,356,992 | 6,291,456 | 6,356,992 | +1.0% | +1.0% | +1.0% | +1.0% |
| First range in worker | 10.8 | 11.2 | 13.8 | 13.8 | +0.0% | +2.9% | -2.3% | -6.5% |
| TOML worker startup | 24.1 | 21.3 | 27.0 | 24.4 | -9.6% | -11.9% | -6.1% | -6.9% |
| TOML range in worker | 6.5 | 6.6 | 7.7 | 8.3 | +7.8% | +6.2% | +9.1% | -1.3% |

None of the 90-pair p95 changes exceeded +20%. The first profile in A still took 1071.9 ms to show Lucidity's first Python answer. The slowest Focus panel across all three series took 439.8 ms. Before GC, the candidate's median JS heap was about twice Focus's. After GC the median was 3.5% lower and the p95 was 4.1% lower. These results do not rule out higher temporary allocation pressure.

Token → Line crossed the alert in A (23.5 → 28.4 ms) and C (24.8 → 30.7 ms). B measured 29.4 → 29.5 ms. The medians in A, B and C differed by at most 0.3 ms across products. The combined two-step p95 rose 3.2%. The timed action polls on animation frames and waits two more frames. A further profile records the time to the explanation response, summed worker time and the rest of the wait separately, without changing the original end point.

### Follow-up profile

[Run D, 30 additional pairs](lucidity-rc9d.json) retained the same archives and click and paint endpoints. It saved three extra measurements after recording the Line endpoint. The click-to-explanation-response p95 was 10.2 ms in Focus and 8.2 ms in Lucidity. Summed worker time within that action was 3.4 and 1.4 ms at p95. From the response to the end of the frame wait the p95 was 25.8 and 26.2 ms. Total Token → Line p95 was 31.0 and 31.5 ms (+1.6%). These separate percentiles are not additive. The frame wait dominates this sample. The repeated test does not indicate a sustained worker regression. The original A–C results stand.

For completeness, here is the same comparison across **all 120 final pairs**, including D. Nearest-rank p95 is now observation 114. D ran later and both versions were slower on several tasks. Use the original 90-pair series above as the primary comparison.

| Task | Focus p95 | Lucidity p95 | Change |
| --- | ---: | ---: | ---: |
| Panel to Python explanation | 162.2 | 149.1 | -8.1% |
| Next token | 171.2 | 164.0 | -4.2% |
| Token → Line | 30.0 | 31.1 | +3.7% |
| Line → Block | 30.3 | 31.1 | +2.6% |
| Both scale transitions | 60.7 | 61.8 | +1.8% |
| D1 → D3 | 30.8 | 30.0 | -2.6% |
| TOML first field or explanation | 146.5 | 143.6 | -2.0% |
| Graph request to canvas | 316.9 | 225.7 | -28.8% |
| Graph finish to canvas | 242.3 | 155.7 | -35.7% |
| JS heap before GC, bytes | 10,780,984 | 10,501,116 | -2.6% |
| JS heap after GC, bytes | 4,365,612 | 4,250,608 | -2.6% |
| Peak sampled linear memory, bytes | 6,291,456 | 6,356,992 | +1.0% |
| First range in worker | 22.0 | 23.1 | +5.0% |
| TOML worker startup | 33.9 | 30.6 | -9.7% |
| TOML range in worker | 13.1 | 13.4 | +2.3% |
