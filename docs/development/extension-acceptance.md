# Extension acceptance record

## v1.3.2 Performance

Observed on 2026-12-11 from the `performance/v1.3.2` working tree, using the
rebuilt `apps/extension/dist` and Playwright's bundled Chromium against the live
GitHub fixture. The WASM kernel was built with Rust 1.100.1, the GNU host
toolchain, LLVM clang and the `tree-sitter-language` WASM headers. Branded Chrome
and the native side panel remain unexecuted.

| Check | Command | Result |
| --- | --- | --- |
| WASM kernel smoke | `node scripts/wasm-smoke.mjs` | Passed 20 checks, including learning calls and the bounded projection |
| Browser/native parity | `cargo test -p glyphibe-browser --test parity` | Passed (pipeline-level comparison) |
| TypeScript / ESLint | `npm run typecheck`, `npm run lint` | Passed |
| Unit tests | `npm test` | 5 files, 34 tests passed: graph 4, cache 6, security 4, content selection 9, stream 11 |
| Build | `GLYPHIBE_WASM=… node scripts/build.mjs` | Passed; packaged `kernel.wasm` 6,727,749 bytes |
| Package | PowerShell `Compress-Archive` from `dist` plus LICENSE and THIRD_PARTY_NOTICES | `Glyphibe-1.3.2-chrome-extension.zip`, 1,390,250 bytes, 14 files, SHA-256 `afdd058301dac58cbed49b1f55e7c53bd05bc0c297cb1aaab782152c367dbbcf`; `package.mjs` could not run because 7-Zip was not at its default path |
| Live E2E | `npm run test:e2e` | 5 passed, 6 skipped, 0 failed: token→line→block→token, `#L4-L7` line-range prefill and automatic range analysis, Source highlight, Structure/Trace/Learn, Turbo navigation, offline retry, Settings shows `Glyphibe 1.3.2` |
| Browser performance | `GLYPHIBE_PERF_E2E=1 … -g "records panel"` | 5 runs: shell p50 57 ms / p95 119 ms, analysis p50 67 ms / p95 80 ms, retarget p50 98 ms / p95 101 ms |
| Gated repository E2E | `GLYPHIBE_REPO_E2E=1 … -g repository-wide` | **FAILED / NOT_VERIFIED**: cancel now aborts the download and retry fetches once, but the 300-file vendored repository stalls in the WASM graph summary for over five minutes; see [v1.3.2-acceptance.md](v1.3.2-acceptance.md) |
| Token / private / quota E2E | same | Skipped: no `GLYPHIBE_TEST_PAT` or `GLYPHIBE_PRIVATE_REPO` |

## v1.3.1 Assurance

Observed on 2026-12-11 from branch `assurance/v1.3.1` (version 1.3.1), using the
rebuilt packaged `apps/extension/dist` and Playwright Chromium 159 against the
live GitHub fixture. The WASM kernel was built with Rust 1.98.1, the GNU host
toolchain and LLVM clang. Branded Chrome and the native side panel remain
unexecuted.

| Check | Command | Result |
| --- | --- | --- |
| WASM kernel smoke | `node scripts/wasm-smoke.mjs` | Passed 24 checks, including learning calls and the bounded projection |
| TypeScript / ESLint | `npm run typecheck`, `npm run lint` | Passed |
| Unit tests | `npm test` | 4 files, 22 tests passed: graph 4, cache 6, security 4, content selection 8 |
| Build | `GLYPHIBE_WASM=… npm run build` | Passed; side panel 706.7 kB, `kernel.wasm` 6,468,691 bytes |
| Package | `SEVEN_ZIP=… npm run package` | `Glyphibe-1.3.1-chrome-extension.zip`, 1,213,561 bytes, 14 files; manifest at root plus LICENSE and THIRD_PARTY_NOTICES; SHA-256 `0fb9d27f0f537217ee0c86e9c8279984a49dc5c3ba544ae8fbce0f9737c0bab3` |
| Live E2E | `npm run test:e2e` (headed) | 4 passed, 6 skipped, 0 failed in 23.4 s: token→line→block→token, Source highlight, Structure/Trace/Learn, Turbo navigation, offline retry, Settings shows `Glyphibe 1.3.1` |
| Gated E2E | same | Skipped: repository cancel/resume, token mode, private denial, authorized private repository, exhausted quota, performance sampling |
| Browser performance | `GLYPHIBE_PERF_E2E=1 … -g "records panel"` | 5 runs: shell p50 60 ms, analysis p50 76 ms, retarget p50 100 ms |
| Branded Chrome probe | `GLYPHIBE_BROWSER_CHANNEL=chrome … -g "settings expose"` | Failed after 30 s: Chrome 159 started no extension service worker from `--load-extension` |
| Native side panel | manual | `NOT_EXECUTED`; checklist in [chrome-native-validation.md](chrome-native-validation.md) |

The v1.3.0 screenshots were not recaptured for 1.3.1; the images in
`docs/images/extension-*.png` remain v1.3.0 captures.

## v1.3.0 Lexis

Observed on 2026-12-11 from the working tree based on `723cc02`, using the
packaged `apps/extension/dist` and Playwright's bundled Chromium 159 against the
live GitHub fixture. Branded Chrome and the native side-panel surface remain
unexecuted; the panel document is opened as a tab. The WASM build used Rust
1.98.1 with the GNU host toolchain and LLVM 18.1.8 clang targeting
`wasm32-wasip1` against wasi-sysroot 34. Commands and outcomes below are copied
from the actual runs, and `NOT_EXECUTED` is not a pass.

Test fixture: `https://github.com/styayur/glyphibe/blob/main/tests/fixtures/python/main.py`
at `main` (the project's original MPL-2.0 fixture).

| Check | Command | Result |
| --- | --- | --- |
| WASM kernel smoke | `node scripts/wasm-smoke.mjs` | Passed 24 checks: graph, schema, search, cycles, learning capabilities, token anchor resolving `calculate`, D3 explanation with snapshot citation, related objects, block anchor, bounded file zoom-out, observed-only evidence, reset |
| Browser/native parity | `cargo test -p glyphibe-browser --test parity` | Passed in the workspace run; documented Louvain exclusions unchanged |
| TypeScript | `npm run typecheck` | Passed |
| ESLint | `npm run lint` | Passed |
| Unit tests | `npm test` | 2 files, 8 tests passed (graph projection and UTF-16 content-selection mapping including emoji, multiline and partial renders) |
| Build | `npm run build` | Passed; side panel 705.5 kB, WASM 6,467,012 bytes after the serde security update |
| Package | `SEVEN_ZIP=… npm run package` | `Glyphibe-1.3.0-chrome-extension.zip`, 1,212,199 bytes, 14 files; manifest at root plus LICENSE and THIRD_PARTY_NOTICES; SHA-256 `251e2f61a6d072be18376c74a60f706ed3ef2458d5001280b54bf8e79d7f15ef` |
| Live token learning | Playwright `explains a selected function…` | Passed (7.9 s): exact `calculate` selection on line 4, token heading, source highlight, depth switch, Structure → factorial, Explain retarget, Trace, Learn |
| Turbo navigation | `tracks client-side navigation without a reload` | Passed (3.7 s): tree → blob without a document reload |
| Offline retry | `offline repository fetch reports a retryable failure` | Passed (4.0 s): offline repository request reports "could not be reached" with a Retry button |
| Packaged version | `settings expose the packaged version` | Passed (0.8 s): Settings shows `Glyphibe 1.3.0` |
| Full local E2E | `npm run test:e2e` | 4 passed, 6 skipped, 0 failed in 20.5 s on the final build; the six gated tests require API quota, a real token, an authorized private repository, or timing instrumentation |
| Screenshots | `node scripts/capture.mjs` | Captured `docs/images/extension-explain.png`, `extension-block.png`, `extension-structure.png` and `extension-github.png` from the packaged extension on the live fixture; the block capture switches to the Block scale and shows `function calculate` |

The full suite was run against the final rebuilt WASM and `dist`. One earlier run
hit a transient GitHub page-load failure before the fixture rendered; the rerun
and the targeted rerun passed. The recorded result above is the final run.

### v1.3.0 NOT_EXECUTED

- Manual install through `chrome://extensions` in branded Google Chrome and the
  native side panel. Automation uses the panel document as a tab in bundled
  Chromium.
- Token mode with a real fine-grained read-only token, private repository denial
  and authorized fetch, account switching, revoked/expired tokens and
  cross-account cache isolation. Only code review and unit-level coverage exist.
- Repository-wide cancel/resume, exhausted anonymous quota, and measured browser
  panel/analysis/retarget timings; the corresponding tests remain gated or
  skipped.
- Native copy, link navigation, line-number operations and scroll preservation on
  a live page; partial/truncated page behavior beyond unit-level DOM mapping.
- Hostile DOM fuzzing, idle CPU/memory profiling and long-run stability.
- Extension install/upgrade/reinstall lifecycle. The [desktop record](v1.3.0-acceptance.md)
  covers a scripted silent fresh install, launch and uninstall, but
  upgrade, disable and reinstall were not exercised.

### v1.3.0 publication verification

Hosted CI run 48716469818 passed every job on `1d245c2`, including the
browser-extension job (WASM build with wasi-sdk, parity, typecheck, lint,
Vitest and Playwright). Release v1.3.0 was published as Stable, and all ten
assets were re-downloaded into an empty directory: the trusted `SHA256SUMS`
hash and all nine checksum records matched, and the extension zip again
reported 1,212,199 bytes and SHA-256
`251e2f61a6d072be18376c74a60f706ed3ef2458d5001280b54bf8e79d7f15ef`.
`verify_release_assets.py --run-cli` passed against the downloaded set. The
extension zip was packaged on Windows, so its `THIRD_PARTY_NOTICES` carries
CRLF line endings; after newline normalization it is identical to the reviewed
source file, and the assembler recorded `legal_comparison: lf-normalized`.

## v1.2.0

This section covers the packaged `apps/extension/dist` built from source
version 1.2.0 and exercised on 2026-12-06. Commands, outcomes and limitations are
copied from the actual runs. Empty or `NOT_EXECUTED` cells are not passes.

### Environment

- Windows 10.0.26300 x64, Git Bash, Node.js 26.7.0, npm 11.19.0.
- Rust 1.98.1 stable; wasi-sdk 34.0; `wasm32-unknown-unknown`.
- Playwright 1.65.2 with its bundled Chromium (159). Branded Chrome 137+ removes
  `--load-extension`, so automated extension runs use the bundled Chromium
  engine. Manual install in Chrome is a separate, unexecuted check.
- Anonymous GitHub API quota was exhausted during part of the session. File
  scope uses the rendered page source and needs no API call; repository scope
  was gated until the quota reset.
- Test fixture: `https://github.com/styayur/glyphibe/blob/main/tests/fixtures/python/main.py`
  at `main` (the project's original MPL-2.0 fixture).

### Executed checks

| Check | Command | Result |
| --- | --- | --- |
| WASM kernel smoke | `node scripts/wasm-smoke.mjs <wasm>` | Passed: schema 1, Python listed, two files, graph nodes/edges, calculate explanation, search, neighbors, cycles, call edges, summary strips evidence, reset |
| Browser/native parity | `cargo test -p glyphibe-browser --test parity` | Passed: portable `analyze_sources` graph equals native filesystem graph on the Python fixture after excluding non-deterministic Louvain cluster memberships |
| TypeScript | `npm run typecheck` | Passed |
| ESLint | `npm run lint` | Passed |
| Unit tests | `npm test` | 1 file, 4 tests passed (edge indexing, node resolution, deterministic projection, cluster projection) |
| Build | `npm run build` | Passed; 696.4 kB side panel, WASM 5,913,274 bytes |
| Package | `npm run package` | `Glyphibe-1.2.0-chrome-extension.zip` with manifest at root plus LICENSE and THIRD_PARTY_NOTICES |
| Function Lens | Playwright `explains a selected function...` | Passed (3.9 s on the post-fix re-run, 12.5 s on the first cold run): calculate selected from lines 4–7, source highlight, depth switch, Structure → factorial, Explain retarget, Trace, Learn |
| Turbo navigation | `tracks client-side navigation without a reload` | Passed (3.5 s): tree → blob without document reload |
| Offline retry | `offline repository fetch reports a retryable failure` | Passed (3.4 s): offline repository request surfaces "could not be reached" and a Retry button |
| Packaged version | `settings expose the packaged version` | Passed (1.0 s): Settings shows `Glyphibe 1.2.0` |
| Rate-limit handling | `exhausted anonymous quota surfaces the rate-limit error` | Passed while the anonymous quota was exhausted: repository analysis reported the rate-limit error |
| Screenshots | `node scripts/capture.mjs` | Captured `docs/images/extension-explain.png`, `extension-structure.png`, `extension-github.png` from the packaged extension on the real page |

Hosted CI on the merged tree `a566fd4` passed the browser-extension job
(run [47645852094](https://github.com/styayur/glyphibe/actions/runs/47645852094/job/146070523456)):
WASM build with wasi-sdk 34, browser/native parity, extension typecheck, lint,
Vitest, esbuild and the four Playwright E2E tests under Xvfb. The packaged
release zip `Glyphibe-1.2.0-chrome-extension.zip` (1,042,637 bytes, SHA-256
`afb0706f…d198165`) was re-downloaded from Release v1.2.0 and matched the local
checksum.

Post-fix re-run on 2026-12-06 at 19:31 local after rebuilding the WASM and
`dist`: 4 passed, 5 skipped (repository scope, token mode, private denial,
private fetch and rate-limit gating, all enabled only by environment
variables). CI executes the same four un-gated tests on ubuntu-latest under
Xvfb.


### Repository scope

`repository-wide analysis runs, cancels and resumes` requires API quota and is
gated by `GLYPHIBE_REPO_E2E=1`. It opens the file, selects `calculate`, clicks
**Analyze the whole repository**, cancels, checks the cancelled toast, retries,
waits for the graph and verifies `helpers.py` in Structure.

Attempt on 2026-12-06 18:12 local, after the quota reset: the test reached the
panel's `GitHub API rate limit reached` error state instead of a graph, because
the 60-request anonymous quota for the runner IP was consumed before and during
the run (the GitHub page load also consumes it). The failure is environmental,
not a graph result. Outcome: **NOT_VERIFIED** for repository scope; re-run with
available anonymous quota in the v1.2.0 test environment:
`GLYPHIBE_REPO_E2E=1 npx playwright test tests/e2e/lens.spec.ts --grep repository-wide`.

File-scope analysis does not use the API and is unaffected.

### NOT_EXECUTED

These checks could not be performed with the available credentials or device
automation. They are not failures and not passes.

- Manual install through `chrome://extensions` in branded Google Chrome and the
  native side-panel surface. Automated runs use the panel document opened as a
  tab in Playwright Chromium.
- Token mode against a real token (`GLYPHIBE_TEST_PAT` was not supplied).
- Private repository denial and authorized private fetch
  (`GLYPHIBE_PRIVATE_REPO` and `GLYPHIBE_TEST_PAT` were not supplied).
- Account switching, revoked/expired token behaviour and cross-account cache
  isolation with real accounts. The code path is covered by unit-level review
  and the purge-on-change logic, not by an executed credential test.
- Extension install, upgrade, disable and reinstall lifecycle.
- Malicious repository inputs against the extension (hostile file names,
  enormous trees, adversarial HTML). Native boundary tests cover the shared
  parser and path handling; the extension's DOM reader is not fuzzed.
- Firefox, Edge, Safari and Chrome Web Store distribution.

### Known limitations found during acceptance

- GitHub's selection object can report empty text for a range created inside
  code rows even though the range itself contains the selected lines. The first
  CI E2E run fell back to file scope because `Selection.toString()` returned
  `""` while `Range.toString()` returned `calculate`. The content script and the
  E2E selector now read the range text; the re-run above exercises that path.
- Branded Chrome cannot be automated with `--load-extension` since Chrome 137;
  the same bundled Chromium engine is used instead.
- GitHub's line DOM is not a stable API. The content script supports the current
  `.react-line-numbers`/`.react-code-lines` layout and discloses partial reads.
- File scope reads the rendered page source; lines outside the rendered window or
  virtualized content can be partial, which the panel reports.
- A dedicated Worker is terminated to cancel; a new analysis reloads the WASM
  and does not reuse in-memory state.
