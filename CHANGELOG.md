# Changelog

## [2026.12.0 — Renaissance](https://github.com/styayur/glyphibe/releases/tag/v2026.12.0)

- Reauthorize after each extension worker restart. Forget immediately ends local access. Retry unconfirmed legacy credential and private data cleanup in settings.
- Publish one completed CLI or desktop graph per successful scan. Preserve the prior graph if enrichment is cancelled or invalid.
- Keep compact focus hints outside the 2D drawing surface. Restore keyboard focus on exit. Ctrl+K focuses progress while a new graph is loading.
- Hide private repository details in the storage list. Distinguish read failures from empty storage and clear cache metadata and bodies in one transaction.

- Stop sibling downloads on a failed batch. Reject private cache consent from a stale panel and reject a conflicting repository binding even during simultaneous first use.
- Include original license texts in the unpacked extension. Windows x64 packages remain unsigned.

[Release decision, evidence and limits](docs/development/renaissance.md)

## [1.4.1 — Assurance II](https://github.com/styayur/glyphibe/releases/tag/v1.4.1) · 2026-12-18

- Retry failed token removal and private cache cleanup from settings. A failed session write during cache opt-in now restores the disabled preference when storage permits. See the [storage limits](SECURITY.md#browser-extension).
- Keep GitHub account changes separate from in-flight requests and discard delayed credential validation after Forget. Private rendered source bypasses persistent cache work.
- Restore focus when leaving settings and announce the selected language. Keep the export preview out of spell checking.
- Reuse a lazy Spectrum index within a single browser graph. Changing the graph discards the index. The existing one-shot Rust interface and report format remain available.
- Install the native TypeScript compiler separately from ESLint's TypeScript API under their actual package names.

[Release checks and limitations](docs/development/v1.4.1-acceptance.md)

## 1.4.0 — Spectrum

- Follow named imports, aliases and re-exports to unique definitions in indexed Python, Rust, JavaScript, TypeScript and TSX. Ambiguous paths, shadowing and dynamic calls can leave gaps. Reanalyze existing indexes to refresh the resolver.
- Start with a local file outline or a few nearby modules. After expanding the repository, inspect a cited operation, a possible call path and upstream users. Each report discloses its scope and unknowns.
- Paste a unified diff to check added lines against an indexed post-image. Follow suggested caller checks and inspect a bounded JSON handoff before copying it to an external agent.
- Read two complementary examples when callers use a result in different places. Graph rendering starts on demand and the panel retains a smaller selection.
- Query the same graph with the new CLI command `spectrum`, read-only MCP tool `spectrum` or WASM method `graph/spectrum`. See the [guide](docs/user-guide/spectrum.md) and [compatibility and acceptance record](docs/development/v1.4.0-acceptance.md).

## 1.3.4 — Lucidity

- Select a word or line on GitHub to see what the code does. A new installation starts with Meaning. Existing depth choices carry over.
- Follow a definition, inspect callers, check possible impact or open a related term. Source evidence is available from the reading view. Diagnostics and preferences share the information button.
- Read a multi-line selection as a sequence of operations. Block view groups inputs, possible outputs and control structures. File and Architecture start from a local outline without building a graph.
- See TOML fields with their table, declared types and nearby evidence. Commands remain inert.
- The shared Rust explanation includes a versioned presentation document. Existing commands, tools and evidence fields remain available. Code constructing Rust struct literals may need to initialize new fields.
- Protected cache operations wait for the session to finish restoring before accepting a credential change. Unavailable sessions now show recovery guidance.
- Improved two-node framing in the desktop Frontier view. Chrome rejects mismatched file metadata after GitHub navigation, keeps partial-analysis warnings in view and holds the cancel button ahead of changing progress counts.

[Acceptance and release status](docs/development/v1.3.4-acceptance.md)

## 1.3.3 — Focus

- Open a source snapshot, select code or enter lines and read the explanation before requesting a graph. Structure and Trace request graph context when opened.
- Focused source analysis reuses the syntax tree and extracts semantic objects for the requested range and evidenced context. Unproven bindings stay unresolved.
- Repository graph checkpoints and bounded queries expose partial results and coverage while indexing.
- CLI learning accepts explicit file-byte budgets. MCP adds an inclusive line-range tool and a source-only stdio mode. Desktop can open a file range from its welcome screen.

See the [acceptance record](docs/development/v1.3.3-acceptance.md) for measurements and gate status.

## 1.3.2 — Performance

Publication status and approved downloadable assets are recorded in GitHub
Releases.

- Range-first analysis (`learning/range`): selection, line range, enclosing
  block, explicit file and repository projection. Requested range, effective
  ranges, expansion reasons (`enclosing_block`, `import_context`,
  `referenced_symbol`, …), coverage and profile are separate fields. Context is
  never presented as the user's selection, and partial snapshots never become
  complete analysis.
- The extension panel accepts start/end lines, pre-fills from a GitHub
  `#L10`/`#L10-L20` anchor (including 1-based `C` columns), prefers a live
  selection, refuses to start repository-wide analysis implicitly and shows
  scope, completeness, cache use and budget state.
- Requested and effective range columns follow the caller's declared coordinate
  unit (UTF-16 code units, characters or UTF-8 bytes); byte offsets are no longer
  returned for a UTF-16 request.
- Graph and learning share a content-hash-keyed Tree cache, so the default file
  flow no longer parses the same source twice. Control flow is built lazily at
  mechanism depth and reuses the cached tree.
- Range cache identity binds the snapshot content hash and observed ranges, the
  requested range, context policy, analysis profile, parser version and scope
  schema. Replacing a source evicts its entries; large full-file results are not
  cached.
- `.codeforge.toml` and other TOML documents are configuration documents: table,
  key and value tokens, config-entry statements and table blocks with exact
  spans. Declared programs, arguments and scripts are never executed. The
  Calligra fixed-SHA fixture is covered by an acceptance test.
- Source fetching streams through a `ReadableStream` reader, counts real UTF-8
  bytes, pre-checks `Content-Length`, cancels immediately when a file or shared
  repository budget is crossed, decodes UTF-8 in streaming mode and reports
  invalid UTF-8 instead of replacement characters.
- Cancelling an analysis now aborts the service-worker source fetch from its
  first network call, including repository info and tree requests. A retry no
  longer downloads alongside the abandoned analysis. A 300-file repository can
  still stall in the unbounded WASM graph summary; that repository-scale defect
  is recorded as `FAILED`/`NOT_VERIFIED` in the acceptance record.
- Regression tests: Calligra TOML ranges, Python/Rust/JS/TS/TSX range cases,
  range-cache reuse/invalidation, TOML duplicate/empty/nested/datetime/multiline/
  partial cases and streaming budget/concurrency/cancellation cases.
- Performance evidence and remaining `NOT_EXECUTED` gates are recorded in
  `docs/benchmarks/range-performance.md` and
  `docs/development/v1.3.2-acceptance.md`.

## 1.3.1 — Assurance

Publication status and approved downloadable assets are recorded in GitHub
Releases.

- Cache identity now binds owner, repository, revision, scope, path, content hash
  and, for private results, the account fingerprint. The IndexedDB store moves to
  format 2 so legacy repository-only entries are never reused; stored bundles are
  digest-checked on read.
- Learning anchor, token, statement and block IDs include the snapshot content
  hash. Projection, evidence and related queries reject anchors from a replaced
  file snapshot instead of applying stale coordinates.
- The parser stops descending past an AST depth of 1024 and reports an
  `ast_depth` diagnostic. Deeply nested hostile expressions no longer make
  per-node source positions quadratic.
- Service-worker messages and panel ports require this extension's own page; page
  context reports require this extension's content script on `github.com`.
- A `401` clears the session token and purges private cache entries. Rate limiting
  now also recognises `403` with `retry-after`. Private cache writes require a
  live token, and files above 2 MiB are rejected with a budget error.
- Content script: non-throwing URL decoding, one row scan per selection, coalesced
  report scheduling and guarded selection/snapshot paths for hostile DOM state.
  The token input is cleared after submit.
- Regression tests: hostile kernel/parser probes, cache and sender security tests,
  and a generated semantic corpus of 275 cases (55 per language, 1,375 checks)
  that is explicitly machine-authored. The authored 50-fixture corpus is
  unchanged.
- Verification evidence, including remaining `NOT_EXECUTED` and `BLOCKED` gates,
  is recorded in `docs/development/assurance-acceptance.md`.

## 1.3.0 — Lexis

Publication status and approved downloadable assets are recorded in GitHub
Releases.

- Multi-scale learning: snapshot-bound anchors for token, line, block, file and
  architecture, with `complete`/`partial`/`ambiguous`/`unknown`/`stale` status.
- One shared `SymbolResolver` for graph and token bindings. Unique lexical and
  import resolution only; same-name identifiers are never assumed equal.
- Bounded token, statement, block and control-flow extraction per file, cached by
  content hash and never persisted into the repository graph.
- D1–D4 bilingual explanations with evidence spans, knowledge references,
  navigation and explicit limitations for every scale.
- Chrome learning surface: precise UTF-16 selection mapping against GitHub's
  code/number columns, scale ribbon, zoom, symbol-resolution chip, related
  objects, capabilities and source peek. Partial renders and truncated files stay
  partial; later ranges are not renumbered to line 1.
- Kernel APIs and WASM smoke coverage for capabilities, inspect, project, zoom,
  explain, related and evidence; CLI `learn`; seven MCP learning tools.
- Authored semantic evaluation corpus: 50 original fixtures across Python, Rust,
  JavaScript, TypeScript and TSX, 450 checks.
- Reproducible v1.2.0/v1.3.0 CLI comparison over a generated 300-file corpus.
- Method block detection now preserves the nearest enclosing class through
  language-specific body nodes, and block-by-line selection includes declarations
  indented after the start of their line.

Known limitations and verification evidence are recorded in the user guides,
learning evaluation, benchmark reports and release-gate ledger. Version strings do
not certify release approval.

## 1.2.0

Publication status and approved downloadable assets are recorded in GitHub Releases.

- Chrome MV3 extension as the primary surface: side panel Lens, Structure, Trace
  and Learn on any supported GitHub file, with source-line evidence and click-to-
  highlight.
- Shared Rust kernel compiled to WebAssembly behind a length-prefixed C ABI;
  no second parser or graph implementation in TypeScript.
- Repository context through the GitHub API: cross-file calls and references,
  bounded graph, search, entry/reading route, directional impact and coverage
  disclosure; incremental batches, cancel and retry; repo/branch/commit buckets.
- Session-only token handling, SHA-256 fingerprint labels, private fetch denial
  without a read-only token, opt-in persistent private cache, purge on account
  change and no cross-account reuse.
- GitHub Turbo navigation tracking, selection-to-function resolution, bilingual
  light/dark side panel, and static graph views on Sigma.
- WASM smoke test, browser/native analysis parity test, Playwright E2E suite and
  measured browser timings.
- Native desktop, CLI and MCP share the same kernel changes and remain built,
  tested and packaged.

Known limitations and verification evidence are recorded in the user guides,
extension acceptance record, benchmark reports and release-gate ledger. Version
strings do not certify release approval.

## 1.0.0

- Deterministic multi-language source graph, incremental syntax cache and identity reconciliation.
- Six-level architecture/explanation mapping, Louvain communities and source-scoped impact queries.
- Original bilingual concept knowledge, safe local-only imports and progressive teaching.
- Shared-core CLI, bounded standard MCP tools and isolated semantic proposals.
- Tauri desktop with four graph modes, glass controls and adaptive 3D limits.
- Evidence-based tests, source accuracy fixtures, dependency notices and reproducible benchmarks.
