# Release gates

Each section records the decision or outstanding checks for that version.
Use the [release procedure](releasing.md) for a new build. A waiver applies
only to the version named in its decision.

## Renaissance (2026.12.0)

On 29 December 2026 UTC the repository owner authorized option B for
[PR 81](https://github.com/styayur/glyphibe/pull/81) and this release only.
Independent AI security, engineering and supply chain reviews replace the
independent human R4 review. No human review is claimed. Record the final
reviewed base, head and binary diff digest on the PR before merging.
GitHub rulesets, required checks and conversation resolution remain mandatory.
The retired portfolio gate grants no approval.

The owner accepted the existing five-hour runs, waived the balance of the
24-hour requirement and accepted unsigned Windows packages. Real accounts and
private repositories remain OUT_OF_SCOPE_BY_MAINTAINER. Monitor panel JS heap
growth and investigate any confirmed severe leak before publication.
See the [decision and matrix](renaissance.md), [controlled authorization
tests](private-repository-validation.md), [upgrade guide](calver.md) and
[release procedure](releasing.md). Only publish verified main artifacts.

## v1.4.1 Assurance II

[Published on 18 December 2026](https://github.com/styayur/glyphibe/releases/tag/v1.4.1) at `f927e2a`. The [acceptance record](v1.4.1-acceptance.md) covers post-merge authorization, installation, distribution checks and the original hold.

## v1.4.0 Spectrum

The [Spectrum matrix](spectrum-acceptance.md) tracks cross-file accuracy, explanation quality, Chrome, performance and release evidence separately. See the [pre-implementation plan](spectrum-plan.md) for the source readings. See the [v1.4.0 verification ledger](v1.4.0-acceptance.md) for follow-up results and the publication boundary.

## v1.3.4 Lucidity

See the [Lucidity evidence ledger](v1.3.4-acceptance.md), [native Chrome checks](lucidity-chrome.md), [task review](../benchmarks/lucidity-readability.md) and [paired browser measurements](../benchmarks/lucidity-performance.md). A candidate, a merged PR and a public release have separate verification requirements. Private-account testing needs separate authorization. Participant learning outcomes require human evidence. The stage closed on 2026-12-12; the [closeout record](v1.3.4-lucidity-closeout.md) states the final conclusion, the re-verified evidence and the carried items, and [Spectrum](spectrum-handover.md) records the next-stage boundary.

## v1.3.3 Focus

The [Focus gate ledger](v1.3.3-acceptance.md) records the baseline, verification, release identity and outstanding checks.

## v1.3.2 Performance

Evidence snapshot 2026-12-11 from branch `performance/v1.3.2` over baseline
`1aead6ee` (v1.3.1), merged as `a1b29906eb982469aece24e00ffbfce087b1758b`
(PR #51) and published as tag `v1.3.2`. `NOT_EXECUTED`, `NOT_VERIFIED` and
`FAILED` are not passes. Detailed acceptance is
[v1.3.2-acceptance.md](v1.3.2-acceptance.md).

| Gate | Status | Evidence |
| --- | --- | --- |
| Range/scope model keeps request, effective range, context, coverage and profile separate | Verified locally and in hosted CI | `AnalysisScopeRequest`, `EffectiveRange`, `AnalysisCoverage`; seven expansion reasons and incomplete-coverage tests in `crates/glyphibe-learning`; hosted Rust jobs passed on `a1b2990` |
| Selection, line range, enclosing block, file and repository scopes never disguise context as the selection | Verified locally | Core scope tests and public JSON assertions; focused scopes ignore module/root blocks and state "no enclosing block proven" |
| GitHub line and column anchors prefill the panel | Verified on live GitHub in Playwright Chromium | `#L4-L7` E2E prefills line range 4-7 and runs automatically; unit tests cover `#L10`, `#L10-L20`, 1-based `#L10C3-L20C8` to zero-based UTF-16 and reversed anchors |
| Coordinate units for requested/effective columns | Verified locally | `columns_follow_the_declared_coordinate_unit`: UTF-16 12 vs UTF-8 15 for `text = "🚀é"`; `utf16_code_unit`, `char` and `utf8_byte` |
| TOML configuration documents parsed as data | Verified locally | Calligra fixture at `583590dd...`; table/key/value tokens, config-entry statements, stable table spans, implicit parents, duplicate-key rejection; declared commands never executed |
| Shared syntax cache and lazy control flow | Verified locally | One Tree cache keyed by parser version and content hash; lazy CFG at depth >= 3; range cache only after snapshot binding/validation |
| Range cache identity and bounds | Verified locally | Snapshot, content hash, requested range, context policy, profile, parser and schema versions in the key; 64-entry/4,000-object bound; replacing source evicts; repository projections never stored |
| Streaming source retrieval with true UTF-8 byte budgets | Verified locally | `apps/extension/tests/stream.test.ts` 11/11: split multi-byte chunks, string length vs bytes, declared/understated `Content-Length`, shared budget, abort during read, fatal invalid UTF-8 |
| Cancellation aborts download and retry does not run alongside | Verified locally and on live repository E2E | Module-level abort controller from the first network call; Playwright trace shows `net::ERR_ABORTED` for abandoned requests and one retry fetch |
| Extension typecheck, lint, unit tests, WASM build and parity | Verified locally and in hosted CI | 34 Vitest tests in 5 files; packaged `kernel.wasm` 6,727,749 bytes; 20 WASM smoke checks; `browser_pipeline_matches_native_analysis` passed; hosted browser-extension job passed |
| Packaged extension on live GitHub | Verified | 5 passed, 6 gated/skipped: token to line to block to token, `#L4-L7` anchor, Source highlight, Structure/Trace/Learn, Turbo navigation, offline retry, version `Glyphibe 1.3.2` |
| Browser panel timings | Measured locally (5 runs) | Shell p50 57 ms/p95 119 ms; file analysis p50 67 ms/p95 80 ms; structure to explanation p50 98 ms/p95 101 ms |
| Hot range performance targets | Measured locally | Token/line p95 <= 0.37 ms, block p95 <= 0.32 ms; 20-line p95 1.51 ms at 20k lines; scale switch p95 1.66 ms; TOML cold 0.53 ms and first explanation 0.55 ms |
| 20,000-line full cold <= 500 ms | **FAILED** | Learning cold 626.46 ms and graph analysis 612.01 ms on the measurement host; disclosed as a known performance defect, not a pass |
| Repository-wide analysis of the 300-file vendored fixture | **FAILED / NOT_VERIFIED** | Retry fetches once, but the WASM graph summary did not return within five minutes; recorded as a repository-scale defect; file/range flows unaffected |
| Rust format, Clippy and workspace tests | Verified locally and in hosted CI | Local GNU-target fmt/clippy/workspace tests passed, including range/cache/TOML/parity suites; hosted ubuntu/windows/macOS Rust jobs passed on `a1b2990`. A later local recount attempt hit `target/debug/.cargo-build-lock` OS error 1117 and is not used as evidence |
| Desktop frontend regression | Verified locally and in hosted CI | `npm ci`, 24/24 Vitest, Vite build passed; hosted Windows desktop build passed |
| Silent NSIS install/launch/uninstall lifecycle | Verified locally | Public installer SHA-256 `53247b7e...e1b89f0`: silent install exit 0, registry `Glyphibe` 1.3.2, window title `Glyphibe` and responding, silent uninstall exit 0 removing program files and uninstall entry while preserving index data |
| Manual install/upgrade/reinstall GUI lifecycle | NOT_EXECUTED | Scripted silent lifecycle only; no manual upgrade or reinstall |
| Branded Chrome native side panel, native copy/link/scroll | NOT_EXECUTED | Automation uses Playwright Chromium with the panel document as a tab |
| Real token, private repository, account switching and revocation | BLOCKED | No authorized private repository or fine-grained token supplied; unit/review coverage only |
| Memory, idle CPU and hostile-DOM fuzzing | NOT_EXECUTED | Not instrumented; no memory or idle claim is made |
| Dependency and license inventory | Verified locally and in hosted CI | 790 packages, 432 notice texts, zero unknown/disallowed licenses; six security ledgers PASS; hosted dependency and license audit passed |
| PR review, hosted CI, tag and Stable release | Verified | PR #51 merged at `a1b2990`; run [48822767208](https://github.com/styayur/glyphibe/actions/runs/48822767208) passed after macOS runner-cancellation retries; annotated tag `v1.3.2` targets `a1b2990`; release published 2026-12-11T17:39:09Z, draft false, prerelease false, Latest |
| Public asset re-download and verification | Verified | All 10 assets re-downloaded anonymously; trusted `SHA256SUMS` SHA-256 `63b5cbeb...e5369d6c1`; 9/9 records matched; extension zip 14 members/1,390,250 bytes/SHA-256 `afdd0583...52c367dbbcf`; `verify_release_assets.py --run-cli` passed CLI version/help/doctor and offline analysis on CLI `2a6ad658...b36726ae` |
| Unsigned distribution | Disclosed | Installer, CLI and desktop payloads are `NotSigned`; checksums are not signatures or reproducible-build proof |

## v1.3.1 Assurance

Evidence snapshot 2026-12-11 from branch `assurance/v1.3.1` over baseline
`1d245c2` (v1.3.0). Commands ran locally on Windows x64 with the GNU host target
because this host cannot link MSVC. `NOT_EXECUTED`, `NOT_VERIFIED` and `BLOCKED`
are not passes. The 20-item report is
[assurance-acceptance.md](assurance-acceptance.md).

| Gate | Status | Evidence |
| --- | --- | --- |
| Rust format, Clippy and workspace tests | Verified locally | `cargo fmt --all -- --check`; clippy `--workspace --exclude glyphibe-desktop --all-targets -D warnings`; 17 test binaries, 93 tests passed, 2 ignored, 0 failed |
| Snapshot-bound anchors and forged-anchor rejection | Verified locally | Content hash in anchor/token/block IDs; `anchor_from_a_replaced_snapshot_is_rejected`; MCP smoke rejects a forged snapshot over stdio |
| Cache identity and private cache partition | Verified locally | `apps/extension/tests/cache.test.ts` 6/6: file, content, account, commit-only repository identities, bundle digest |
| Sender and status classification | Verified locally | `apps/extension/tests/security.test.ts` 4/4; sender URL and extension-id checks; 403 quota vs permission vs `retry-after` |
| Extension typecheck, lint, unit tests and build | Verified locally | `tsc --noEmit`; ESLint; Vitest 22/22 in 4 files; side panel 706.7 kB with 6,468,691-byte `kernel.wasm` |
| Packaged extension on live GitHub (Playwright Chromium 159) | Verified | 4 passed, 6 gated/skipped: token→line→block→token, depth, Source highlight, Structure/Trace/Learn, Turbo navigation, offline retry, version 1.3.1 |
| Branded Chrome native side panel | NOT_EXECUTED | Chrome 159 with `--load-extension` started no service worker in 30 s; manual checklist in [chrome-native-validation.md](chrome-native-validation.md) |
| GitHub native copy/links/line/scroll/keyboard | NOT_EXECUTED | Source highlight verified; native interactions not recorded |
| Hostile input and input budgets | Verified locally | 6 kernel/parser probes (depth, wide line, bidi, forged IDs, reversed range, oversized columns) and 8 content-script DOM tests; live hostile page NOT_EXECUTED |
| Generated semantic evaluation | Verified locally | 275 cases, 55 per language, 1,375/1,375 checks, 0 errors/unknown/partial; machine-authored, not human-labelled |
| Authored semantic evaluation | Verified locally | 50 fixtures, 450 checks, pass; regression base only |
| Native kernel performance | Measured locally | 100/1k/5k/20k-line cold analysis 2.97/31.28/173.66/756.20 ms; warm token/line/block p95 ≤ 0.53 ms; 20k misses the 500 ms target |
| Browser sampling | Measured locally (5 runs) | Shell p50 60 ms, file analysis p50 76 ms, retarget p50 100 ms; 30-sample micro-ops NOT_EXECUTED |
| MCP stdio interop | Verified locally | Independent Node client: initialize, schemas, inspect/explain/related, forged-snapshot rejection; 11 checks |
| Desktop regression | Verified locally | Typecheck, lint, 24/24 Vitest, Vite build |
| Private repository and token lifecycle | BLOCKED | No authorized private repository or temporary fine-grained PAT supplied; mock and code-review only |
| Account switching and private cache isolation | BLOCKED | Requires two real identities; key-level isolation verified locally |
| Large repository campaign and cancel/resume | NOT_EXECUTED | Anonymous API quota conserved |
| Hosted CI, tag, release and re-download | Verified | PR #49 checks passed; dispatch run 48736995819 passed all jobs on `1aead6ee` and produced the Windows candidates; annotated tag `v1.3.1`; Stable release with 10 assets; all assets re-downloaded and `verify_release_assets.py --run-cli` passed against trusted sums `7a83b08b…` and CLI `796f9f11…` |

## v1.3.0 Lexis

Evidence snapshot on 2026-12-11 from source commit `1d245c2` (tag `v1.3.0`,
published Stable). Unless a row says otherwise, commands ran locally on Windows
x64 with the GNU target because this host cannot link MSVC. `NOT_EXECUTED` and
`NOT_VERIFIED` are not passes. The 25 numbered product scenarios are summarized
in the [v1.3.0 acceptance matrix](v1.3.0-acceptance.md).

| Gate | Status | Evidence |
| --- | --- | --- |
| Snapshot-bound SourceSpan and five scales | Verified locally | `crates/glyphibe-core/src/learning.rs`; one-based lines/columns, half-open UTF-8 bytes and UTF-16 conversion tests; [learning model](../architecture/learning-model.md) |
| Token/line/block extraction does not enter the global graph | Verified locally | Lazy per-file cache in `glyphibe-learning`; learning tests; no graph mutation path |
| Unique static symbol resolution, no same-name guessing | Verified locally | Shared `SymbolResolver`; parser 28/28 tests; declaration/reference semantic checks |
| Bilingual D1–D4 explanations and disclosed limits | Verified locally | `crates/glyphibe-learning/src/explain.rs`; learning tests and block/line/token eval checks |
| Chrome selection uses UTF-16 columns and physical line numbers | Verified locally and on live GitHub in Playwright Chromium | `apps/extension/tests/content-selection.test.ts`, 4/4 checks including emoji, multiline and partial renders; packaged extension selected `calculate` on line 4 of the live fixture with the exact token heading and source highlight |
| Turbo navigation and panel rerender | Verified on live GitHub in Playwright Chromium | `tracks client-side navigation without a reload` passed. This ledger recorded 7.9 s. The [extension record](extension-acceptance.md#v130-lexis) lists 3.7 s for navigation and 7.9 s for token learning. The two records disagree on navigation time. |
| Extension unit tests, typecheck, lint, build and local E2E | Verified locally and in hosted CI | Vitest 8/8; `tsc --noEmit`; ESLint; esbuild side panel 705.5 kB with 6,467,012-byte WASM after the serde security update; Playwright 4 passed, 6 gated tests skipped, 0 failed in 20.5 s. Hosted run 48716469818 passed the browser-extension job on `1d245c2`; [acceptance record](extension-acceptance.md#v130-lexis) |
| WASM kernel behind the shared ABI, including learning methods | Verified locally | `cargo build --release --target wasm32-unknown-unknown`; `scripts/wasm-smoke.mjs` passes 24 checks covering graph and learning calls, including token resolution, D3 explanation, block anchor, bounded projection and observed-only evidence |
| CLI `learn` on a repository position | Verified locally | `cargo run -p glyphibe-cli -- --repo tests/fixtures/python learn main.py --line 4 --column 4 --scale token --depth 2` returns a snapshot-bound token anchor with source span, scope note, candidates and bilingual explanation |
| Authored semantic evaluation ≥250 checks | Verified with authored corpus | [learning evaluation](../benchmarks/learning-eval.md): 50 fixtures, 450 checks, pass; this is not third-party accuracy evidence |
| Reproducible v1.2.0/v1.3.0 performance comparison | Measured locally | [Lexis comparison](../benchmarks/lexis.md), 30 interleaved samples over 300 generated files; local GNU binaries, not MSVC/hosted evidence |
| Rust format, Clippy and workspace tests | Verified locally and in hosted CI | `cargo fmt --check`, workspace Clippy `-D warnings`, full workspace tests 88 passed with one explicitly ignored network test; GNU target because this host cannot link MSVC. Hosted run 48716469818 passed the ubuntu, windows and macos Rust jobs on `1d245c2` |
| Packaged extension build and checksum | Verified locally and by Release re-download | `Glyphibe-1.3.0-chrome-extension.zip`, 1,212,199 bytes, SHA-256 `251e2f61…d7f15ef`; 14 members with manifest at root, LICENSE and refreshed THIRD_PARTY_NOTICES; rebuilt with the advisory-patched kernel; re-downloaded from published Release v1.3.0 with the same SHA-256 |
| Branded Chrome native side-panel acceptance | NOT_EXECUTED | Playwright Chromium opens the packaged panel document as a tab; Chrome 137+ ignores `--load-extension`, and manual branded-Chrome installation is not automated on this host |
| Partial/truncated live page behavior | NOT_EXECUTED | DOM reader unit tests cover mapping, not a live truncated GitHub render |
| Native copy, links, line-number and scroll preservation | NOT_EXECUTED | No live-page interaction recorded for v1.3.0 |
| Private repository read-only token and revocation lifecycle | NOT_EXECUTED | No authorized private repository or test credential supplied |
| Account switching and private cache isolation | NOT_EXECUTED | Requires real credentials |
| Silent NSIS install/launch/uninstall lifecycle | Verified locally | Downloaded `Glyphibe_1.3.0_x64-setup.exe` (SHA-256 `ed83ac0e…260fe7d`): silent install exit 0, 585 files, registry `Glyphibe` 1.3.0, desktop process responsive with window title `Glyphibe`, silent uninstall exit 0 removing program files and the uninstall entry while preserving app data |
| Manual install/upgrade/reinstall and native side panel | NOT_EXECUTED | Scripted silent lifecycle above is not manual GUI interaction; native side panel cannot be automated on this host |
| Hostile DOM fuzzing and idle CPU/memory/long run | NOT_EXECUTED | Not instrumented |
| Learning screenshots from the final package | Verified locally | `node apps/extension/scripts/capture.mjs` captured token, block and Structure views plus the live page from the packaged extension on the live fixture; images are in `docs/images/extension-*.png` |
| Dependency/license inventory refresh for this version | Verified locally and in hosted CI | 790 packages (528 Cargo, 262 npm), 432 notice texts, zero unknown/disallowed licenses or missing notices, `--check` passed; selected target closures report zero vulnerabilities/warnings. Hosted run 48716469818 passed the dependency and license audit job on `1d245c2` |
| PR review, hosted CI, tag, Stable release and re-download verification | Verified | PR #47 merged after all six required checks passed on `0d13c04`; tag `v1.3.0` points to `1d245c2`; run 48716469818 passed every job on that commit; all 10 published assets were re-downloaded, trusted `SHA256SUMS` SHA-256 `2aacf345…9d96da2` matched, 9/9 records verified, and `verify_release_assets.py --run-cli` passed offline CLI execution. Release published 2026-12-11 as Stable and Latest |

## v1.2.0 browser extension and shared kernel

Evidence snapshot on 2026-12-06 from branch `release/v1.2.0`. Details and exact
commands are in the [extension acceptance record](extension-acceptance.md),
[performance report](../benchmarks/extension-performance.md) and
[architecture](../architecture/browser-extension.md). `NOT_EXECUTED` and
`NOT_VERIFIED` are not passes.

| Gate | Status | Evidence |
| --- | --- | --- |
| One Rust kernel, no TypeScript reimplementation | Verified | `crates/glyphibe-browser` depends on core/parser/analysis/explain/knowledge; WASM ABI `gb_alloc`/`gb_free`/`gb_release`/`gb_call`; 18 Graph API methods |
| Browser/native analysis parity | Verified | `cargo test -p glyphibe-browser --test parity` passes on `tests/fixtures/python`; non-deterministic Louvain memberships excluded and documented |
| WASM artifact loads outside a browser | Verified | `scripts/wasm-smoke.mjs`: schema 1, session, graph, explanation, search, neighbors, cycles, call edges, reset |
| Extension typecheck, lint, unit tests, build | Verified | `tsc`, ESLint, Vitest 4/4, esbuild side panel 696.4 kB with 5,913,274-byte WASM |
| Function Lens on a real GitHub page | Verified in Playwright Chromium 159 | Selection resolves `calculate`, source highlight, depth switch, Structure trace and Learn; 3.9 s post-fix re-run (12.5 s first run) |
| Turbo client-side navigation | Verified | Tree → blob without document reload |
| Offline and rate-limit states | Verified | Offline repository request and exhausted-anonymous-quota error observed |
| Repository-wide cancel/resume | NOT_VERIFIED | Attempt at 18:12 local hit the exhausted anonymous API quota; see acceptance record |
| Private repository denial and authorized fetch | NOT_EXECUTED | No authorized private repository or token was supplied |
| Token UX (store, fingerprint, forget) | NOT_EXECUTED | `GLYPHIBE_TEST_PAT` was not supplied; DOM/page token absence assertion not run |
| Account switch, revoked/expired token, cross-account cache isolation | NOT_EXECUTED | Requires real credentials; code review only |
| Manual install and native side panel in branded Chrome | NOT_EXECUTED | Chrome 137+ ignores `--load-extension`; automation uses the panel document as a tab |
| Extension install/upgrade/reinstall lifecycle | NOT_EXECUTED | Not automatable here |
| Browser performance baseline | Measured | Ten runs: shell p50 72 ms/p95 169 ms, file analysis p50 73 ms/p95 90 ms, retarget p50 117 ms/p95 149 ms on the post-fix run; environment-bound |
| Idle CPU and memory | NOT_EXECUTED | Not instrumented |
| Hostile repository input against the DOM reader | NOT_EXECUTED | Shared parser/path boundaries tested natively; DOM reader not fuzzed |
| Dependency and license notices for the zip | Verified | Zip contains manifest at root, LICENSE, THIRD_PARTY_NOTICES; npm audit scope covers desktop lock, extension runtime packages are already inventoried |
| Native desktop/CLI/MCP regressions | Verified | Local `cargo fmt --check`, full-workspace Clippy and workspace tests passed on `a566fd4` (one network test ignored); hosted CI Rust matrix (ubuntu, macos, windows) and the Windows desktop build passed in run 47645852094 |
| Extension re-download and SHA-256 check | Verified | Release v1.2.0: all 10 assets re-downloaded; `SHA256SUMS` matched its trusted local SHA-256 `416ab0ed…65882fc`, all 9 checksum records verified, and `verify_release_assets.py` passed the inventory, provenance, archive members and an offline CLI query on the downloaded executable |

## v1.0.0 release gates

Prepublication evidence snapshot on 2026-10-28: implementation is in
[PR #1](https://github.com/styayur/glyphibe/pull/1). This checked-in ledger records
the source-review checkpoint; it is not a live publication-status service.
Completed per-asset acceptance and transport verification are recorded in
[GitHub Release notes](https://github.com/styayur/glyphibe/releases).
A package version or a green CI run alone never approves Stable publication.

Each gate requires an evidence file, command log or CI job. An empty cell
means the result was unverified at this checkpoint.

| Gate | Status | Evidence |
| --- | --- | --- |
| Offline no-LLM core | Locally verified | CLI integration runs without keys and with unreachable network proxies: `crates/glyphibe-cli/tests/cli.rs` |
| Python/Rust/JavaScript/TypeScript/TSX parsing | Locally verified | `crates/glyphibe-parser/src/tests.rs`; [47 annotated basic call pairs](../benchmarks/analysis.md) |
| Dual-plane six-level many-to-many mapping | Locally verified | Core graph and explanation tests; [model](../architecture/graph-model.md) |
| Structural clusters and evidence-backed components | Locally verified | Deterministic Louvain/resolution and SCC tests in `glyphibe-analysis`; directory evidence remains separate from communities |
| Calls, trace and impact queries | Locally verified | CLI/SDK integration; nine [source-scope impact regressions](../architecture/impact-scope.md) |
| Independent licensed knowledge registry | Locally verified | 34 original bilingual concepts, ten patterns, prerequisite validation and per-entry attribution |
| Bilingual progressive Socratic teaching | Locally verified | Seven explanation tests; questions, hints, answers and review with independent depth/level |
| Frontier/Dense/Cluster/Galaxy real graph interaction | Browser and recorded native candidates verified | Nine production-preview E2E scenarios; installed Galaxy framing/sphere selection and corrected Dense/Frontier placement passed; [native record](native-validation.md), [2D repair](2d-framing.md) |
| Glass overlays, native titlebar and fallback | Browser and native interaction verified | E2E collapse/pin/focus/theme controls; actual installed glass islands, Focus/Escape, light theme and opaque fallback exercised; Mica attempted by the Tauri host, compositor effect not separately instrumented |
| Sliders, keyboard, accessibility and synchronized state | Browser verified; recorded native controls exercised | 24 frontend tests and nine E2E scenarios including six Cluster levels, unobscured Frontier pixels and 2D/3D selection; [snapshot isolation](snapshot-isolation.md); native independent controls and bilingual learning exercised |
| Standalone CLI | Locally verified | Release executable reports `glyphibe 1.0.0`; analyze/graph/search/trace/explain/impact/kb/export/doctor/MCP integration |
| Real MCP client interoperability | Verified on hosted candidate and development binaries | [Actual Agent reports](agent-interoperability.md): all eight read tools succeeded on the hosted `0f1e4b6` candidate; SDK integration additionally covers pagination, proposals and stale source |
| Hostile repository and knowledge-source boundaries | Locally verified | [Boundary review](boundary-review.md), malformed-source, URL, symlink, cache ownership and proposal-isolation regressions |
| Rust/frontend/integration/E2E and CI | Local checks and corrected-candidate CI passed | Windows full workspace: 78 passed, one explicit network test ignored; strict full-workspace Clippy and format passed; changed explanation crate: seven passed; frontend: 24 passed; production E2E: nine passed; Python policy/distribution checks: 13 passed. [Six-job hosted CI on 0f1e4b6](https://github.com/styayur/glyphibe/actions/runs/40683111999); final documentation/test additions require fresh CI before merge |
| Reproducible performance measurements | Measured with stated limitations | Hosted-candidate [analysis](../benchmarks/release-candidate-analysis.md), [public projects](../benchmarks/release-candidate-public-projects.md), [MCP](../benchmarks/release-candidate-mcp.md) and [rendering](../benchmarks/rendering.md); full-graph persistence/loading remains slow; native GPU-presented FPS unverified; software-rendering recommendations are not established |
| Windows install/upgrade/uninstall/reinstall lifecycle | Hosted candidate passed; final main-package acceptance follows source freeze | [Actual native record](native-validation.md): development-baseline upgrade, launch, reopen, uninstall/registry removal, reinstall and 471 original legal files checked; final package hash/results belong in the Release notes |
| Resolved dependency and knowledge license audit | Source audit and hosted build checks passed | [Policy](dependency-policy.md), 760-package inventory, SPDX and 432 referenced original notice texts; ten [native supplement](native-packaging-inventory.json) files; shipping target audits report zero advisories; stable VS Release channel, native notices and private-path scans passed; nonshipping GTK warnings and platform terms documented |
| English/Chinese documentation and genuine screenshots | Present and genuinely captured | Both READMEs, installation/user guides and actual installed [source](../images/native-source.png), [Galaxy selection](../images/native-galaxy.png) and corrected [Frontier](../images/native-frontier.png), showing only the original public fixture |
| Release asset re-download and checksum verification | Post-build acceptance required | [Release procedure](releasing.md), `scripts/verify_release_assets.py`; exact final source, asset hashes and fresh download execution results must be recorded in the Release notes before Stable publication |

### Original v1.0.0 build environment

Final distribution candidates must come from the recorded hosted Windows build.
Earlier local optimized executables contained private user-directory diagnostics
and are excluded from release inputs. The build script remaps Rust prefixes,
isolates native C source caches and scans both payloads and the installer.
Complete candidate assets bind source commit, binary and installer hashes to
sanitized build provenance. None of these checks replaces actual installation.

- Windows local-first workspace. Rust stable MSVC 1.98.1, Node.js 26.7.0,
  npm 11.19.0, Git 2.55.0.windows.3 were observed.
- The local machine had limited disk space. The release build used the hosted
  path described in the [packaging decision](../adr/0003-native-packaging.md).
