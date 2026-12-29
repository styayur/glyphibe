# Security policy

Do not post secrets, private code or exploitable details in public issues.
Use [GitHub private vulnerability reporting](https://github.com/styayur/glyphibe/security/advisories/new).
Stable status applies only to a release whose notes record completed gates.

## Browser extension

The Renaissance worker records a denial before writing a session credential. A new token becomes usable only after verification and the final commit. A separate pending marker covers private cache opt-in. On restart the worker must be able to write to session storage before revalidating a retained credential. Interrupted writes, unavailable storage or stale authority generations must never be treated as a successful Forget. If both storage areas reject all writes and deletion, a previous token may survive. Revoke it at GitHub, close the browser session and retry cleanup. Do not share raw profiles, source caches or credential logs in reports.

The Chrome extension (`apps/extension`) has no cookie access, no page-session
replay and no third-party endpoints. Host permissions are limited to
`github.com`, `api.github.com` and `raw.githubusercontent.com`. The service
worker is the only component that talks to GitHub.

A token entered in the panel is validated against `/user`, stored in
`chrome.storage.session` with `TRUSTED_CONTEXTS` access and sent only as a
bearer header to `api.github.com`. The password input temporarily holds the value during entry and clears on
submission. The extension never sends it to the GitHub page, content script,
logs, telemetry, sync storage or test reports. API requests reject redirects
and omit ambient credentials. Forget clears the local session. Revoke the
credential separately on GitHub. The panel shows only
a truncated SHA-256 fingerprint and account label. Tokens without Contents:Read
are rejected by GitHub; private repository-wide analysis returns `auth_required`
without authorization and is denied when authorization cannot be verified.

Public source bundles may be cached in IndexedDB. Private bundles are rejected
unless the user explicitly enables persistent private cache; disabling it,
forgetting the token, changing accounts or starting with the setting off purges
private entries. Disabling persistence invalidates earlier private bundles
even if persistence is later enabled again. A failed storage operation can
leave older data or preferences on disk. Retry cleanup before relying on it
and revoke the credential on GitHub if session removal cannot be confirmed.

Forget writes a local denial flag before deleting the session token. A worker
that sees this flag skips validation of the retained value. Only a validated
replacement after private cleanup can lift the flag. If the flag write and
removal fail, the worker also attempts to overwrite the session value.
Cache opt-out sets a separate session denial before writing the preference
and attempts to remove a stale preference if the write fails. A worker restart
retains this session denial. A browser session reset loses it along with the
token. Without a token, private access requires fresh authorization and a
successful purge. Check the preference before signing in again.

These stores have no shared atomic commit. If all denial and removal paths
fail or the worker dies before any denial commits, a later worker can see the
old authorization, preference and rows. A still-valid token could work again.
An alert means cleanup is unconfirmed. Stop using private sources, revoke
the token at GitHub and retry cleanup before resuming. Local flags do not
erase disk copies or invalidate a credential at GitHub.

Cache keys include repository, revision and scope. See the
[extension guide](docs/user-guide/browser-extension.md).

The extension treats all GitHub content, including file names, comments and
README text, as untrusted data. It does not execute analyzed code, install
dependencies or follow instructions found in source. The content script only
reads rendered code and line numbers and toggles a highlight class.

Source-only learning binds each query to the file path, revision, content hash and observed lines.
An explicit repository index runs in its own worker. Manifest entry hints affect file order only.
The native range tool reads supported files under the selected root using the discovery ignore rules,
link and reparse-point checks and a bounded UTF-8 reader.

## Analyzer boundaries

The analyzer treats repositories as data. It does not run their programs,
install dependencies, execute package scripts, launch language servers or send
source to a model. Git is invoked only for read-only revision metadata with
separate arguments. File discovery does not follow symlinks; source retrieval
and cache storage validate containment and reject linked/reparse paths.

Knowledge imports are an explicit network action, bounded to validated public
GitHub repository endpoints with redirects disabled. Text remains untrusted
local data and never becomes instructions, executable code or a redistributable
default knowledge entry. The offline core has no network requirement.

Tauri exposes selected-repository operations without a shell plugin. MCP is
stdio-only, reads one chosen index and enables isolated proposal writes only
when the owner passes `--allow-proposals`. It does not edit source or replace
observed facts. The host/Agent is responsible for protecting its local session.

Static analysis is incomplete for reflection, dynamic dispatch, dependency
injection and unproven cross-language bridges. Unresolved diagnostics are part
of the result. Reachability is not a vulnerability verdict or failure probability.
Path checks reduce accidental access; the application is not a sandbox for
executing hostile software. It never offers that execution as an analysis step.
