# Spectrum 1.4.0 performance follow-up

The [original baseline](spectrum.md) left startup and transient memory open.
Two changes reduce ordinary reading work. Opening the graph initializes the
WebGL renderer and graphology on demand. A private worker projection copies
only the selection, coverage, limitations, token spans, syntax metadata and
token-anchor availability needed by the panel. Full statements, blocks and
anchors stay out of the panel message. The public WASM response is unchanged.

## Paired Chromium runs

Windows x64, Chromium 159.0.8154.6, Lucidity distribution versus 1.4.0.
Each [comparison](../../apps/extension/tests/e2e/paired.spec.ts) alternates
the opening order over 30 pairs of the same Python and TOML fixtures. Times
are milliseconds, nearest-rank p95, memory decimal MB. Renderer heap and
WASM memory are separate. Both initial runs overlapped local build or
verification work. Keep every observation including the first pair.

| Metric | [First](spectrum-140-paired.json) Lucidity | Spectrum | [Repeat](spectrum-140-repeat.json) Lucidity | Spectrum |
| --- | ---: | ---: | ---: | ---: |
| Python first paint median | 216.15 | 190.05 | 333.85 | 280.00 |
| Python first paint p95 | 416.0 | 303.0 | 940.5 | 526.1 |
| Python slowest | 599.9 | 2226.9 | 1050.8 | 2300.5 |
| Token to line p95 | 36.6 | 50.3 | 52.3 | 45.6 |
| Line to block p95 | 37.2 | 37.0 | 57.6 | 58.4 |
| TOML first paint p95 | 392.9 | 350.2 | 478.6 | 525.8 |
| Graph action p95 | 604.6 | 542.6 | 613.6 | 674.3 |
| Heap before collection median | 10.499 | 7.308 | 6.032 | 5.821 |
| Heap before collection p95 | 10.548 | 10.918 | 10.450 | 10.941 |
| Heap after collection p95 | 4.251 | 3.903 | 4.186 | 3.903 |

The only Spectrum Python samples above one second were the very first
observations. Both experiments began with Spectrum. Session open had
finished by 2049.1 and 2115.3 ms respectively, before the range queries
that took 45.0 and 66.2 ms. This locates most of the elapsed time before
range analysis. It cannot separate disk contention, scheduling and
initialization or attribute the delays to one cause. All 60 Spectrum
leads fit. Neither experiment started a repository session before expansion.

## Allocation by stage

The [six-opening probe](spectrum-140-heap.json) and
[its repeat](spectrum-140-repeat-heap.json) use the same public file and
measure only the panel renderer. First-line, architecture and post-GC
medians were 7.125 / 8.220 / 3.636 MB for Lucidity and 5.874 / 6.658 /
3.216 MB for Spectrum. The repeat gave 7.119 / 8.199 / 3.634 MB and
5.911 / 6.661 / 3.215 MB respectively. The ordinary reading footprint
and retained heap decreased in these runs. Pre-GC p95 in the broader
paired tasks increased. GC scheduling, browser processes and the dedicated
worker affect different measurements. These results establish no universal
bound on memory or cold-start time.

## Reproduction

Use the [baseline instructions](spectrum.md) with two unpacked archives.
The first run used the ordinary local WASM build. The repeat used an
independent build with a remapped Cargo cache path and the hosted notices
from 57bb8df. The two raw files include exact WASM hashes. Set
GLYPHIBE_LUCIDITY_FIRST=1 to start the alternation with the older package.
The first-open p95, maximum, pre-GC p95 and retained measurements are
separate criteria. No failed sample was dropped.

## Reversed opening order

After the workspace rebuild finished, a [third run](spectrum-140-reversed.json)
started with Lucidity and alternated for another 30 pairs. The first pair
was the slowest for each build. Lucidity took 362.0 ms and Spectrum 461.3 ms.
Session requests began at 137.7 and 165.0 ms and finished at 166.0 and
196.9 ms respectively. The earlier two-second delays did not reproduce.
The order and host load both changed. Neither is established as the cause.

| Metric | Lucidity | Spectrum |
| --- | ---: | ---: |
| Python first paint median / p95 ms | 133.55 / 181.2 | 131.65 / 169.8 |
| TOML first paint median / p95 ms | 118.2 / 171.9 | 142.9 / 172.8 |
| Token to line / line to block p95 ms | 30.6 / 30.3 | 31.2 / 30.9 |
| Explicit graph p95 ms | 263.6 | 271.4 |
| Heap before GC median / p95 MB | 10.434 / 10.439 | 5.155 / 10.934 |
| Heap after GC p95 MB | 4.186 | 3.905 |

All 30 Spectrum first explanations fit again. First-paint p95 on Python
and the retained heap improved in all three comparisons. The TOML and
interaction tails were mixed. Occasional startup delays under load,
pre-collection peaks and total process residency remain monitoring items.

The [packaged panel run](spectrum-140-performance.json) exercised 30 fresh
panels. In the separate [20,000-line session](spectrum-140-residency.json)
the range cache held 64 entries after 129 requests, with one live worker.
The nine processes together grew from 801,644,544 to 919,699,456 sampled
working-set bytes. This includes browser allocations. A bounded cache
does not establish a flat process working set or rule out a leak.
The local suite completed 24 cases and skipped seven conditional cases.
The [hosted network sample](spectrum-140-network.json) covers a fresh
50,660-byte download. The [acceptance record](../development/v1.4.0-acceptance.md)
distinguishes that result from the local API quota failures.
