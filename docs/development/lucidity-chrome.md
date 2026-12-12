# Lucidity native Chrome evidence

These measurements describe the packaged extension in an engineering exercise. No learner took part. The [Windows desktop checks](lucidity-desktop.md) cover the installed app and the two-node Frontier regression.

## Setup

Windows x64, installed Google Chrome 159.0.8154.58, fresh isolated profile, no sign-in. The browser opened its extensions manager, enabled Developer mode and accepted the unzipped package through the Windows **Load unpacked** directory picker. The picker driver checked both the owning process and the typed path. Chrome reported the version from the installed manifest. Windows UI Automation invoked the pinned Glyphibe toolbar button.

The extension worker returned exactly one `SIDE_PANEL` context. The driver attached to the matching target and read document geometry and PNGs there. The window image captures the entire isolated Chrome window. No panel document was opened in a tab. Source input used mouse events at rendered GitHub text coordinates. The profile and browser logs stay outside the repository.

The public fixtures were [Python main.py](https://github.com/styayur/glyphibe/blob/a1b29906eb982469aece24e00ffbfce087b1758b/tests/fixtures/python/main.py) and [Calligra .codeforge.toml](https://github.com/styayur/calligra/blob/583590dd6e3c2ca010de9d54a616dae46b917a55/.codeforge.toml#L3). The Python revision keeps the same lines as the previous native exercise.

## Focus baseline · VERIFIED_LOCALLY

Before implementation, the [v1.3.3 release ZIP](https://github.com/styayur/glyphibe/releases/download/v1.3.3/Glyphibe-1.3.3-chrome-extension.zip) was downloaded anonymously. Its SHA-256 was `bcb9b6c84e45c63f9b5868e0d9c3bea0a89484811d946c681958c8bd96c129c1` and the unpacked WASM matched `15db13ab8d9f6f4dfb96dbdeba39dbb5ef9d4a7eb9f978b82319480d4b1292f7`. The first pass established all five scales, TOML, partial and error states. A repeat with Chrome sandboxing enabled supplied the screenshots below.

[Full window after double-click](../images/lucidity/focus/window.png) · [Before selection](../images/lucidity/focus/initial.png)

At 360 × 855 CSS pixels with Chinese and the dark system theme, the driver double-clicked `calculate` at L4 and selected each scale in order. Controls count rendered buttons, inputs, selects, links and disclosure summaries including disabled controls. The first count includes only controls fully inside the vertical viewport. Lead Y is the top of the first explanation paragraph at scroll position zero. A document wider than 360 px scrolls horizontally.

| Scale | Controls in view / rendered | Lead Y (px) | Lead length (UTF-16 units) | Document width × height (px) |
| --- | ---: | ---: | ---: | ---: |
| [Token](../images/lucidity/focus/token.png) | 22 / 29 | 988.5 | 56 | 345 × 2643 |
| [Line](../images/lucidity/focus/line.png) | 22 / 29 | 987.5 | 40 | 345 × 1998 |
| [Block](../images/lucidity/focus/block.png) | 22 / 32 | 987.5 | 27 | 345 × 2620 |
| [File](../images/lucidity/focus/file.png) | 18 / 30 | 1032 | 39 | 490 × 2814 |
| [Architecture](../images/lucidity/focus/architecture.png) | 18 / 30 | 1056 | 66 | 490 × 2958 |

No extra click was needed to generate the Token explanation. Reading it required scrolling past scope controls, expansion, statistics and English analysis limits. The token page displayed the same static-syntax warning three times, three identical knowledge provenance notes and three copies of the same L4 source citation. The English L34 lead repeated the physical text of the assignment. The L4–7 anchor led with L4 alone. The L23 call had a definition link to L4 below the fold.

With English selected and Chrome emulating the light color preference, the 17-line [TOML at L3](../images/lucidity/focus/toml.png) displayed six `config_entry` rows and no lead. After the driver took the isolated context offline and requested repository analysis, the panel showed [partial analysis](../images/lucidity/focus/offline.png) at the top and the [connection error and retry](../images/lucidity/focus/offline-retry.png) farther down. Restoring the connection and requesting L33–60 of the 35-line file produced an [out-of-range error](../images/lucidity/focus/range-error.png).

### Width and zoom method

Chrome's native divider reached a 360 px minimum with keyboard resizing on this machine. Changing the isolated profile's actual default zoom retained the native surface. The driver measured `innerWidth` and `innerHeight` after closing the settings tab. The PNGs retain the same physical pixel size. Width and height change together in this series.

| Browser zoom | CSS viewport | Focus Token lead Y (px) | Focus document width (px) |
| ---: | ---: | ---: | ---: |
| 60% | [600 × 1425](../images/lucidity/focus/native-600.png) | 826.38 | 575 |
| 75% | [480 × 1140](../images/lucidity/focus/native-750.png) | 924.67 | 460 |
| 100% | [360 × 855](../images/lucidity/focus/token.png) | 988.50 | 345 |
| 112.5% | [320 × 760](../images/lucidity/focus/native-1125.png) | 1006 | 307 |
| 125% | 288 × 684 | 1175.60 | 276 |
| 150% | 240 × 570 | 1318.67 | 242 |

## Lucidity second candidate · VERIFIED_LOCALLY

The second candidate was installed in a new profile by the same method. Chrome reported 1.3.4. The ZIP SHA-256 was `15d5514af790219f33acaac44a33563529f2df375aa820bb4a1e14800e915636`, with WASM SHA-256 `3d57efa9a0cd5093c3fba43a3becf261691a27ab4092b35c9086041909eae23a`. These hashes identify the local package used for the screenshots. Public download verification has separate provenance.

[Full window after double-click](../images/lucidity/rc2-window.png) · [Before selection](../images/lucidity/initial.png)

### Reading the same function

The default changed from D2 to D1. The same L4 double-click brought the entire paragraph into view without clicking anything in the panel or scrolling. All five scales placed the first line of the explanation at Y = 166.23 CSS px. Block and Architecture placed their limitations at Y = 275.08 px. All five pages fit horizontally. Block and File put more controls within reach on the first screen, even though the total count fell.

| Scale | Controls in view / rendered | Lead length (UTF-16 units) | Document width × height (px) | Content checked |
| --- | ---: | ---: | ---: | --- |
| [Token](../images/lucidity/token.png) | 18 / 18 | 24 | 360 × 855 | Function name, declaration and callers action |
| [Line](../images/lucidity/line.png) | 17 / 17 | 30 | 360 × 855 | Declaration and typed parameter |
| [Block](../images/lucidity/block.png) | 23 / 26 | 67 | 345 × 1004 | Input, branch and possible returns at L6 and L7 |
| [File](../images/lucidity/file.png) | 22 / 25 | 41 | 345 × 1010 | Six top-level declarations and two imports |
| [Architecture](../images/lucidity/architecture.png) | 18 / 18 | 55 | 360 × 855 | Two import clues with a warning about unverified targets |

Neither the repeated technical notes nor the repeated L4 citations from Focus appeared on the default Token page. The reader can open the source evidence in one action. These checks compare specific examples and do not establish how quickly a person learns.

| Browser zoom | CSS viewport | Token lead Y (px) | Document width (px) |
| ---: | ---: | ---: | ---: |
| 60% | [600 × 1425](../images/lucidity/native-600.png) | 167.19 | 600 |
| 75% | [480 × 1140](../images/lucidity/native-750.png) | 166.19 | 480 |
| 100% | [360 × 855](../images/lucidity/token.png) | 166.23 | 360 |
| 112.5% | [320 × 760](../images/lucidity/native-1125.png) | 175.49 | 320 |
| 125% | [288 × 684](../images/lucidity/native-1250.png) | 175.19 | 288 |
| 150% | [240 × 570](../images/lucidity/native-1500.png) | 175.26 | 230 |

### Native interaction results

| Action | Observed result |
| --- | --- |
| Enter lines without a selection | The open form accepted 4 and 7. [Manual range](../images/lucidity/manual.png) and the GitHub L4–7 anchor both gave four steps, through the final return. |
| Change depth with the keyboard | On [L34](../images/lucidity/rc4-calculation.png), three Right Arrow presses moved from assignment to syntax, possible input names and evaluation-order constraints. The focused Design button had a 2 px solid outline and matched `:focus-visible`. |
| Follow the L23 call | One press of **Go to definition** switched to L4 and highlighted the GitHub source. D4 persisted. |
| Select [return](../images/lucidity/rc2-return.png) at L6 | The panel separated `double(value)` from the illustrative example. One press exposed [Return value](../images/lucidity/concept.png). Opening evidence showed the actual L6. **Source** marked the corresponding GitHub code. |
| Override the L4–7 anchor | A double-click on `indirect` selected L9. Rapid double-clicks on `calculate`, `indirect` and `factorial` settled on L26. |
| Check native GitHub controls | Ctrl+C produced a trusted, previously unhandled copy event with `factorial` selected. A test listener suppressed the clipboard write. Right Arrow collapsed the selection. Wheel movement changed the aggregate scroll offset from 0 to 210, PageUp returned it to 0. Clicking the L15 gutter set `#L15` and updated the reading location. |
| Close and reopen | The pinned action closed the panel and the extension reported zero side panels. Double-clicking `calculate` while closed, then using the toolbar again, reopened a native panel on L4 at D4. |
| Inspect relationships | [Who calls this function?](../images/lucidity/trace.png) listed `pipeline` at L22 as inferred. [Impact](../images/lucidity/impact.png) listed that function and warned that the paths cannot predict breakage. |
| Request graph context | No graph canvas was present before requesting the [file graph](../images/lucidity/graph.png). The panel then displayed a neighborhood for `calculate`. Starting repository indexing exposed Cancel. [Cancellation](../images/lucidity/cancel.png) was acknowledged and L26 remained readable after selecting `factorial`. |
| Handle an invalid range | L33–60 showed an [out-of-range warning](../images/lucidity/range-error.png) at the top of the 35-line file. |
| Navigate GitHub | A real directory breadcrumb, browser Back and Forward, and a Turbo visit to the file preserved a marker on the same page. The landing view switched between directory and file. Selecting `calculate` after returning produced the correct L4 explanation. |

### Configuration and error visibility

On [Calligra L3 in Chinese](../images/lucidity/toml.png) and [English](../images/lucidity/toml-en.png), the panel named `commands.syntax`, the `args` string array, its two values and nearby `program = "python"`. Both descriptions qualified the interpretation of the strings. The warning about unexecuted commands and unverified paths started at Y = 348.95 px. The [file outline](../images/lucidity/toml-file.png) had three tables covering L1–5, L7–11 and L13–17, with four entries each. Only the L3 entry had `aria-current="location"`. The timeout values were integers.

**FAILED in the first candidate, VERIFIED_LOCALLY after repair.** In the first ZIP (`2caaab8f34bf3da582b7be40202690e50fba795d1e287b61a84eeb74e4bef10c`), starting repository analysis from the bottom of this page while offline left the partial warning and retry control above the viewport. In the second package, the same action returned scroll position to 0. The [incomplete analysis notice and connection error](../images/lucidity/offline.png) began at Y = 81.48 and 138.50 px. The TOML explanation and uncertainty remained visible underneath.

**Observed limitation in the second package.** After visiting the directory the landing page correctly explained that no source file was open. The small header still showed the prior file path. The source reader did not display an explanation for the directory.

## Lucidity fourth candidate · VERIFIED_LOCALLY

The fourth local candidate had ZIP SHA-256 `9c0a074ca449e4d27ec853bf24151d4f0d76eb25855a17a7573acd7825c0eb9d` and the same WASM SHA-256 as the second. A fresh isolated Chrome profile accepted the unzipped extension through the native picker. The toolbar opened one native side panel. Its manifest reported 1.3.4.

[Full browser window](../images/lucidity/rc4-window.png) · [Token](../images/lucidity/token.png) · [Block](../images/lucidity/block.png) · [Return](../images/lucidity/rc4-return.png) · [Calculation](../images/lucidity/rc4-calculation.png) · [TOML in Chinese](../images/lucidity/toml.png) · [TOML in English](../images/lucidity/toml-en.png)

| Recheck | Fourth candidate result |
| --- | --- |
| Directory header | **Fixed.** Clicking the GitHub breadcrumb changed the header to `tests/fixtures/python`. Back restored `tests/fixtures/python/main.py`, Forward restored the directory and a Turbo visit restored the file. A marker in the original document survived all four transitions. Selecting `calculate` then produced the L4 token. |
| Caller and impact | From both the L4 declaration and the L23 call, **Who calls this function?** focused `calculate` at L4 and showed the inferred caller `pipeline` at L22. Impact from L4 listed `pipeline` with its limitation. Following the L23 definition returned to L4. |
| Reading and layout | The five Chinese scale captures, six zoom captures, manual and anchored L4–7 results, L34 calculation and English and Chinese TOML captures matched the second candidate PNGs byte for byte. The outline retained the three tables, twelve fields and the L3 selection marker. The offline notice, error and Retry remained in view. |
| Keyboard and selection | Three Right Arrow presses changed the L34 paragraphs through D4. Closing the panel left zero native panel contexts. Reopening after selecting `calculate` retained D4. The selection override, rapid selections, trusted copy event, ArrowRight, wheel, PageUp, L15 gutter and L33–60 error repeated the earlier results. |
| Graph and cancellation | The file graph rendered its neighborhood. The first pointer attempt at Cancel coincided with the [partial result appearing](../images/lucidity/rc4-indexing.png) and did not stop indexing. A second press with the control in its new position produced [Analysis cancelled](../images/lucidity/rc4-cancelled.png) at 35 of 424 files. Selecting `indirect` then showed its L9 explanation. |

## Lucidity fifth candidate · VERIFIED_LOCALLY

The fifth local ZIP had SHA-256 `1147b7caf095d9c65f33a515fa5c955db3a9a8ba0edd88a745b4e154857647f3` and retained the second candidate's WASM. In another fresh Chrome profile, the native picker installed 1.3.4 and the toolbar opened its native panel. This run checked the Cancel fix and recaptured the reader at 360 × 855 CSS px.

[Full browser window](../images/lucidity/rc5-window.png) · [Token](../images/lucidity/token.png) · [Block](../images/lucidity/block.png) · [Return](../images/lucidity/return.png) · [Calculation](../images/lucidity/calculation.png) · [TOML in Chinese](../images/lucidity/toml.png) · [TOML in English](../images/lucidity/toml-en.png)

All seven README PNGs matched the fifth candidate captures by SHA-256. All five Chinese scale images, the two TOML language images and the TOML outline were byte-identical to the fourth candidate. The L6 and L34 images changed only within the hovered information button. The full-window differences were outside the side panel. The L34 explanation still described assigning the result of `h.add(result, double(item))` to `result`. The L6 explanation kept the example separate from `double(value)`.

### Keeping Cancel under the pointer

After opening the file graph, the driver started repository analysis. It moved the pointer to the center of **Cancel** when the button first appeared and reused those coordinates for the click. A mutation observer recorded the button bounds as the status text changed. Both trials kept the same top-left corner at (87.71875, 54.5625) and the same size of 41.25 × 28 CSS px. Each click produced **Analysis cancelled.**

| Wait before checking pointer target | Updates at the original location | Next selection |
| ---: | --- | --- |
| 1.7 s | No count, then 1 / 1 with an incomplete analysis warning | `factorial` on L26 |
| 6.7 s | No count, 1 / 1, then [3 / 424](../images/lucidity/rc5-indexing.png) with a resource limit warning. [After cancellation](../images/lucidity/rc5-cancel.png) the warning and Retry remained visible. | `calculate` on L4 |

## Lucidity seventh candidate · VERIFIED_LOCALLY

The seventh ZIP had SHA-256 `b91675c6c6778c7298f049bbd037b837896d8e7f6a09aeaae53466f1c01ef6ac`. The worker script, panel script and third-party notices changed from the fifth ZIP. The WASM was byte-identical. A fresh profile installed 1.3.4 through the same native picker. The pinned toolbar action opened a 360 × 855 native panel.

[Full browser window](../images/lucidity/rc7-window.png) · [Token](../images/lucidity/token.png) · [Block](../images/lucidity/block.png) · [Return](../images/lucidity/return.png) · [Calculation](../images/lucidity/calculation.png) · [TOML in Chinese](../images/lucidity/toml.png) · [TOML in English](../images/lucidity/toml-en.png)

The full window changed at 64 pixels along the rounded panel and window edges. All five scale PNGs, the L6 and L34 images, both TOML languages and the outline matched the fifth candidate byte for byte. The outline still identified the selected field at L3 among twelve entries in three tables.

| Action | Result |
| --- | --- |
| Open [settings](../images/lucidity/rc7-settings.png) after selecting `return` | The panel reported complete coverage of L6, the six Python capability flags, anonymous access and the two public cache entries for the test repositories. |
| Choose Mechanism, close and select `calculate` | The toolbar closed the panel and the worker reported zero panel contexts. [Reopening](../images/lucidity/rc7-reopen.png) showed the new L4 selection with Mechanism, English and light appearance preserved. |
| Click the GitHub directory breadcrumb, then use Back, Forward and Turbo | The document marker survived all four navigations. The header followed the directory and file paths. A new double-click produced the L4 explanation. |
| Open the graph and start repository analysis | Cancel kept the same bounds as the fifth candidate through 1 / 1 and 3 / 424. One click at its original center [stopped indexing](../images/lucidity/rc7-cancel.png). Selecting `factorial` brought up L26. |

## Lucidity ninth candidate · VERIFIED_LOCALLY

The ninth ZIP had SHA-256 `ef9b3093042375c4af85c178ab9c5f4553e6ab3921e776707c60a04e63a3ca5d`. Only the background and panel scripts changed from the seventh candidate. A fresh native install opened the [reader at L4](../images/lucidity/window.png) on double-click. Settings reported anonymous access, both public cache entries and all six Python capabilities. The first read, settings and reopen showed no session alert. Reopening preserved English, light appearance and Mechanism. Cancel worked at its original position after 3 of 424 files, and the next selection showed `factorial` on L26.

The seven README PNGs match this run by SHA-256. All five scale views, L6, L34, both TOML languages, the TOML outline, settings, reopen and cancellation matched the seventh candidate panel images byte for byte. The native run exercised normal anonymous startup. The [separate automated tests](../../apps/extension/tests/e2e/focus.spec.ts) cover simulated session failures.

**NOT_EXECUTED** in this exercise were clipboard transfer, private accounts, a live exhausted quota and Chrome Web Store publication. **NOT_VERIFIED** are full WCAG conformance, other hardware or operating systems, and learning outcomes.
