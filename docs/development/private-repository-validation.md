# v1.3.1 private repository and token validation

Conclusion: `BLOCKED`. No authorized private test repository and no temporary
fine-grained PAT were supplied, so the real-credential matrix was not executed.
This document records what was executed without credentials, what is only code
reviewed, and the shortest recovery path. Nothing here is reported as a real
private-repository pass.

## Required test credential (not supplied)

- A dedicated temporary fine-grained PAT for one private test repository.
- Repository permissions: Contents read-only plus the mandatory Metadata read.
- No Contents write, no classic PAT, short expiry.
- Injected through the local `GLYPHIBE_TEST_PAT` environment variable; never
  pasted into the conversation, repository, logs or artifacts.
- The private repository name is supplied separately as `GLYPHIBE_PRIVATE_REPO`.

No existing token was revoked or inspected. Revoking a real token requires
explicit user authorization and was not attempted.

## Access matrix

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

## Token lifecycle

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

## Cache isolation

The cache key includes owner, repository, revision, scope, path, content hash
and account fingerprint. Private entries additionally require the live
fingerprint to be read. The store is recreated at version 2 so v1 entries cannot
be selected. A bundle digest is verified on read; mismatches delete the entry.
`apps/extension/tests/cache.test.ts` (6 tests) covers separate files, separate
content, separate accounts, commit-only repository identities and digest
changes.

Real account-A / account-B isolation over IndexedDB was not executed because
only one unauthenticated identity was available. That row remains `BLOCKED`.

## Recovery path

1. Create the temporary fine-grained PAT and private repository as above.
2. Set `GLYPHIBE_TEST_PAT` and `GLYPHIBE_PRIVATE_REPO` in the local shell.
3. Build WASM and `dist/` as in the acceptance record, then run:

   ```sh
   npm run test:e2e --prefix apps/extension -- -g "private repository|token mode"
   ```

4. Record the observed matrix, then revoke the temporary token only with the
   owner's explicit authorization.

Until then the private and multi-account gates are `BLOCKED`, not passed.
