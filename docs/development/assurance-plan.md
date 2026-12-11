# v1.3.1 assurance plan

Scope: independently prove that the Glyphibe v1.3.0 multi-scale learning surface
works as designed, safely and reliably, and fix only defects that the evidence
exposes. No feature work, no threshold changes and no test removals. This plan
was written before the acceptance results were recorded.

## Baseline

| Item | Value |
| --- | --- |
| Stable baseline | Glyphibe v1.3.0 — Lexis |
| Tag | `v1.3.0` at `1d245c2e17a228c058d87fac1f9a9fd692bdc547` |
| `main` at start | `6c3edd5cedc022c57de8c50ea446af61388a91d9` |
| Working branch | `assurance/v1.3.1` |
| Target release only if code fixes require delivery | Glyphibe v1.3.1 — Assurance |

## Test environment

| Item | Value |
| --- | --- |
| Host OS | Windows 10.0.26300, x64 |
| Rust | 1.98.1, host target `x86_64-pc-windows-gnu` (this host cannot link MSVC) |
| Node.js | 24.22.1 |
| Playwright Chromium | 159 (bundled), panel document opened as a tab |
| Branded Chrome | Not automated; Chrome 137+ ignores `--load-extension` |
| Network | Real GitHub public fixtures; no anonymous burst requests |
| Credentials | None supplied; `GLYPHIBE_TEST_PAT` never observed in the environment |

## Phases and gates

1. Chrome native acceptance: packaged extension in an isolated profile, panel
   behaviour on live GitHub, native copy/link/scroll interactions. Branded Chrome
   side panel is recorded manually or `NOT_EXECUTED`.
2. Public repository acceptance: small/medium/large repositories, rate-limit vs
   permission classification, cancel/resume, cache, offline recovery.
3. Private repository security: fine-grained read-only PAT matrix, token
   lifecycle, `chrome.storage.session` access, IndexedDB isolation by account,
   repository, revision, scope, path and content hash.
4. Hostile DOM and input: malicious names, HTML/SVG injection, long strings,
   bidi and combining characters, hostile pages, malformed URLs, message floods.
5. Lexis semantics: token/line/block/file/architecture continuity, CFG honesty,
   D1–D4, independent evaluation with at least 250 cases and 50 per language.
6. Performance and stability: 100/1k/5k/20k-line files, 30 samples per micro-op,
   p50/p95/max, cold analysis budget, no repeated WASM init, bounded queues.
7. MCP, CLI and desktop: real stdio client, `learn`, D1–D4, unsupported input.
8. Defect handling: P0–P3 classification, regression test per fix, no lowered
   gates, no deleted tests, no unrelated refactors.
9. Documentation and evidence: exact status vocabulary below, no simulated result
   promoted to a real-environment pass.
10. Governance: feature branch, PR, required checks, existing merge policy, no
    admin bypass, no force push, no history rewrite, no tag or release edits.
11. Conditional release: publish v1.3.1 only when the fixes change delivered
    binaries; never invent code changes to justify a version.

## Status vocabulary

| Status | Meaning |
| --- | --- |
| `VERIFIED` | Executed and passed in the real target environment. |
| `VERIFIED_LOCALLY` | Executed and passed on this host, not the hosted/distributed environment. |
| `CODE_REVIEWED` | Inspected only; no execution. |
| `SIMULATED` | Mocked inputs or API responses only. |
| `NOT_EXECUTED` | Not run. |
| `NOT_VERIFIED` | Attempted or configured without a passing result. |
| `BLOCKED` | Cannot proceed without missing authorization or hardware. |
| `FAILED` | Executed and did not pass. |

`SIMULATED` and `VERIFIED_LOCALLY` are never reported as real-environment
`VERIFIED`. Missing evidence is never converted to `PASS`.

## Known constraints going in

- No private test repository and no temporary fine-grained PAT were supplied.
  The private matrix therefore starts as `BLOCKED`; mocked classification and
  code review proceed in the meantime.
- Branded Chrome 137+ ignores `--load-extension`; automation uses Playwright
  Chromium with the panel document as a tab. That is not the native side panel.
- The host cannot link MSVC, so Windows release candidates come from the hosted
  `windows-latest` CI job.
- Anonymous GitHub API quota is shared; only a few real requests are made and
  rate-limit behaviour is tested deterministically with mocks.

## Defect policy

- P0 (security/data corruption) and P1 (incorrect results) are fixed before
  release.
- P2 is fixed when it affects stable use; otherwise recorded with a follow-up.
- P3 is recorded for later.
- Every fix carries a regression test. Existing tests are never deleted or
  weakened to pass.
