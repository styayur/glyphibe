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

## Human comprehension protocol

Recruit consenting novice and experienced readers separately. Use public snippets and anonymous scores. Randomize the order of Spectrum and Intuition and balance two equivalent tasks across the two conditions. Give neither hints nor answers before the participant has recorded a prediction. Record completion time, answer, source lines and confidence, allowing an explicit unknown. Ask for the name binding, input and output, boundary case, enclosing exit, file responsibility, upstream user and a way to disprove the prediction. Follow with an unfamiliar transfer task.

Two reviewers should independently assign 0 (incorrect), 1 (partial) or 2 (fully supported) for each of factual correctness, citation precision, relevance, completeness, clarity, behavior and impact, and calibrated uncertainty. Resolve disagreements against pinned sources and prewritten expectations. Report missing answers, per-dimension distributions, order effects and failures separately. Keep participant data out of the repository. Automated regression tests cannot supply these scores.

## Verification on Windows

- PASS · Typecheck, lint, production build, 56 extension unit tests, 26 Playwright cases and nine skipped conditional cases. The PR scenario used synthetic API responses, mismatched patch rejection, two fixed Python files, indexed impact and an export preview. The first Windows live PR check failed with no file list during exhausted anonymous quota. The [manual hosted run](https://github.com/styayur/glyphibe/actions/runs/49976745573) passed the public #49 check for the pinned tips, a real changed Rust file and its first added line. Full repository impact on that PR was NOT_EXECUTED.
- PASS · [CPython bisect.py](https://github.com/python/cpython/blob/0fb18b02c8ad56299d6a2910be0bab8ad601ef24/Lib/bisect.py#L41-L46) at five source lines in English and Chinese with both published 1.4.0 and candidate 1.4.1 kernels. Run [the source test](../../scripts/intuition-eval.mjs) with Node, the unmodified file and paths to both kernels. It checks independent operation and read/write expectations, exact line and UTF-8 byte citations. The first harness confused raw SHA-256 with Glyphibe's length-prefixed fingerprint. It now validates both independently. The two kernels agree on these checks. No overall quality improvement is inferred.
- PASS · Repeated the pinned public root queries for CodeForge engines, Calligra and Skimmer-Scraper. The expected callers appeared at lines 43, 59, and 39 and 59 respectively. The path limits remained visible.
- PASS · [Extended Assurance II residency run](../benchmarks/assurance-141-extended.json) completed 1,025 requests with a 64-range ceiling. Browser working set at requests 1, 257, 513, 769 and 1,025 was 886, 955, 977, 988 and 982 MB rounded. This does not rule out growth over longer sessions.
