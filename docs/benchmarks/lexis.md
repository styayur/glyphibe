# v1.2.0 → v1.3.0 performance comparison

This comparison measures the same `glyphibe analyze ... --json` command on both
release executables over one generated static Python corpus. Reproduce it with
`scripts/benchmark-lexis.mjs` (30 samples, 3 warmups, interleaved order).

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

Observed 2026-12-11 on a local Windows x64 host with GNU-target release builds:

| Version | p50 | p95 | min | max | mean |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1.2.0 | 1595.83 ms | 1676.31 ms | 1523.95 ms | 1696.09 ms | 1602.85 ms |
| 1.3.0 | 1518.21 ms | 1603.43 ms | 1441.80 ms | 1672.51 ms | 1528.25 ms |

The checked-in JSON contains the exact run and reports candidate p50
4.9 % lower and p95 4.3 % lower than the baseline for this run. Treat the
measured direction as environment-specific: the comparison establishes that the
v1.3.0 build did not add a regression detectable above process noise on this
workload. It is not a claim of a general speedup.

## Scope and limitations

- This is a local verification build, not hosted CI or MSVC release evidence.
- Learning inspection is lazy and is not exercised by `analyze`; its cost starts
  when a reader selects a token. The WASM smoke test exercises the learning
  methods, but this comparison does not time browser rendering.
- Results are environment-bound. CPU frequency, antivirus and filesystem cache
  can move absolute values; the interleaved design only reduces relative drift.
- Missing measurements (browser p50/p95 on a real GitHub page, idle CPU/memory,
  long-run stability) remain `NOT_EXECUTED` in the release ledger.
