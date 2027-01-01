# Private source and authorization verification

## Renaissance

**OUT_OF_SCOPE_BY_MAINTAINER** applies to real private repositories and real
account credentials. No external private integration result is claimed. Run
the extension tests in disposable Chromium profiles using only synthetic
accounts, intercepted API responses and public fixtures. The native CI
entry point is [CI](../../.github/workflows/ci.yml). Live public anonymous
retrieval remains a separate check.

| Event | Immediate access | Completion and recovery |
| --- | --- | --- |
| Worker starts, updates or restarts | Anonymous, consent off | Remove legacy data, never submit a saved token. Retry incomplete cleanup. |
| Verify or switch | Revoke old generation and abort validation and reads | After cleanup, verify the explicit submission. Commit only the current, unexpired attempt. |
| Enable cache | Require the generation displayed by the panel, authentication and successful cleanup | Reject delayed consent from a previous account. Bind metadata and body to this worker generation. Consent expires with the worker. |
| Repository batch fails | Abort sibling downloads on both request and port paths | A failed batch cannot fetch later files with replacement credentials. |
| Disable cache | Rotate source generation and deny reads and writes | Attempt preference removal and both IndexedDB stores. Retry on failure. |
| Forget or current 401 | Drop the credential, consent and in-flight work | Remove legacy data and private entries. Retry failed steps. Only GitHub can revoke remote access. |
| 403, 404, 429 or failed permission check | Deny the requested resource | Preserve status and rate limits. Never serve a private body as fallback. |
| All mutations refused | Anonymous after Forget, including subsequent workers | Every new grant requires its own successful cleanup and verification. Old disk bytes can remain. |

Run `npm test --prefix apps/extension` and `npm run test:e2e --prefix apps/extension`
against a built extension. [Startup tests](../../apps/extension/tests/startup.test.ts)
cover failed stores, late results, replay and aborts. [Chromium scenarios](../../apps/extension/tests/e2e/credential-cache.spec.ts)
stop the real service worker. The total refusal case uses a synthetic legacy
session and intercepts the API across restarts. On rc.1 it made two account
requests and returned to token mode. The expected result on rc.2 is one
explicit verification and anonymous mode after restart. The same-profile
restart test preserves a harmless display preference while dropping both
grants. [IndexedDB scenarios](../../apps/extension/tests/e2e/cache-upgrade.spec.ts)
also distinguish a failed list from an empty cache and force a transaction
failure after clearing metadata. Both stores must roll back together.

## Historical v1.3.1 matrix

The following tables describe v1.3.1, including its use of
`chrome.storage.session`. The [current policy](../../SECURITY.md) keeps
authorization in worker memory only. The live credential procedure below
has been retired.

### Access matrix

| Scenario | Expected | Status | Evidence |
| --- | --- | --- | --- |
| No token, private repository | Deny with `auth_required` | `NOT_EXECUTED` live; `CODE_REVIEWED` | `fetchSource` requires a token when repository info reports private; E2E `denies private repository analysis without authorization` is gated by `GLYPHIBE_PRIVATE_REPO` |
| Valid read-only token | Allow contents read | `BLOCKED` | E2E `reads an authorized private repository…` gated by both variables |
| Token without target repository permission | Deny | `BLOCKED` | 403 → `forbidden` message in `github()` |
| Token scoped to repository A, request B | Deny | `BLOCKED` | Same 403 path; no cross-repository reuse in the client |
| Expired token | Clear and explain | `SIMULATED` | 401 → `invalidateToken`, classification unit tests |
| Revoked token | Clear and explain | `SIMULATED` | 401 path; real revocation `NOT_EXECUTED` |
| Malformed token | Safe rejection | `SIMULATED` | `/user` validation returns 401 → `auth_invalid`; no token echo |
| Account loses repository permission | Stop using stale authorization | `CODE_REVIEWED` | Next API call returns 403/404; cached private data is account-keyed |
| Switch token | Purge old account data | `VERIFIED_LOCALLY` | `auth/set` purges private cache when the fingerprint changes |
| Clear token | Delete session private data | `VERIFIED_LOCALLY` | `auth/clear` → `invalidateToken` → `purgePrivateCache` |

HTTP status handling distinguishes:

- `401` → token rejected; token cleared and private cache purged.
- `403` with exhausted quota or a valid `retry-after` → `rate_limited`.
- `403` otherwise → `forbidden` (token lacks read access).
- `404` → `not_found` (missing, or private to the current identity).
- `429` → `rate_limited`.

`apps/extension/tests/security.test.ts` covers the classification helper;
the status-to-error mapping itself is `CODE_REVIEWED`.

### Token lifecycle

| Stage | Behaviour | Status |
| --- | --- | --- |
| Create and save | Validated against `/user`, fingerprint computed, stored in `chrome.storage.session` | `CODE_REVIEWED` |
| Session read | Startup re-validates the stored token; failures remove it | `CODE_REVIEWED` |
| Page or side-panel close | Session storage is owned by the browser session, not the tab | `CODE_REVIEWED` |
| Browser restart | Chrome clears session storage; startup finds nothing | `NOT_EXECUTED` on a real restart |
| Modify | New fingerprint → purge private cache before storing | `VERIFIED_LOCALLY` |
| Clear | Token removed, private cache purged, auth broadcast | `VERIFIED_LOCALLY` |
| Revoke remotely | Next request 401 → clear and purge | `SIMULATED`; real revoke `NOT_EXECUTED` |
| Account switch | Same as modify | `VERIFIED_LOCALLY` at unit level; real second account `BLOCKED` |
| Disable or uninstall extension | Chrome removes extension storage | `NOT_EXECUTED` |

`chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" })` is
applied at startup. The content script never receives the token; the panel shows
only a truncated fingerprint. The Settings input is cleared after submit.

### Cache isolation

The cache key includes owner, repository, revision, scope, path, content hash
and account fingerprint. Private entries additionally require the live
fingerprint to be read. The store is recreated at version 2 so v1 entries cannot
be selected. A bundle digest is verified on read; mismatches delete the entry.
`apps/extension/tests/cache.test.ts` (6 tests) covers separate files, separate
content, separate accounts, commit-only repository identities and digest
changes.

Real account-A / account-B isolation over IndexedDB was not executed because
only one unauthenticated identity was available. That row remains `BLOCKED`.
