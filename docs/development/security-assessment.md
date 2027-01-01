# v1.3.1 security assessment

Evidence snapshot 2026-12-11 over baseline `1d245c2` (v1.3.0) plus the
`assurance/v1.3.1` fixes. No token, private source, account identifier or
provider response is reproduced here. Every finding below names the code path
and the regression test that now guards it. Status vocabulary follows the
[assurance plan](assurance-plan.md).

The token and storage details below apply to v1.3.1. See the
[current security policy](../../SECURITY.md) for worker-only authorization
and cleanup after a restart.

## Trust boundaries

| Boundary | Trusted side | Untrusted side | Control |
| --- | --- | --- | --- |
| GitHub page ↔ content script | Extension content script | Page DOM, URL, selection, rendered rows | Read-only parsing of known selectors; no page script execution; no `innerHTML` from source |
| Content script ↔ service worker | `context/report` from the extension's own content script on `https://github.com/` | Any other sender | `isGitHubContentScript(sender, chrome.runtime.id)`; other message types require `isExtensionPage` |
| Side panel ↔ service worker | Extension page (`chrome-extension://<id>/`) | Web pages, extension iframes from other origins | `isExtensionPage` for messages and `panel` ports |
| Panel ↔ WASM worker | Length-prefixed ABI (`gb_alloc/gb_free/gb_release/gb_call`) | Forged anchors, coordinates, IDs | Snapshot identity checks in `glyphibe-learning`; bounded inputs in the parser |
| Service worker ↔ GitHub API | Read-only contents API | Repository names, paths, commit refs, API errors | URL encoding, 2 MiB file budget, 401/403/404/429 classification, no automatic retry loop |
| Service worker ↔ IndexedDB | Account-scoped cache entries | Cached bundles from other accounts or revisions | Account + repository + revision + scope + path + content-hash keys, bundle digest, format version |

## Token handling

- The PAT is persisted only in `chrome.storage.session` and the area is set to
  `TRUSTED_CONTEXTS` at startup (`background.ts` `startup`). Content scripts and
  page scripts cannot read session storage.
- The status surface exposes only a truncated non-secret fingerprint
  (`token-<8 hex>`), never the token.
- The Settings form clears the input after submit, so the secret does not remain
  in the panel DOM (`Settings.tsx`).
- A `401` from the API now calls `invalidateToken()`: the session token is
  removed, private cache entries are purged and the auth state is broadcast
  (`background.ts` `github`). Previously a rejected token stayed in the session.
- Switching to a different fingerprint purges private cache before the new
  token is stored; clearing the token and disabling persistence purge the same
  entries.
- No code path logs the token, writes it to IndexedDB or includes it in an error
  message. The GitHub request header is built inside `github()` only.

Residual risk: `chrome.storage.session` is readable by the extension's own
trusted contexts by design. A compromised extension build or an attacker with
the user's OS session is outside this boundary. There is no hardware-backed
secret store.

## Private cache isolation

The v1.3.0 cache key was `owner/repo@revision#scope`; a second file in the same
repository and revision could collide with the first, and the stored record did
not carry an account or content hash. The v1.3.1 cache now derives every key from
`[owner, repo, revision, scope, path, contentHash, account]` (`shared/cache.ts`),
where `contentHash` is the SHA-256 of the file source for file scope and the
immutable commit SHA for repository scope.

Additional controls:

- The IndexedDB store is recreated at version 2, so v1 legacy entries can never
  be selected by the new reader.
- Private entries are keyed with the token fingerprint and are readable only
  while the same fingerprint is active (`ownedByCurrentAccount`). An entry from
  account A is not returned to account B even when the repository name matches.
- The stored bundle is hashed with `bundleDigest`; a mismatch deletes the entry
  instead of serving it as evidence.
- Unknown page visibility (`privateView !== false`) is cached as private, so a
  public cache key can never hold content that might be private.
- Private persistence is off by default. `cachePut` rejects private entries
  without an enabled persistent cache and without a session token. Enabling the
  option is a local-retention choice; disabling it purges private entries.
- Account fingerprinting is a cache-partition label, not encryption. The
  IndexedDB contents are not encrypted at rest and the documentation does not
  claim otherwise.

## Defects fixed in this cycle

| Level | Defect | Fix | Regression evidence |
| --- | --- | --- | --- |
| P1 | Cache identity ignored file path and content hash; same-repo entries could cross files | Identity now includes scope, path and content hash; store version 2; digest verified on read | `apps/extension/tests/cache.test.ts` |
| P1 | Private cache entries were not partitioned by account fingerprint in the key | Private keys include the fingerprint; reads require the live fingerprint | `cache.test.ts`, `security.test.ts` |
| P1 | Stale anchors from a replaced snapshot were applied to `project`/`evidence`/`related` | Anchor IDs include the content hash; operations reject mismatched snapshots | `anchor_from_a_replaced_snapshot_is_rejected` |
| P1 | Deeply nested hostile expressions caused quadratic parse cost | AST depth budget 1024 with an `ast_depth` diagnostic; cache version bumped | `nesting_budget_is_disclosed_not_silent`, parser tests |
| P1 | API messages were accepted from any sender | Sender/target validation for content-script reports, panel requests and ports | `security.test.ts` |
| P2 | A `401` left the rejected token in the session | `invalidateToken` clears the token, purges private cache and broadcasts | `security.test.ts` (classification), code path reviewed |
| P2 | `403` with `retry-after` was not classified as rate limiting | Shared `isRateLimited` covers 429 and both 403 shapes | `security.test.ts` |
| P2 | Oversized files were read before any budget check | `fetchFile` rejects text above 2 MiB with a `budget` error | Code path reviewed; `security.test.ts` |
| P2 | Cache reads did not detect corrupted or partially written bundles | `bundleDigest` compared on read; mismatched entries deleted | `cache.test.ts` |
| P2 | Private entries could be written without a live token | `cachePut` requires a session token for private visibility | `cache.test.ts` |
| P2 | Malformed percent escapes in the URL threw in the content script | `safeDecode` keeps the raw text | `content-selection.test.ts` |
| P2 | Selection reads rescanned every code row repeatedly and reported per event | Rows read once per selection; reports coalesced at 120 ms | `content-selection.test.ts` |
| P3 | Detached or mid-mutation ranges could throw | Selection and snapshot construction degrade to `null` | Reviewed; hostile tests cover adjacent input |

## Private repository matrix

The live matrix remained `BLOCKED` because the test lacked an authorized
private repository and a temporary fine-grained token. No existing token
was revoked. See the [v1.3.1 matrix](private-repository-validation.md#historical-v131-matrix)
for simulated and code-reviewed results.

## Status

| Area | Status |
| --- | --- |
| Trust-boundary review and fixes | `CODE_REVIEWED` and `VERIFIED_LOCALLY` for the unit-level controls |
| Token handling code review | `CODE_REVIEWED`; live token lifecycle `BLOCKED` |
| Cache isolation logic | `VERIFIED_LOCALLY`; real double-account isolation `BLOCKED` |
| Rate-limit and error classification | `SIMULATED` with deterministic mocks; a few real public calls only |
| Hostile input | `VERIFIED_LOCALLY` (see [hostile-input-validation.md](hostile-input-validation.md)) |
