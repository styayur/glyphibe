# Spectrum engineering plan and independent answer key

Frozen before implementation on 2026-12-16 against d2e818a (documentation over
Lucidity 2e4ab2a). The [closeout](v1.3.4-lucidity-closeout.md) records no open
release blocker. Codex owns this investigation of both cold start (worst
1071.9 ms) and transient allocation (median 10.42 MB before GC, retained p95
4.19 MB). Keep Lucidity raw measurements intact. Measure explicitly requested
repository work separately. Keep ordinary reading off the repository path.

## Questions and required evidence

- S0. Resolve only a unique static binding. Preserve the alias at its use site
  and the original declaration span. Follow named forwarding through Python
  packages, Rust pub use and ES export clauses. In each language reject
  ambiguous modules or duplicate targets. Include JS, TS and TSX. Check
  imported callbacks, namespace access, shadowing, cycles and dynamic dispatch.
  TOML is inert. Require repeatable CLI, MCP and WASM results and visible
  admitted/omitted counts and limits.
- S1. For entry -> middle -> leaf, leaf has middle as direct caller and
  entry at distance two. A depth-one query must disclose truncation. A call
  cycle must terminate. A same-named decoy and computed dispatch have no edge.
  Recheck with the leaf omitted. Missing evidence cannot establish safety.
- S2. Explain what the selected file defines and what its functions call,
  show at most three nearby relations by default, label possible routes,
  cite each claim, leave business purpose and runtime unknown. Check the
  meaning, direction and locations against the independent readings below.
- S3. Treat unified patches as untrusted input. A change inside leaf should
  suggest rechecking middle through the call site. Exclude unchanged context
  and decoys. Exercise creations, deletion, rename, malformed counts, unsafe
  names, limits and stale or absent files. No commands or patch payload in
  exports. Check MCP structured output and legacy clients.
- S4. Preserve the five scales, first-screen explanation, settings entry,
  source links and explicit expansion. Inspect branded Chrome SIDE_PANEL,
  record geometry, screenshots, resource measurements and regression checks.
  Include a local, user-initiated context handoff. No automatic transmission.
  Keep private, participant, full accessibility, hosted and release gates
  separate. Review additive tool contracts before freezing a candidate.

## Public source readings

Read directly with git show and git grep before running Spectrum. These
expectations are independent of the resolver, authored by the implementing
agent, without human or independent third-party validation. Use only named
files, retaining their relative paths. Revisions are fixed, never floating.

| Public repository and commit | Expected answer and non-claim |
| --- | --- |
| styayur/Skimmer-Scraper 93b95ed48bebedaa9684007ce58ba66b24b283a5 | src/flight/controlSettings.ts imports clamp L1 and calls it at L39 and L59 from src/core/math.ts L13. The latter use bounds a scaled magnitude before multiplying by sign. Do not assert a flight outcome. |
| styayur/calligra d32f93fc96e710c6f4b7dcf4924dc49239dd26d6 (root apps/api) | app/cli.py L31,133,154 and app/database.py L59 call app/config.py get_settings L57. Database construction reads database_url. The setting value and successful connection are unknown. |
| styayur/codeforge-engine 9c04c556fea242d70f41719d7bcf816c181525c9 | crates/codeforge-cli/src/main.rs L569,1390,1535 refer to diagnostics_to_sarif in crates/codeforge-protocol/src/lib.rs L1695. Require manifest evidence to cross a package boundary, otherwise report unresolved. FleetOperation aliases FleetCommand. No assertion of execution. |
| styayur/glyphibe 2e4ab2a24eae6a79a1d0c1eb84e3dea235f79df3 | Keep tests/fixtures language answer keys unchanged. Python main.py L23 calls calculate L4. |

Use generic authored counterexamples alongside these small slices. Compare
outputs across transports at identical coverage. Record residual errors
directly. No change to release identities, stored graph schema or anchor IDs.
