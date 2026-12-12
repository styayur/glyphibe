# How to explain a change while the source is still visible

A maintainer can often describe the desired product behavior long before they can read a function. We want them to select a word or statement in GitHub, understand the local effect, check the evidence and decide where to look next. Looking up a term, following a dependency and estimating the reach of a change are different questions.

## Public design review

Reviewed for Lucidity on 2026-12-12. This is a review of public interfaces, implementation descriptions and project documentation. It does not measure learner outcomes. No third-party implementation, examples, screenshots or lesson content were imported.

| Reference | Observation | Decision for Glyphibe |
| --- | --- | --- |
| [Code Browser tour](https://codebrowser.dev/#features) | Symbol tooltips and linked uses distinguish reads, writes, calls and taking an address. | Adopt explicit relation names and source jumps. Reject hover-only interaction and single-letter labels because keyboard users and beginners need the same information. Preserve GitHub's own text and selection. |
| [Sourcetrail manual](https://github.com/CoatiSoftware/Sourcetrail/blob/master/DOCUMENTATION.md) | Activating a symbol coordinates a local graph and source snippets. Indexing supports later exploration. The original project is archived. | Adopt a stable selected object across scales and nearby relations. Defer a persistent multi-pane workspace because a 320 px panel cannot fit three readable panes. Start indexing on request. |
| [Prism Code Workspace](https://pypi.org/project/prism-code-workspace/) | Its local guide connects an overview and mental model to individual lines and concepts. AI enhancement is optional. Function POV validates a limited Python AST and simulates supported operations without executing the input. | Adopt a short explanation followed by steps and a relevant concept. Reject both the AI enhancement and simulation. The evidence here describes source constructs, with no derived runtime values. |
| [Python Tutor](https://pythontutor.com/) | Its debugger runs code and shows changing values, objects and stack frames. | Adopt the legible grouping of inputs, outputs and changed names. Reject playback, invented values and stack frames. Static alternatives need explicit uncertainty. |
| [CodeCompass](https://github.com/Ericsson/CodeCompass) and its [web UI guide](https://github.com/Ericsson/CodeCompass/blob/master/doc/webgui.md) | Local source navigation leads to related declarations, call paths and CodeBites. | Adopt explicit jumps to a verified source location. Defer a chain of linked snippets. A path string alone cannot prove that another file exists. |
| [Rustdoc overview](https://doc.rust-lang.org/std/) and [Option](https://doc.rust-lang.org/std/option/enum.Option.html) | An item has a compact signature and description. Examples and method details sit near the relevant operation. | Adopt short definitions and clearly identified original examples. Defer exhaustive reference pages. Keep examples separate from selected source evidence. |
| [Pearlite727 controls](https://github.com/styayur/pearlite727#readme) | Available actions follow the pointed-at object. Contextual help, keyboard navigation and returning to the object share a small set of entry points. | Adopt contextual questions, a single information entry and a way back. Reject unlabeled icon-only commands and required shortcuts because readers may never have seen the tool. |

## What would count as an improvement

Measure whether the first explanation fits before scrolling, whether it takes another click to appear and whether readers can get to a specific definition or evidence line. Count visible controls and technical terms separately from warnings. Compare the same public inputs at the same viewport. Also check the harder cases where concision is misleading, such as a shadowed name, a dynamic call, JavaScript addition, a partial file and a command declared in TOML.

A useful follow-up study would counterbalance the order of the two versions and ask participants to predict a change, cite the line supporting it and identify one unknown. Record the answer, elapsed time, actions, difficulties and feedback with consent. The [engineering task set](../benchmarks/lucidity-readability.md) supplies reproducible checks while participant results remain unavailable.
