# Spectrum handover

**Status.** Planning only. Nothing in this document is implemented, and no
v1.3.4 behaviour depends on it. It records the engineering boundary handed over
from the Lucidity stage so the next stage starts from a stated baseline instead
of from the release notes.

**Goal.** Move Glyphibe from a local source-reading tool to a cross-file code
comprehension and change-impact tool, without leaving the product constraints
that define the project: deterministic local analysis, no forced language
model, no API key, no cloud analysis, no telemetry, no execution of analysed
code, and source evidence behind every important statement.

## Baseline the next stage inherits

| Fact | Value |
|---|---|
| Source commit | `2e4ab2a24eae6a79a1d0c1eb84e3dea235f79df3` |
| Release | [v1.3.4 Lucidity](https://github.com/styayur/glyphibe/releases/tag/v1.3.4), Stable, unsigned assets |
| Reading model | Five intent views, five scales, D1–D4 depth, additive `presentation` protocol version 1 |
| Scope contract | `AnalysisScopeKind` with five kinds and stable expansion reasons |
| Graph contract | Bounded views, `coverage`, `indexComplete`, `indexLimitReasons`, `coverage_limit` |
| Repository policy | 300 files, 2 MiB per file, 24 MiB source, 250,000 extraction items, 60-second wall timer |
| Impact contract | `Impact.scope` records origins, seeds, basis and bounded dependency results |
| Closeout record | [v1.3.4 Lucidity closeout](../development/v1.3.4-lucidity-closeout.md) |

Two limits from Lucidity constrain every work package below. Cross-file
statements are only as complete as the admitted file set, so coverage must be
reported with every answer. Cold reading and pre-collection memory already
carry known costs, so cross-file work must not silently widen them.

## Work packages

### S0 — Cross-file resolution

- Import resolution for the supported languages.
- Aliases and re-exports.
- Cross-file symbol definition and reference identity.
- Language-specific module rules.
- Explicit confidence for path and symbol resolution.

### S1 — Reverse dependency

- Direct referrers.
- Upstream callers.
- Reverse-dependency propagation.
- Warnings for incomplete relations and dynamic calls.
- Impact range and coverage figures.

### S2 — Multi-file understanding

- Module responsibility summaries.
- Key entry points.
- Inter-module call and data relations.
- Source-evidence traceability for every summary statement.
- Explicit marking of unknown business boundaries.

### S3 — Change impact

- Git diff input.
- Change description.
- Potentially affected modules.
- Affected call chains.
- Test suggestions.
- Structured output for MCP.

## Dependencies and recommended order

```
S0 ──► S1 ──┬──► S3
            └──► S2
```

1. **S0 first.** Every later package consumes resolved cross-file identity.
   Reverse dependencies, summaries and impact all become wrong in the same way
   if resolution guesses.
2. **S1 second.** It is the first consumer of S0 and the first place where
   coverage must be measured rather than assumed.
3. **S3 and S2 after S1, in either order or in parallel.** S3 needs S0 and S1
   to name affected callers. S2 needs S0 for identity and benefits from S1 for
   relation evidence, but it does not need S3.
4. **No package may start before its acceptance criteria below are written into
   the repository.** A work package without a stated ground truth becomes an
   unbounded refactor.

## Core architecture risks

| Risk | Why it matters | Required handling |
|---|---|---|
| False edges presented as fact | A wrong cross-file edge produces confident, wrong impact answers | Every resolution carries a confidence and a reason; ambiguous candidates stay unresolved and visible |
| Partial coverage read as completeness | The repository policy admits a bounded file set, and large repositories can still hit the graph deadline | Every cross-file answer reports admitted files, omitted files and limit reasons |
| New identity contract | Anchors are currently bound to a file snapshot and content hash | A repository-level identity needs compatibility evidence and an explicit maintainer decision before it becomes public |
| Wire and API growth | `presentation`, scope kinds, graph methods and MCP tools are public | Additive changes only; old JSON stays readable; Rust literal constructors are documented as affected |
| Cost growth on cold reading | Lucidity already records a slowest cold start of 1071.9 ms and higher pre-collection heap | Cross-file work needs its own budgets and must be measured against the Lucidity baseline |
| Drift toward generated prose | Summaries invite unbounded natural-language output | Summaries stay evidence-backed, bounded and deterministic; no model, no key, no cloud |
| Private-repository work | No authorised private repository or test credential exists | Cross-file work that depends on private access stays blocked until authorisation is supplied |

## Deterministic, inferred, and out of scope

**Must be deterministic.** Import and module path resolution for a fixed
repository, revision, admitted file set and policy version. Symbol identity and
cross-file references. Reverse-dependency edges and their propagation order.
Diff parsing and change description. Every budget, truncation and coverage
figure. Snapshot binding and anchor identity. Output ordering.

**May only be presented as inference.** Module responsibility summaries. Which
entry point matters most. Relative risk or severity of an affected area. Test
suggestions. Any statement about intent, business meaning or runtime behaviour.

**Must never be presented as complete business impact analysis.** Runtime
dispatch, reflection, dynamic import, macros, conditional compilation and
generated code. Data migrations, configuration and deployment effects.
User-facing behaviour. The absence of a discovered dependent. A test suggestion
is a suggestion, not a coverage claim. An empty reverse-dependency result does
not establish that nothing depends on a symbol.

## Independent acceptance criteria

Each package is accepted on its own evidence. `NOT_EXECUTED`, `NOT_VERIFIED`
and `FAILED` are not passes.

### S0

- A pinned public fixture set with authored expected resolutions, covering
  relative imports, aliases, re-exports and at least one ambiguous case per
  supported language.
- Identical results across repeated runs, the native CLI, the WASM kernel and
  the MCP surface for the same inputs.
- Ambiguity and unresolved targets appear as diagnostics, never as a silent
  guess.
- Coverage reports admitted files, omitted files and limit reasons.
- No network access, no execution of analysed code, additive wire changes.

### S1

- A pinned fixture with authored expected direct referrers and upstream callers.
- Deterministic ordering and bounded propagation with explicit truncation.
- Dynamic and unresolved relations produce warnings rather than edges.
- Every answer reports coverage and the reason for any missing relation.
- No result is described as proof that nothing depends on a symbol.

### S2

- Every summary statement links to at least one source span in an admitted file.
- Unknown business boundaries are marked explicitly rather than filled in.
- Evaluation uses independently labelled examples, not only machine-authored
  cases, and reports the corpus and its limits.
- Summaries stay within stated size and depth budgets.

### S3

- Diff input is treated as data; no repository command is executed.
- Change description, affected modules and affected call chains are
  deterministic for a fixed diff and file set.
- Test suggestions are labelled as suggestions and never as coverage.
- MCP output is structured, additive and readable by the existing clients.
- Impact results state their coverage and their limits.

## Start conditions

- The Lucidity closeout record is merged and no release blocker is open.
- The two carried performance items, cold start and pre-collection memory, have
  a named owner and a recorded baseline before cross-file work lands.
- Any public-contract change has compatibility evidence and an explicit
  maintainer decision.
- Private-repository and credential testing remains `NOT_EXECUTED` until an
  authorised repository and test credential are supplied.
- Human comprehension evidence remains absent; the next stage may not claim
  learning gains without a participant study.
- Accessibility beyond the current automated DOM checks remains unverified; new
  interface work must not regress those checks, and full WCAG 2.2 AA
  certification stays a separate task.
