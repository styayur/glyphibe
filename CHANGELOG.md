# Changelog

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
