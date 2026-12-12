# Lucidity on Windows desktop

The Windows exercise used installed WebView2, the Tauri executable, the native file chooser and a copy of the [public Python fixture](../../tests/fixtures/python). The automation checked the executable hash, the WebView2 child process and the isolated profile before interacting with each application window. The sample and the profile stayed separate from other installations.

## Frontier regression

**FAILED in Focus.** Opening the [official v1.3.3 portable build](https://github.com/styayur/glyphibe/releases/download/v1.3.3/Glyphibe-1.3.3-windows-x64-portable.zip), choosing Dense, searching for the function `floor` and switching to Frontier reproduced the [reported overlap](v1.3.3-acceptance.md). At 1440 × 908 CSS px the [two markers](../images/lucidity/focus/desktop-frontier-source.png) were about 780 and 390 px across. They extended behind the controls and the selected marker ran off the bottom of the window. The status still counted both nodes as visible. The portable ZIP SHA-256 was `c3ca47ec4a1a44629897b1355353e8543f67e5db36642523d6d2d441044b73ac`.

The [browser framing test](../../apps/desktop/tests/e2e/framing.spec.ts) failed twice on an exported fixture. The [2D renderer](../../apps/desktop/src/GraphCanvas.tsx) now sizes nodes and edges in screen units. The initial change exposed an additional issue with small node fills. Sigma masks the lowest alpha bit when packing colors. Compensating for this in the renderer restored the opaque fills. All nine browser tests then passed on the exported graph with the original exact RGB assertions and samples. The desktop unit suite passed 24 tests.

## First hosted PR candidate · VERIFIED_LOCALLY

[PR #58](https://github.com/styayur/glyphibe/pull/58) had head `2fcea5cd44a02e14a01795e8b9bdbab64b7c8362` when [Windows CI](https://github.com/styayur/glyphibe/actions/runs/48951682275) built the test merge `e27108ccb78ee99135c8171a9261fa7e46c4555f`. These results apply to that candidate. The release installer requires its own validation.

| Item | SHA-256 |
| --- | --- |
| Downloaded hosted artifact | `c574f58225e502180016e12ac0572ca5ddd1165c00f675267a6d5d950b72d97d` |
| Unsigned NSIS installer | `92291d88438572d88750470d178b93e5c5b02abf904a82c91d5b07d3978b65fb` |
| Portable desktop executable | `c75a123f8659159a4a98b75db9bb449a2a7bd737e8f1b2a354dc391ae20dd6d7` |
| Installed desktop executable | `e003b10b66535914033c2a26168189c9ea8740abfc176422728ade4d9bee4816` |

The machine had no existing Glyphibe registration. A silent install into a dedicated test directory with shortcuts disabled returned exit code 0 and registered version 1.3.4. The [installed payload check](../../scripts/verify-installed.py) matched all 445 legal files and the desktop executable, allowing Tauri's documented three-byte NSIS marker.

| Action on the installed executable | Observation |
| --- | --- |
| [Read a file range](../images/lucidity/desktop-file-range.png) before opening a repository | The native picker returned `helpers.py` L14–15 with complete coverage and one statement. The graph mode controls were absent. |
| Open the fixture with `--repo`, switch to Dense and search for `floor` | Three search results distinguished the function, expression and statement. The graph reported 17 of 17 visible, 20 relations and 2 diagnostics. Source showed the two lines of the function. |
| Switch to [Frontier](../images/lucidity/desktop-frontier-source.png) | The graph showed `floor`, `pipeline` and one relation. Both markers and their labels fit in the space between the floating controls. |
| Open Learn, set depth to Professional, switch to light and back to dark | The lesson showed the hint, answer and review for `floor`. |
| Choose [Cluster](../images/lucidity/desktop-cluster.png) | The canvas switched to the community layout with 17 nodes and retained the lesson. |
| Choose [Galaxy](../images/lucidity/desktop-galaxy-picked.png) | A pointer click on a rendered sphere selected `identity`. An orbit drag changed 58,845 pixels in a 790 × 540 crop while retaining the selection. The count includes pixels whose summed absolute RGB difference exceeded 35. |
| Close and reopen with the same fixture | Dense and Frontier reproduced the counts, the source and the first lesson. All three windows closed through the title bar and each process returned 0. |

### Checking the two markers in WebView2

After three seconds in Frontier, the driver measured the Explore panel's right edge at X = 261, the detail panel's left edge at X = 1084, the mode selector's lower edge at Y = 114.5 and the controls' upper edge at Y = 780.11. This was the same 1440 × 908 viewport as the portable test.

The native PNG check counted the colored interiors, allowing a difference of three per RGB channel. It required two markers of at least eight matching pixels, both more than eight CSS pixels inside the four measured edges. The selected marker had 113 matching pixels inside X = 303–314 and Y = 282–293. Its neighbor had 17 inside X = 987–991 and Y = 604–608. These bounds measure the solid fills on this device. The separate browser suite checks exact colors and pan preservation.
