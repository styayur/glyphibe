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
`VERIFIED_LOCALLY`; the real matrix is not. Recovery path:
[private-repository-validation.md](private-repository-validation.md).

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

Recorded after the pull request runs. At documentation time the changes were
committed on `assurance/v1.3.1`; hosted results are added in the follow-up
evidence update.

## 17. Final `main` SHA

Recorded after merge in the follow-up evidence update.

## 18. Is v1.3.1 required?

Yes. The fixes change delivered code: the parser/WASM kernel, the learning
library and CLI/MCP, and the extension service worker/content script. Shipping
v1.3.0 binaries would leave the fixed defects in user hands.

## 19. Tag, release and assets

Prepared only after the merged commit passes hosted CI. Tag, release URL, asset
list and SHA-256 anchors are recorded in the follow-up evidence update. No
v1.3.0 tag or release is modified.

## 20. Remaining work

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
