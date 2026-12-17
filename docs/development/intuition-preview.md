# Intuition development preview

Based on the Assurance II candidate. The version remains pinned to the parent until the release train advances. The screenshots come from a running Chromium 159 extension panel document at 360 × 840 with controlled public-style fixtures. No person or private account was involved.

## Choosing a scale

Token reading uses the enclosing operation and resolved declaration. A line can add an example, inputs, changes and calls. A block collects conditions and possible exits. For a whole file, the initial reading hint prioritizes an explicit export or visibility marker and cites its line. The outline stays in source order. A visibility marker may restrict who can use the declaration.

An architecture query with indexed evidence distinguishes incoming users from outgoing dependencies and cites a concrete reference on each available side. Stale edges, proposed links and removed or ambiguous nodes cannot provide this hint. Without a graph, imports only show the outgoing direction. Reading one file never starts a repository scan automatically.

## Reading a line

Choose Line on a simple numeric assignment or comparison. Open the question below the meaning. Move the slider with arrow keys or choose a nearby value. The displayed result assumes ordinary integer arithmetic. No result represents a measured runtime value. The UI requires the matching parser roles, an entire supported operation and a single statement. A missing example is expected for unsupported expressions.

![Keyboard input and computed examples](../images/intuition/integer.png)

The first capture crowded the slider, value and output onto one row. The next pass put the result on a dedicated line and distinguished the active example by both state and color. This was a designer walkthrough. Human comprehension remains NOT_VERIFIED.

## Reading a pull request

Open Files changed on a GitHub pull request. Choose Read changed files, select a path, then check both links. Index the new revision only if you want to inspect definitions, possible call paths, direct and indirect users and proposed checks. The export preview includes the compared revisions and omits patch text. Paths and symbols can be sensitive. The extension never posts a review. The file reader still supports pasted unified diffs.

![Before and after at the first edited lines](../images/intuition/review.png)

The [pull request endpoint](https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request) identifies the two commit tips. Private access may additionally require Pull requests read permission. The [comparison endpoint](https://docs.github.com/en/rest/commits/commits#compare-two-commits) selects the common ancestor and supplies up to 300 files. The extension reads only the first page and caps the comparison response at 2 MiB. It verifies supplied line text and hunk counts against the two pinned files before analysis. Newline-only differences, missing hunks, renames without edits and binary changes can remain unknown. A fork commit unavailable through the base repository fails closed. The snapshots are fixed until refresh. Navigating to another page, changing accounts or leaving the review discards the active view.

## Desktop reading before graph import

From the welcome screen, open **Read a file range**, enter the lines and use the native file picker. The first result names the enclosing function or method when a single scope covers both endpoints. Only statements intersecting the selection appear first. Read, write, declaration, condition and call evidence comes from the existing Rust response. A declaration can introduce a binding without a separate write entry. Expand **Coverage and limits** for the contributing lines, token preview and limitations. Adjacent import lines share one label. The enclosing block and selection retain separate labels.

Use the information button in the upper right to choose a language or theme without opening a repository. Light is the initial desktop theme. System follows live changes. The graph tools and keyboard shortcuts remain available after opening a project.

![The desktop frontend with a CLI response for line 23](../images/intuition/desktop-line.png)

The Chromium screenshot uses an injected picker response from the local CLI on the public fixture. Run the desktop Playwright suite with GLYPHIBE_TEST_GRAPH set to an export of tests/fixtures and optionally GLYPHIBE_TEST_RANGE pointing to the range field from `glyphibe --repo tests/fixtures/python learn main.py --line 23 --end-line 23`. For the two-line regression, point GLYPHIBE_TEST_FUNCTION to the range from `glyphibe --repo tests/fixtures/python learn helpers.py --line 14 --end-line 15`. The default test uses equivalent synthetic responses.

### What happens to the value?

For `base = calculate(value)`, pass `value` into the call. A normal return supplies the new value of `base`. If the call raises an exception, the assignment does not complete. No example assumes a particular implementation of `calculate`.

![Reading the argument and the result](../images/intuition/desktop-reading.png)

For `return value if value > 0 else 0`, try the three ordinary integers around zero. At zero the condition is false even though both arms would give the same number. Changing `>` to `>=` would switch arms at that boundary. Check the condition as well as the returned number.

![Three inputs and the branch each takes](../images/intuition/desktop-boundary.png)

The new sentences require complete range coverage, a single Python line, the corresponding statement kind and matching parser evidence. The two supported forms are a single-argument direct call assignment and an ordered comparison returning the tested name or a small integer literal. Examples assume ordinary integers. A custom comparison or a different type may behave differently. Unsupported statements keep their source evidence. Partial coverage appears before the statements.

### Desktop first view

The reader defers the graph renderer until a repository or graph is requested. [20 alternating pairs](../benchmarks/intuition-desktop-startup.json) compare a rebuild of 8dbf6f5 and this preview on Windows in Chromium 159, with fresh contexts, the same local production server configuration and one fixture graph. Run `node apps/desktop/scripts/measure-startup.mjs OLD_DIST NEW_DIST GRAPH_JSON` to collect all samples. The welcome measurement ends when the primary button enters the DOM. The import measurement starts at file change and ends when the first Sigma canvas enters the DOM. Neither measures native startup or completed painting.

| Observation | 8dbf6f5 | Preview |
| --- | ---: | ---: |
| Initial JavaScript bytes, decoded | 775448 | 331510 |
| Welcome median / p95 in ms | 72.80 / 81.50 | 50.75 / 56.80 |
| Graph import median / p95 in ms | 102.55 / 119.60 | 113.80 / 128.80 |

FAILED · An [earlier lazy render](../benchmarks/intuition-desktop-suspense.json) raised the import median from 110.10 to 394.50 ms. Loading the renderer alongside the file read reduced that cost. The remaining 11.25 ms median increase above is a tradeoff. The 3D chunk still triggers the build size warning.

FAILED · The first typecheck caught an incorrect locale field. The first browser run then timed out finding the Chinese language control because its accessible name remained English. Both language and theme now follow the selected locale.

PASS · Typecheck, lint, production build, 30 unit checks and 10 Chromium cases passed after correction with the CLI fixture responses. The two screenshots above show the browser frontend. Native installation and the final release identity remain NOT_VERIFIED for this change.

## Human comprehension protocol

Recruit consenting novice and experienced readers separately. Use public snippets and anonymous scores. Randomize the order of Spectrum and Intuition and balance two equivalent tasks across the two conditions. Give neither hints nor answers before the participant has recorded a prediction. Record completion time, answer, source lines and confidence, allowing an explicit unknown. Ask for the name binding, input and output, boundary case, enclosing exit, file responsibility, upstream user and a way to disprove the prediction. Follow with an unfamiliar transfer task.

Two reviewers should independently assign 0 (incorrect), 1 (partial) or 2 (fully supported) for each of factual correctness, citation precision, relevance, completeness, clarity, behavior and impact, and calibrated uncertainty. Resolve disagreements against pinned sources and prewritten expectations. Report missing answers, per-dimension distributions, order effects and failures separately. Keep participant data out of the repository. Automated regression tests cannot supply these scores.

## Verification on Windows

- FAILED · The first WebView2 check at b511c03 found the return on line 15, but the name of the function on line 14 was hidden under Coverage and limits. A separate check confirmed the name was present after expansion. The repair uses the narrowest enclosing named function or method supplied by the kernel. The two-line selection now has a first-view regression assertion.
- FAILED · The first desktop run passed nine scenarios. Adjacent import lines appeared as two single-line intervals instead of the expected 1–2.
- PASS · After grouping adjacent import lines, all ten Chromium scenarios passed with the actual CLI range and graph. The additional assertion keeps lines 22 and 23 distinct. Typecheck, lint, 24 unit tests and production build passed.
- PASS · Later extension rerun at 370d816 with 56 unit tests, 26 Chromium cases and ten conditional skips. Network, credential, performance and memory probes are gated separately.

- PASS · Typecheck, lint, production build, 56 extension unit tests, 26 Playwright cases and nine skipped conditional cases. The PR scenario used synthetic API responses, mismatched patch rejection, two fixed Python files, indexed impact and an export preview. The first Windows live PR check failed with no file list during exhausted anonymous quota. The [manual hosted run](https://github.com/styayur/glyphibe/actions/runs/49976745573) passed the public #49 check for the pinned tips, a real changed Rust file and its first added line. Full repository impact on that PR was NOT_EXECUTED.
- PASS · [CPython bisect.py](https://github.com/python/cpython/blob/0fb18b02c8ad56299d6a2910be0bab8ad601ef24/Lib/bisect.py#L41-L46) at five source lines in English and Chinese with both published 1.4.0 and candidate 1.4.1 kernels. Run [the source test](../../scripts/intuition-eval.mjs) with Node, the unmodified file and paths to both kernels. It checks independent operation and read/write expectations, exact line and UTF-8 byte citations. The first harness confused raw SHA-256 with Glyphibe's length-prefixed fingerprint. It now validates both independently. The two kernels agree on these checks. No overall quality improvement is inferred.
- PASS · Repeated the pinned public root queries for CodeForge engines, Calligra and Skimmer-Scraper. The expected callers appeared at lines 43, 59, and 39 and 59 respectively. The path limits remained visible.
- PASS · [Extended Assurance II residency run](../benchmarks/assurance-141-extended.json) completed 1,025 requests with a 64-range ceiling. Browser working set at requests 1, 257, 513, 769 and 1,025 was 886, 955, 977, 988 and 982 MB rounded. This does not rule out growth over longer sessions.
