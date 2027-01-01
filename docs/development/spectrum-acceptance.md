# Spectrum acceptance · 2026-12-16

**Initial development build.** The [v1.4.0 verification ledger](v1.4.0-acceptance.md) records subsequent fixes, reruns and release gates. This document preserves the first run and its failures. Start from the
[Lucidity closeout](v1.3.4-lucidity-closeout.md) and [handover](spectrum-handover.md).
Release v1.3.4 is 2e4ab2a24eae6a79a1d0c1eb84e3dea235f79df3. Branch base
d2e818a adds the closeout. [Questions and source key](spectrum-plan.md)
landed in a660354 before the resolver. See [research](../research/spectrum.md),
[usage](../user-guide/spectrum.md) and [performance](../benchmarks/spectrum.md).

## Decision matrix

PASS applies only to the observation in its row. PARTIAL, OPEN, FAILED,
NOT_VERIFIED and NOT_EXECUTED do not satisfy a gate.

| Gate | Result | Evidence and boundary |
| --- | --- | --- |
| S0 · named binding | PASS on declared cases | fcb6071 and 4b28edd. Python package forwarding, Rust pub use and JS, TS, TSX named exports preserve the use and declaration spans. Adding a competing module removes the call and produces an unresolved import in each language. [Parser tests](../../crates/glyphibe-parser/src/tests.rs) also cover callbacks, shadowing, type-only imports and cycles. TOML remains data. |
| S0 · determinism and transports | PASS on sampled inputs | e7eca8b and caa1bad. [Script](../../scripts/spectrum-check.mjs) compares the CLI, MCP over stdio in both JSON forms and repeated WASM calls. [17 sets and 25 requests](../benchmarks/spectrum-parity.json) include ambiguity for each language, a dynamic receiver, two hop limits and a real creation patch. No compiler-level resolution claim. |
| S1 · bounded impact | PASS on declared cases | c567168. Leaf read has step at one hop and start at two. One hop discloses truncation. A dynamic receiver has a diagnostic and no call edge. A two-file size-limited test admits one file and reports the omission. Calls, references and imports remain distinct. Call paths exclude non-call links. An empty result leaves other users unknown. |
| S2 · responsibility and paths | PARTIAL | Cases below verify caller direction, configuration access and citations against source. The output can miss the transformation inside a call. It prioritizes one example operation and three definitions per file. A route is one of up to eight bounded examples. Independent participant or third-party quality labels are unavailable. |
| S3 · patch and proposed tests | PASS on supported subset | c567168 and caa1bad. Real single-file creation plus synthetic change, rename, deletion, unsafe names, malformed hunk and omitted files. [Patch parser](../../crates/glyphibe-core/src/spectrum/patch.rs) reads input only. Deleted declarations, stale post-images and multi-version matching remain unknown. |
| S3 · context handoff | PASS for preview and intercepted copy | e5719aa and 88d99fe. [UI test](../../apps/extension/tests/e2e/spectrum.spec.ts) checks the citation destination, incomplete tree, omitted decoy, absence of a removed patch marker and equality of preview and clipboard argument. A first read raced the deferred preview. Waiting for its actual value fixed the test, followed by three successful runs. OS clipboard round-trip and external agent execution NOT_EXECUTED. |
| S4 · native Chrome | PASS for the flows below | Installed Chrome, native toolbar and verified SIDE_PANEL. Five reading scales, source highlight and a controlled two-file repository. [Dimensions](../benchmarks/spectrum-native.json) and images below. |
| S4 · public service | FAILED | Fresh public retrieval and live repository recovery hit the anonymous quota before and after reset. The separate exhausted-quota and controlled recovery checks passed. |
| S4 · responsiveness and memory | OPEN | [Paired samples, stage probe and residency](../benchmarks/spectrum.md). Faster repeat Python first display. Slower TOML and line-to-block tails. Slightly higher retained heap. No attribution of the full Lucidity regression. |
| Compatibility | PASS for tested clients | Existing range, presentation and MCP smoke checks, Rust workspace and desktop import tests passed. Public addition approval remains pending. |
| Private repository and credentials | NOT_EXECUTED | No authorized test credential or private repository. Three account-dependent browser checks skipped. |
| Human comprehension and complete accessibility | NOT_VERIFIED | No participant study, learning gain, full keyboard or screen reader audit or WCAG certification. |
| Portfolio and candidate | OPEN | R4 local classification. No hosted PR head, evidence gate, independent approval of the additive public interfaces or candidate version decision. |
| Stable | NOT_EXECUTED | No tag, publication, signature, installer validation, independent downloaded-asset comparison or public distribution runtime evidence for Spectrum. |

## Source review

The implementing agent wrote the initial key from fixed source blobs, separately
from the implementation. The engine-internal CodeForge check, real patch and
already existing Skimmer tests extend that key. The latter assertions are
upstream evidence of intended test cases. No analyzed code was run. These are
small admitted slices, sometimes with a different analysis root. They provide
no repository-wide precision or recall estimate.

| Question | Observed answer | Quality check |
| --- | --- | --- |
| What uses the clamp helper? | [controlSettings.ts L39 and L59](https://github.com/styayur/Skimmer-Scraper/blob/93b95ed48bebedaa9684007ce58ba66b24b283a5/src/flight/controlSettings.ts#L39-L59) call [math.ts L13](https://github.com/styayur/Skimmer-Scraper/blob/93b95ed48bebedaa9684007ce58ba66b24b283a5/src/core/math.ts#L13). A possible route is loadControls → normalizeControls → numeric → clamp. | Both uses are correct. The short lead mentions numeric. The second relation exposes shapeAxis, but understanding its scaling and sign requires opening the cited line. No flight outcome follows. |
| Which checks are relevant after adding math.ts? | The [creation commit](https://github.com/styayur/Skimmer-Scraper/commit/a05b8f24cf75f668ab3f5bcc5d53cff20bbedd67) supplies a 42-line addition. Both indexed blobs match the later pin. A proposed check names shapeAxis. Adding [controls-shield.test.ts](https://github.com/styayur/Skimmer-Scraper/blob/93b95ed48bebedaa9684007ce58ba66b24b283a5/tests/unit/controls-shield.test.ts#L28-L34) brings that test file into the affected set. | Calls at L29–31 and L32 agree with existing dead-zone, invalid-input and normalization examples. Suggested inputs are generic. They do not establish which tests pass or that coverage is sufficient. |
| Where does the database setting come from? | [database.py L59](https://github.com/styayur/calligra/blob/d32f93fc96e710c6f4b7dcf4924dc49239dd26d6/apps/api/app/database.py#L59) accesses database_url on the return from [get_settings L57](https://github.com/styayur/calligra/blob/d32f93fc96e710c6f4b7dcf4924dc49239dd26d6/apps/api/app/config.py#L57). The same function is called at cli.py L31, L133 and L154. | The field access explains a concrete use. The actual URL, environment, successful connection and deployment effects are unknown. Root is apps/api. |
| Does the engine invoke its parser? | [builtin.rs L43](https://github.com/styayur/codeforge-engine/blob/9c04c556fea242d70f41719d7bcf816c181525c9/crates/codeforge-engines/src/builtin.rs#L43) calls [language.rs L51](https://github.com/styayur/codeforge-engine/blob/9c04c556fea242d70f41719d7bcf816c181525c9/crates/codeforge-engines/src/language.rs#L51). Example path transformations_from_source → analyze_source → parse. | Correct for the engines source root. In a separate two-crate slice without manifests, CLI calls at L569, L1390 and L1535 cannot be attributed to diagnostics_to_sarif in protocol. A local protocol test route is present. The external target and FleetOperation alias remain unverified. |

### Does the answer survive more context?

The [wider-directory probe](../benchmarks/spectrum-selected.json) independently
repeated the target queries with five CodeForge engine files, 47 Calligra
files and 180 Skimmer files.
The expected caller sites remained visible. The CodeForge example still
points to parse. With more imports available, Calligra's file-level
example becomes create_schema calling migrate. Selecting L59 recovers
the database_url access. In Skimmer the first bounded path now starts at
perception. Selecting L59 correctly reports shapeAxis calling clamp.
This is a limit of the example selection. A reader seeking a particular
feature should use its location. Neither the first path nor the first
operation establishes which one matters most.

## Native Chrome review

Windows x64 Chrome 159.0.8154.58, isolated unsigned development installation
through Load unpacked and the Windows folder picker. Invoked the pinned
extension action via Windows UI Automation. Verified an extension SIDE_PANEL
context with chrome.runtime.getContexts and attached to that target via CDP.
A mouse double click selected calculate on the [live public Python page](https://github.com/styayur/glyphibe/blob/a1b29906eb982469aece24e00ffbfce087b1758b/tests/fixtures/python/main.py#L4).
Used DOM clicks for scale changes and the source control, observing source
highlighting on GitHub. Chinese dark theme, 360 × 855 CSS pixels, no
horizontal overflow. The first explanation started at y=166.23 for each scale.

| Capture | Meaning checked |
| --- | --- |
| [Word](../images/spectrum/token.png) | The selected occurrence names a function. |
| [Line](../images/spectrum/line.png) | Declares calculate with a typed value parameter. |
| [Block](../images/spectrum/block.png) | Shows the sign check, double(value) and zero as possible results. |
| [File](../images/spectrum/file.png) | Starts with concrete declarations, with links to inspect definitions. |
| [Architecture](../images/spectrum/architecture.png) | Leads with the helpers import and warns that the reverse direction requires evidence. Settings remain under ⓘ. |
| [Expanded repository](../images/spectrum/spectrum.png) | Two public pinned files, first explanation y=201.14, partial coverage visible, three local relations before expansion. |
| [Review](../images/spectrum/review.png) | Scrolled 417 px to inspect a synthetic one-line replacement at math.ts L13. Shows a possible route and two caller checks. |

The last two captures use the live Skimmer page with controlled worker
metadata, truncated tree and raw responses from the two public blobs. This
isolates missing-index behavior. It provides no evidence of full live API
retrieval. The real creation patch above was tested through the three
programmatic interfaces. Earlier count-first and stale-expansion presentations
were revised before the final capture.

## Compatibility, environment and reproduction

The [design](../research/spectrum.md) documents the additive CLI command,
MCP tool, graph/spectrum dispatch and Graph::spectrum method. No change to
manifest, permissions, dependency versions, graph schema, anchor identity or
existing public struct fields. Reanalyze for parser-13. An early MCP check
caught changed import evidence. The final graph retains observed import
syntax and distinguishes inferred targets in the report. An existing
learning check caught a missing reverse-dependency caveat. Both now pass.

Tested application sources at e5719aa3c0efe1d75e5105e51f96d56b54ccc36b.
After test additions and trimming a trailing blank line in Spectrum.tsx,
rebuilding at 88d99fe produced 12 byte-identical runtime files. The local
archive includes LICENSE and THIRD_PARTY_NOTICES. All 14 files matched the
native installation directory, ZIP integrity checked. The manifest keeps
1.3.4 for development. Do not distribute it as a Lucidity asset.

- Development ZIP SHA-256 `6cba8ef46eeef69b19d524c1ad96d8a7b88245eac9e84a2f1345f767de1f8e1a`
- WASM SHA-256 `111cfd51595e5a7e75d5286eebbc92bbb5083c256ff42d8d9f467baac42695ce`

Windows x64, Rust 1.100.1 stable GNU, Node 24.24.0, npm 11.21.3.
The MSVC linker was unavailable. Native builds used
`x86_64-pc-windows-gnu`. The desktop linker warned about multiple
non-default resource manifests. The tests ran. This leaves MSVC and
installed desktop behavior unverified. WASM used Clang and llvm-ar with
tree-sitter's WASM includes. Packaging used SEVEN_ZIP pointing to 7z.exe.

```sh
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cargo build -p glyphibe-cli
cargo build --release --target wasm32-unknown-unknown -p glyphibe-browser
npm ci --prefix apps/desktop
npm test --prefix apps/desktop
npm run build --prefix apps/desktop
npm run typecheck --prefix apps/desktop
npm run lint --prefix apps/desktop
npm run test:e2e --prefix apps/desktop
npm ci --prefix apps/extension
npm run build --prefix apps/extension
npm run package --prefix apps/extension
npm run typecheck --prefix apps/extension
npm run lint --prefix apps/extension
npm test --prefix apps/extension
node scripts/wasm-smoke.mjs
node scripts/mcp-smoke.mjs
node scripts/mcp-smoke.mjs --source-only
node scripts/spectrum-check.mjs
node scripts/spectrum-budget.mjs
node scripts/spectrum-roots.mjs
```

Set GLYPHIBE_BIN and GLYPHIBE_PARITY_CLI to the built CLI. The cross-project
script reads the three public sibling clones at their pins using Git outside
the analyzer. Use `--generic` without clones. The [budget check](../benchmarks/spectrum-budget.json)
verifies truncation at 64 upstream edges, eight paths and 300 admitted files.
The workspace passed with five opt-in cases ignored. The [four manual timings](../benchmarks/spectrum-kernel.txt)
subsequently ran in release mode. The opt-in knowledge import remains unexecuted.
Desktop checks used GLYPHIBE_TEST_GRAPH exported from tests/fixtures as
in [CI](../../.github/workflows/ci.yml). A first search clicked a level-six
expression containing add. Selecting the exact function, kind and source
position preserved the level-five assertion. All nine browser cases then
passed. Vite warned about chunk size. Desktop unit and extension unit runs
passed with 24 and 53 tests respectively.

## Public service run history

The packaged Chromium suite used GLYPHIBE_EXTENSION pointing at the unpacked
archive, GLYPHIBE_BROWSER_CHANNEL=chromium and GLYPHIBE_E2E_HEADLESS=1.
The first run had 23 passes, five skips and two failures. A fresh public
source measurement and the repository cancellation/resume test both hit
the anonymous GitHub quota. An immediate retry still failed. The exhausted
quota check passed separately and the paired comparisons ran separately.
Three real-account checks remain unexecuted.

At 13:23:50 UTC on 2026-12-16, after the reported 13:23:20 UTC reset,
Chromium still observed zero remaining requests with the reset advanced to
14:23:20 UTC. Re-ran both checks against the same unpacked bytes, without
credentials. With GLYPHIBE_NETWORK_PERF=1, retrieval.spec.ts returned
“GitHub API rate limit reached” and produced no fresh transfer measurement.
With GLYPHIBE_REPO_E2E=1, the repository-wide analysis case in lens.spec.ts
cancelled and retried, then displayed a rate-limit alert and Retry instead
of the expected helpers.py row. No successful live recovery was observed.

An additional [controlled case](../../apps/extension/tests/e2e/spectrum.spec.ts)
paused the first tree request, confirmed cancellation with no stale report,
retried, and recovered the alias-backed operation and truncated-tree warning.
Both controlled cases passed on the packaged bytes. This isolates local UI
recovery from the two failed network checks.

## Release decision

Local portfolio classification uses portfolio-governance revision
0810ed6595aa79520f9ecee8fbe3da05ab579baa against d2e818a. Large scope
and public interfaces require review. A local comparison cannot establish
the hosted evidence gate at a PR head. Retain the open items above before
any candidate decision. Stable requires separately verified assets and
actual runtime evidence against those distributed bytes.
