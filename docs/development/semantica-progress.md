# Semantica delivery ledger

This record covers the December 2026 baseline and the Assurance II candidate.
The table preserves the holds and retries recorded during review. See the
[Assurance II acceptance record](v1.4.1-acceptance.md) for the subsequent
distribution decision and the [roadmap](semantica-roadmap.md) for later work.

## 2026-12-17 baseline

- PASS · Clean main, origin HEAD and peeled v1.4.0 at c65e31eb0fe7d599bb40ee8157194c6c5fc5b6d4. GitHub Latest returned [Spectrum](https://github.com/styayur/glyphibe/releases/tag/v1.4.0), draft and prerelease false. [Main CI](https://github.com/styayur/glyphibe/actions/runs/49817528965) and [distribution verification](https://github.com/styayur/glyphibe/actions/runs/49819637744) succeeded after [#65](https://github.com/styayur/glyphibe/pull/65).
- PASS · Downloaded all ten public files into a new directory. The repository verifier checked the nine payloads, provenance and archive contents and executed the downloaded CLI offline. The published independent packaging anchors matched SHA256SUMS ca37568151a310e668f01c0d658166cea68ad8811dbfff2c29d04c84831b4ee9 and CLI 0b139d98f84eef1c2eca77871cc4fa531a82e940bc8024b18869a19d82f23a81. Installer 9304af4f178ededa9effa91905054d2a488ff3b0579b57e858d0dd90c0ad624d supersedes the candidate in the [matrix](v1.4.0-acceptance.md). The release notes record a later local network pass after quota recovery.
- FAILED · [Dependabot desktop job](https://github.com/styayur/glyphibe/actions/runs/49817823419) looked up two aliases as real packages. Open work at baseline comprised dependency PRs #60 through #64, with no separate open issues. No unrelated PR was merged.

## Assurance II candidate

| Gate | Status | Evidence and limits |
| --- | --- | --- |
| Runtime changes | PASS | Rust workspace tests and Clippy on Windows GNU, format, release WASM smoke, indexed and source-only CLI MCP smoke. MSVC host probe failed without link.exe. Initial parallel GNU Clippy failed under memory pressure, two-job retry passed. |
| Repeated Spectrum | PASS | [96 pairs](../benchmarks/assurance-141-query.json) from [alternating queries](../../scripts/assurance-pairs.mjs) compare the published kernel with the candidate. Complete reports matched including after session replacement. The immutable snapshot owns a lazy adjacency index and releases it with the graph. No changes to serialized graphs or existing query parameters. |
| Credential races | PASS | Real Chromium with synthetic API responses. Delayed 401, current 401, 403, 404, 429, missing visibility, forget during validation and stale private writes after account change. Visible private files skip persistent cache operations. |
| Real private repositories | BLOCKED | No separately authorized test identities. Do not reuse developer credentials. |
| Accessibility sample | PASS | Tab, Enter, Space, Escape focus restoration, Chinese and English state, 280 CSS pixels at 200% text, long path and code, five palette colors on each theme. |
| Screen reader, full accessibility, signing and human comprehension | NOT_VERIFIED | No participant or signature claim. Windows remains unsigned. |
| Extension engineering | PASS | Typecheck, lint, 53 unit tests, production build and two targeted Chromium tests. |
| Dependency inventory | PASS | [Hosted generation](https://github.com/styayur/glyphibe/actions/runs/49970581501), 789 identities and six successful audit records. Local notice checks and 20 Python tests passed. Native compiler 7.0.2 is isolated from ESLint's 6.0.3. The alias wrapper is removed. |
| Next scheduled Dependabot run | NOT_VERIFIED | The locked dependency tree no longer installs either alias. |
| Desktop | PASS | Typecheck, lint, build, security backport tests and audit, 24 unit tests, nine Playwright checks on a real CLI export on retry. Initial isolated copy omitted the knowledge registry. Restored the original file. Initial Galaxy click missed under concurrent load, eight other checks passed. Retried all nine unchanged. |
| Chromium | PASS | 25 flows including real GitHub selection, Turbo navigation, narrow themes and 129 range requests. Six conditional tests skipped. |
| Local anonymous API retrieval and repository cancel/retry | FAILED | Both additional online scenarios hit the anonymous GitHub rate limit. Recheck on a fresh quota and record hosted results separately. |
| Performance | NOT_VERIFIED | [Matched observations](../benchmarks/assurance-141.md) confirm lower repeated query costs but retain a 2.60 second opening and working-set growth. No universal latency or leak claim. |
| Public API retry | PASS | Unchanged network tests on Windows after quota renewal. Cancel and resume took 18.9 s for the scenario. Retrieval took 2,521 ms for 50,660 bytes at a1b29906eb, with 0.2 ms decoding. |
| Linux narrow layout | FAILED | First test used innerWidth and reported −4 px. Switching to clientWidth revealed 11 px of real overflow on both Linux runs. At 240 px on Windows the original header overflowed by 21 px and left no width for the path. |
| Narrow header retry on Windows | PASS | Move the path to its own grid row at narrow container widths. Check zero horizontal overflow, path visibility and the complete settings button at 280, 265, 240 and 220 px with 200% type. A one-pixel negative control must trigger the detector. Linux recheck pending. |
| Earlier installer rehearsal | PASS | [Windows job](https://github.com/styayur/glyphibe/actions/runs/49972329181) for test merge a34ab6e with the same Git tree as c032c56. Installer 67f4333a862c4e4c4261f28df9e1f41568034c33b595bbd08f9ac2b11a537d2c. Verified outer digest, eight assets and CLI. Installed public 1.4.0, upgraded, uninstalled, reinstalled, uninstalled. Verified binaries and 445 notices at each install. Both WebView2 runs selected the Python fixture, switched Dense, Frontier, Cluster and Galaxy, opened source, exercised lessons, themes, orbit, close and reopen. [Real screenshot](../images/assurance-ii/frontier-source.png). Applies only to this unsigned installer. |
| Protected merge, lifecycle, tag and release | BLOCKED | [PR #68](https://github.com/styayur/glyphibe/pull/68) integrated the CI pin from #66. Require head-bound checks and portfolio review before merge, plus native verification on the matching installer. |

Local checks used Windows x64, GNU Rust 1.100.1, Node 24.24.0 and Chromium 159.0.8154.6. Browser runs used a separate build directory with the same frontend sources and local release WASM. The anonymous quota failures are separate from the synthetic authorization tests. The public baseline verification predates #66.

## Subsequent stages

At this checkpoint, Intuition and Semantica were BLOCKED on their predecessors. Retain the five reading scales and compatibility gates in the roadmap.
