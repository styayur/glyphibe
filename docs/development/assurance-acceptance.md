# v1.3.1 assurance acceptance

Conclusion: **ASSURANCE_PASSED_WITH_LIMITATIONS**.

The learning engine, extension unit surface, packaged-extension live page,
hostile-input boundaries, MCP stdio interop, desktop/CLI regressions and local
Rust gates pass on this host. The branded Chrome native side panel, the
real-credential private-repository matrix, real multi-account isolation, live
GitHub native interaction preservation, 30-sample browser micro-op timings,
idle CPU/memory and large-repository campaigns were not executed. They are
reported as `NOT_EXECUTED` or `BLOCKED`, never as passes.

## Baseline

| Item | Value |
| --- | --- |
| Stable baseline | v1.3.0 — Lexis, tag `v1.3.0` at `1d245c2e17a228c058d87fac1f9a9fd692bdc547` |
| `main` at start | `6c3edd5cedc022c57de8c50ea446af61388a91d9` |
| Version under acceptance | 1.3.1 |
| Branch | `assurance/v1.3.1` |
| Host | Windows 10.0.26300 x64, Ryzen 7 255 (8C/16T), 24 GB |

## Defect and fix record

Full detail and regression evidence are in
[security-assessment.md](security-assessment.md).

| Level | Defect | Resolution |
| --- | --- | --- |
| P1 | Cache identity ignored file path, content hash and account | Identity includes owner, repo, revision, scope, path, content hash, account; v2 store; digest checked on read |
| P1 | Stale anchors from a replaced file snapshot were applied | Anchor IDs bind the content hash; project/evidence/related reject mismatched snapshots |
| P1 | Deeply nested expressions made parsing quadratic | AST depth budget 1024 with a disclosed `ast_depth` diagnostic; cache version `parser-10` |
| P1 | Service worker accepted messages and ports from any sender | Sender/target validation for reports, requests and ports |
| P2 | 401 left a rejected token active | Token cleared, private cache purged, auth broadcast |
| P2 | 403 with `retry-after` misclassified as permission denial | Shared rate-limit classifier |
| P2 | Oversized files read before any budget check | 2 MiB text budget with a `budget` error |
| P2 | Private cache could be written without a live token; corrupted bundles served | Token required; bundle digest verified and bad entries deleted |
| P2 | Malformed URL escapes, detached ranges and mutation during build could throw in the content script | Non-throwing decode and guarded selection/snapshot paths; 120 ms report coalescing |
| P3 | Token input stayed in the panel DOM after submit | Input cleared |
| P3 | E2E performance spec expected a token heading for a line-range selection | Expectations updated |

Every code fix has a regression test or a unit-level assertion; no existing test
was removed or weakened. Thresholds were not lowered.

## 1. Assurance conclusion

`ASSURANCE_PASSED_WITH_LIMITATIONS`. No non-waivable gate failed, but several
required real-environment gates could not be executed on this host.

## 2. v1.3.0 baseline

Stable release v1.3.0, tag `1d245c2`, `main` `6c3edd5`. The acceptance target
remains the v1.3.0 Lexis cognitive model; this cycle fixes defects, not features.

## 3. Defects and fixes

See the table above and [security-assessment.md](security-assessment.md).

## 4. Private repository authorization

`BLOCKED`. No authorized private repository or temporary fine-grained PAT was
supplied. Mocked classification, cache-key and purge behaviour are
`VERIFIED_LOCALLY`; the real matrix is not. See the
[historical access matrix](private-repository-validation.md#historical-v131-matrix)
and the [current security policy](../../SECURITY.md).

## 5. Token lifecycle

`BLOCKED` for real create/restart/revoke/account-switch execution. Code paths
for save, startup re-validation, fingerprint switch purge, clear purge and 401
invalidation are `CODE_REVIEWED`/`VERIFIED_LOCALLY`; session storage uses
`TRUSTED_CONTEXTS`.

## 6. Account and cache isolation

`BLOCKED` for a real two-account test. `VERIFIED_LOCALLY` for key separation by
account, file, content and commit, v2 store recreation, digest verification and
private-by-default visibility. Fingerprints partition data; they are not
encryption and no encryption is claimed.

## 7. Chrome native side panel

`NOT_EXECUTED`. The packaged extension passes 4/4 non-gated live scenarios in
Playwright Chromium 159 as a panel tab. Branded Chrome 159 with
`--load-extension` produced no service worker within 30 s, so the automation
route is `FAILED`. The native side-panel manual checklist is in
[chrome-native-validation.md](chrome-native-validation.md).

## 8. GitHub native interaction compatibility

Source highlighting is `VERIFIED`; copy, double-click selection, line-number
links, GitHub links, scrolling, keyboard and post-selection panel switching are
`NOT_EXECUTED`. The adapter is read-only and `CODE_REVIEWED`.

## 9. Hostile DOM and input security

`VERIFIED_LOCALLY`: 6 kernel/parser hostile tests, 8 content-script DOM tests,
sender-validation tests, cache-integrity tests and the AST depth budget. Live
hostile page, binary, redirect and mutation-flood categories remain
`NOT_EXECUTED`; see [hostile-input-validation.md](hostile-input-validation.md).

## 10. Token/Line/Block semantic regression

`VERIFIED_LOCALLY`. Workspace Rust tests: 17 binaries, 93 tests passed, 2
explicitly ignored (network and manual performance), 0 failed. Extension Vitest
22/22. WASM smoke 24 checks. MCP stdio smoke 11 checks. Scale continuity,
snapshot identity, status vocabulary and forged-anchor rejection are covered.

## 11. Independent semantic evaluation

| Corpus | Cases | Checks | Passed | Errors | Unknown | Partial |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Generated | 275 (55 per language) | 1,375 | 1,375 | 0 | 0 | 0 |
| Authored | 50 | 450 | 450 | — | — | — |

The generated corpus is machine-authored by a deterministic template generator
and is labelled as such; it is not human-labelled ground truth. No independent
human review was executed. Details:
[assurance-semantic-evaluation.md](../benchmarks/assurance-semantic-evaluation.md).

## 12. Browser performance and memory

Native kernel: cold analysis 2.97/31.28/173.66/756.20 ms for 100/1k/5k/20k
lines; warm token/line/block p95 ≤ 0.53 ms. The 20k cold result misses the
suggested 500 ms regular-file target. Browser sampling (5 runs): shell p50
60 ms, file analysis p50 76 ms, retarget p50 100 ms. Thirty samples per
micro-op, idle CPU, peak memory and long-run growth are `NOT_EXECUTED`.
Details: [assurance-performance.md](../benchmarks/assurance-performance.md).

## 13. Large repository analysis

`NOT_EXECUTED`. Anonymous API quota was conserved; no small/medium/large public
repository campaign was run. The repository fixture and cancel/resume E2E remain
gated.

## 14. MCP external client

`VERIFIED_LOCALLY`. `scripts/mcp-smoke.mjs` spawns the CLI, indexes a temporary
fixture and speaks newline-delimited JSON-RPC over stdio as an independent
client: initialize, tools/list schemas, learning inspect/explain/related and a
forged-snapshot rejection all pass (11 checks). MCP Inspector was not used.

## 15. Desktop and CLI regression

`VERIFIED_LOCALLY`. Desktop typecheck, lint, 24/24 Vitest and Vite build pass.
CLI `learn` returns a snapshot-bound token anchor. Workspace tests and clippy
pass on the GNU host target.

## 16. CI and PR

Pull request [#49](https://github.com/styayur/glyphibe/pull/49) from
`assurance/v1.3.1` ran all required checks on the pull-request tree and every
job passed: Rust on ubuntu-latest, windows-latest and macos-latest, Browser
extension (WASM build with wasi-sdk, parity, typecheck, lint, Vitest and
Playwright under Xvfb), Frontend and graph E2E, Dependency and license audit,
Optimized GLib source regression and Windows desktop build
(runs [48734037129](https://github.com/styayur/glyphibe/actions/runs/48734037129)
and [48734034982](https://github.com/styayur/glyphibe/actions/runs/48734034982)).
The repository's squash auto-merge merged it; no admin bypass, force-push or
rule change was used.

Squash merges performed with the automation token do not start a new push
workflow, so CI was dispatched on the merged commit, as for v1.3.0: run
[48736995819](https://github.com/styayur/glyphibe/actions/runs/48736995819)
(`workflow_dispatch`, source `1aead6ee`) passed every job and produced the
`windows-release-candidate-assets` artifact. Its
`build-provenance.json` records run `48736995819`, runner image `win25-vs2026`
(20261129.326.1), Rust 1.98.1 with LLVM 22.1.8, Node v24.22.3 and Visual
Studio Enterprise 2026 (14.52.37025 toolset, stable `VisualStudio.18.Release`
channel), with path remapping and private-path scans passed for both payloads
and the installer.

## 17. Final `main` SHA

The assurance and release source commit is
`1aead6eeb1935905b677132362397f66d436fe53` (squash of PR #49). The documentation
follow-up did not change the released binaries or the tag.

## 18. Is v1.3.1 required?

Yes. The fixes change delivered code: the parser/WASM kernel, the learning
library and CLI/MCP, and the extension service worker/content script. Shipping
v1.3.0 binaries would leave the fixed defects in user hands.

## 19. Tag, release and assets

Annotated tag `v1.3.1` was created on `1aead6ee` and release
[v1.3.1](https://github.com/styayur/glyphibe/releases/tag/v1.3.1) was published
Stable (Draft=false, Prerelease=false, reported Latest) on 2026-12-11. The
10 assets are the CI candidates plus the extension zip packaged locally on
Windows from the rebuilt `dist`; the extension was added to
`asset-manifest.json` (`Chrome`/`MV3`) and `SHA256SUMS` before upload.

| Asset | Bytes | SHA-256 |
| --- | --- | --- |
| `Glyphibe-1.3.1-chrome-extension.zip` | 1,213,561 | `0fb9d27f0f537217ee0c86e9c8279984a49dc5c3ba544ae8fbce0f9737c0bab3` |
| `Glyphibe_1.3.1_x64-setup.exe` | 6,356,842 | `2290434e0878b98dbc6fcc39f5d5b4330eb5a8654ece0a9ba1f14f22629203e1` |
| `Glyphibe-1.3.1-windows-x64-portable.zip` | 13,334,139 | `9d78b52677d1d148c39594770f15c3231def550731596dc75c7833042778fa97` |
| `Glyphibe-1.3.1-windows-x64-cli.zip` | 7,256,930 | `c9ff9102c107222a1790147fa8e89415957726ce0ea123e5cd6f0366176da57b` |
| `glyphibe-1.3.1-windows-x64.exe` | 18,742,272 | `796f9f112f8a4b38ce9824d4c5db74b92a1cf327b24e76dcab93369406ee9605` |
| `Glyphibe-1.3.1-licenses.zip` | 848,602 | `12ed056153cc516ce226235714cd5b50d8afa96d1d4b6f2081738ba14562870a` |
| `SHA256SUMS` | 858 | `7a83b08b26570bbd1e20c77ba80c925dcf499660add81e6433d66ff4c4cfeeff` |
| `asset-manifest.json` | 2,560 | `693b7d7da54dcb492b0df7e0ac8ded9689011bd8665fa50de0cfcdb529011df5` |
| `build-provenance.json` | 1,927 | `d78accb503a6baf99fddbd840b4eeed7db7ea94f5878ddf625976f28e1d74b0b` |
| `dependencies.spdx.json` | 1,146,604 | `637ef371db45c84caa7ef3bc9976838928bddf7712a6711c45d85254ecb6d88c` |

All ten assets were re-downloaded into an empty directory; the re-downloaded
`SHA256SUMS` matched the trusted local packaging anchor `7a83b08b…ff4c4cfeeff`
and the CLI executable matched `796f9f11…69406ee9605`.
`verify_release_assets.py --run-cli` passed against the downloaded set in
the external report `release-download.json`
(9 checksum records, inventory and source identity, ZIP payload/legal files,
hash-pinned CLI version/help/doctor and offline fixture analysis). The v1.3.0
tag and release were not modified.

## 20. Outstanding checks at the v1.3.1 release

1. Branded Chrome manual install and native side panel (checklist above).
2. Private-repository matrix with a temporary fine-grained PAT and explicit
   revoke authorization.
3. Real two-account cache isolation.
4. Live GitHub copy/link/line/scroll/keyboard preservation.
5. Thirty-sample browser micro-op timings, idle CPU, peak memory, long-run
   growth, worker rebuild and service-worker sleep/wake.
6. Small/medium/large public repository campaigns and live cancel/resume.
7. Live hostile page, binary/redirect and mutation-flood probes.
8. Independent human review of a semantic-evaluation sample.
9. 20k-line cold analysis above the 500 ms target (756 ms on this host).

## Status vocabulary

`VERIFIED`, `VERIFIED_LOCALLY`, `CODE_REVIEWED`, `SIMULATED`,
`NOT_EXECUTED`, `NOT_VERIFIED`, `BLOCKED`, `FAILED` as defined in
[assurance-plan.md](assurance-plan.md). Simulated and local results are never
promoted to real-environment passes.
