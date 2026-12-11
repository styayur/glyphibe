# v1.2.0 → v1.3.0 performance comparison

This comparison measures the same `glyphibe analyze ... --json` command on both
release executables over one generated static Python corpus. Reproduce it with
`scripts/benchmark-lexis.mjs` (30 samples, 3 warmups, interleaved order). The
corpus is written under the platform temporary directory; set
`GLYPHIBE_BENCH_CORPUS` to choose another location.

```sh
node scripts/benchmark-lexis.mjs \
  path/to/v1.2.0/glyphibe.exe \
  target/x86_64-pc-windows-gnu/release/glyphibe.exe \
  docs/benchmarks/lexis-comparison.json
```

Raw result: [lexis-comparison.json](lexis-comparison.json).

## Workload

- 300 generated Python files (101,150 source bytes, 11,423 nodes, 42,308 edges).
- Each file defines two functions with a loop, branch, calls and a cross-module
  text reference; unresolved dynamic calls are reported normally.
- Process startup, scanning, parsing and JSON output are included.
- 30 samples per version, interleaved so drift affects both versions.

## Result

Observed 2026-12-11 on a local Windows x64 host with GNU-target release builds.
The checked-in JSON is the second interleaved run, reproduced after making the
corpus path portable:

| Version | p50 | p95 | min | max | mean |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1.2.0 | 1506.25 ms | 1592.73 ms | 1343.31 ms | 1601.50 ms | 1502.38 ms |
| 1.3.0 | 1572.81 ms | 1630.55 ms | 1377.48 ms | 1741.82 ms | 1568.24 ms |

This run measured candidate p50 4.4 % higher and p95 2.4 % higher than the
baseline. An earlier 30-sample run on the same host measured candidate p50 4.9 %
lower and p95 4.3 % lower. The two runs disagree in direction, so the evidence
does not establish a stable speedup or regression; it shows that version
differences are within run-to-run process and host noise for this workload.
Report both directions rather than selecting the favourable run.

## Scope and limitations

- This is a local verification build, not hosted CI or MSVC release evidence.
- Learning inspection is lazy and is not exercised by `analyze`; its cost starts
  when a reader selects a token. The WASM smoke test exercises the learning
  methods, but this comparison does not time browser rendering.
- Results are environment-bound. CPU frequency, antivirus and filesystem cache
  can move absolute values; the interleaved design only reduces relative drift.
  Repeated runs can reverse the measured direction, as observed above.
- Missing measurements (browser p50/p95 on a real GitHub page, idle CPU/memory,
  long-run stability) remain `NOT_EXECUTED` in the release ledger.
