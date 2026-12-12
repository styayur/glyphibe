# Browser repository graph stress measurements

**VERIFIED_LOCALLY** on Windows x64, 2026-12-12. A fresh Node 26.14.0 process and one dedicated WASM worker handled each scenario. The inputs were Git blobs from fixed public revisions. Input preparation used Git object reads and the extension's source ordering. The harness treated configuration and source as static data. [Harness](../../scripts/benchmark-browser-graph.mjs) · [Raw measurements](focus-graph.json) · [Graph protocol](../architecture/bounded-graph.md)

The vendor-heavy [Glyphibe revision](https://github.com/styayur/glyphibe/tree/2cee92468ccbf50fa735a911dcc7fd8aac54d6e3) contributes 183 vendored inputs among its selected 300 files. The first-party-heavy [Django 5.2 revision](https://github.com/django/django/tree/9e7cc2b628fe8fd3895986af9b7fc9525034c1b0) contains many small package initializers. The priority cohort uses the actual path/manifest prioritizer. To measure denser files independently of that ordering, the hash cohort keeps the active file and takes the lowest SHA-256 path hashes from Django's package, including vendored entries. Its 300 inputs contain 1,892,290 source bytes, compared with 251,339 for the priority cohort. Both versions used identical input order and contents for each comparison.

One cold run per row measures the entire task through worker startup, input transfer, parse, linking, validation, enrichment, explanation mappings, index creation, ABI copies and JavaScript decoding. The first useful frame contains a node from the active file and an endpoint-closed preview. Checkpoints run at 3, 32 and 128 files when available. The host requests up to 400 nodes, 800 edges and 1 MiB per preview. Network retrieval, browser rendering and source-set preparation occur outside these measurements. Other builds ran on the same machine and affected wall times.

| Cohort | Supplied files | Input bytes | First frame (s) | Last frame (s) | Indexed at last frame | Index nodes / edges | Index result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Glyphibe priority | 30 | 521,358 | 0.380 | 4.808 | 30 | 27,657 / 124,519 | complete |
| Glyphibe priority | 100 | 1,146,087 | 0.304 | 39.217 | 100 | 60,185 / 265,701 | complete |
| Glyphibe priority | 300 | 5,134,948 | 0.326 | 37.760 | 128 | 70,643 / 311,103 | partial, deadline |
| Django priority | 30 | 24,774 | 0.192 | 0.326 | 30 | 746 / 2,666 | complete |
| Django priority | 100 | 72,465 | 0.157 | 0.940 | 100 | 3,543 / 13,899 | complete |
| Django priority | 300 | 251,339 | 0.351 | 6.147 | 300 | 12,867 / 50,454 | complete |
| Django hash | 30 | 105,830 | 0.290 | 0.949 | 30 | 5,848 / 23,176 | complete |
| Django hash | 100 | 527,915 | 0.455 | 7.835 | 100 | 28,281 / 114,081 | complete |
| Django hash | 300 | 1,892,290 | 0.656 | 25.009 | 128 | 38,351 / 154,923 | partial, deadline |

A 60-second host deadline retains the last visible frame and terminates the worker. In the 300-file Glyphibe run, the last frame accounts for 128 of 300 supplied files. Its graph statistics describe that prefix. The remaining inputs are included in the denominator. The harness checks endpoint closure, bounds, two disjoint node pages and an edge page at every checkpoint. The native regression additionally walks every page of the public Python fixture, compares complete counts and rejects cursors from a replaced generation.

## Comparison and memory

The baseline is the published v1.3.2 release kernel. Its Chrome ZIP SHA-256 matches the release record. It received the same files and release-mode workload, then returned its legacy full summary. The candidate used the local GNU toolchain's optimized WASM build with thin LTO. Compiler versions and release build hosts may differ. A baseline deadline means no useful summary arrived within 60 seconds. The raw `lastBuild` field records whether construction returned first. For cohorts where both versions returned final frames, the verification script compared the final node and edge counts. Those counts matched in every case. The candidate can page the full index after displaying a smaller view.

| Cohort | Files | v1.3.2 first frame | Focus last view query (ms) | Focus peak process RSS (MiB) | Focus WASM linear memory observed (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Glyphibe priority | 30 | deadline | 11 | 245.2 | 136.8 |
| Glyphibe priority | 100 | deadline | 43 | 497.2 | 415.2 |
| Glyphibe priority | 300 | deadline | 32 | 643.2 | 447.1 |
| Django priority | 30 | 0.283 s | 18 | 129.2 | 13.4 |
| Django priority | 100 | 1.391 s | 18 | 128.8 | 23.3 |
| Django priority | 300 | 17.158 s | 23 | 174.9 | 71.4 |
| Django hash | 30 | 3.603 s | 44 | 136.8 | 33.6 |
| Django hash | 100 | deadline | 19 | 250.9 | 147.6 |
| Django hash | 300 | deadline | 61 | 506.2 | 198.5 |

The baseline Django priority 300-file summary serialized 12,867 nodes and 50,454 edges. Its call took 15,583 ms. On Focus the same completed index returned a bounded preview in 23 ms. Peak RSS comes from Node process resource usage and includes V8, the host and worker. WASM memory is the length of the exported linear memory at completed stages. A worker terminated during a call can die after growing memory beyond the last readable value. The raw report preserves sampled RSS, process peak, last measured WASM capacity and RSS after worker exit.

## Warm query distribution

One complete Glyphibe 30-file index, 27,657 nodes and 124,519 edges. Five warm-ups and 30 timed samples per method. The two page calls request 80 records within 256 KiB.

| Query | p50 (ms) | p95 (ms) | Maximum (ms) |
| --- | ---: | ---: | ---: |
| `graph` | 14.455 | 36.457 | 37.263 |
| `graph/summary` | 0.007 | 0.018 | 0.083 |
| `graph/nodes_page` | 1.957 | 7.294 | 7.361 |
| `graph/edges_page` | 0.313 | 0.982 | 3.422 |

## Cancellation and reuse

Terminating the worker immediately after its first frame in a 300-file job took 6 ms for Glyphibe and 11 ms for Django. Terminating the busy vendor-heavy worker at its wall deadline took 302 ms. Each worker exited before the process collected its result.

A separate worker built, queried and reset the same three-file graph 120 times over 121.9 seconds. Exported memory was 13.5 MiB at both cycle 1 and cycle 120. Sampled process RSS was 118.6 MiB after the first reset and 115.1 MiB after the last. After termination it was 81.9 MiB. These observations cover a reused worker and a fixed three-file corpus for two minutes.

## Reproduction

Use a checkout containing the pinned commit and Node.js 24 or later. Repeat with file counts 30, 100 and 300. The fourth positional argument selects the count. After that, pass `baseline` for the published v1.3.2 kernel, `cancel` for termination, `profile` for 30 warm samples, `soak` for 120 resets, or `focus hash` for the additional Django cohort.

```sh
node scripts/benchmark-browser-graph.mjs candidate.wasm /path/to/glyphibe glyphibe 300
node scripts/benchmark-browser-graph.mjs candidate.wasm /path/to/django django 300 focus hash
```
