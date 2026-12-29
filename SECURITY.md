# Security policy

Do not post secrets, private code or exploitable details in public issues.
Use [GitHub private vulnerability reporting](https://github.com/styayur/glyphibe/security/advisories/new).
Stable status applies only to a release whose notes record completed gates.

## Browser extension

Renaissance starts every worker anonymously. Only an explicit submission
from the extension's own side panel can grant access. The password field
clears on submission. A token lives in worker memory only. Startup never
reads or validates a saved token or restores private cache consent. Worker
suspension, extension reload and browser restart require fresh authorization.
Earlier downloads including v1.4.1 used a different session policy. Revoke
unwanted credentials on GitHub before downgrading and use a clean profile.

The extension has no cookie permission, page-session replay, telemetry or
third-party endpoint. The worker sends the bearer header only to
`api.github.com`, validates the account with `/user`, omits ambient credentials
and rejects redirects. Public raw content can come from
`raw.githubusercontent.com`. The content script runs on `github.com` and
cannot request authenticated operations. The panel shows a short fingerprint.
Use only a short-lived fine-grained credential with Contents read access to
selected repositories. Do not share credentials, profiles or caches in reports.

Forget, a replacement and a current 401 immediately drop local authorization,
cancel pending validation and invalidate in-flight results. Opt-out also
rotates the source generation. A permission error, unavailable service or
rate limit cannot authorize a private cache hit. Each private hit requires
current consent, matching account, generation and source digest, and a
successful Git tree request for the revision. Only authenticated API source
can enter a private cache. Storage management receives only an opaque key,
size and visibility for each private entry. Rendered page text is still readable locally.

Legacy session removal, old preference removal and private IndexedDB cleanup
have separate pending, complete and failed states. Reauthorization waits
for all three operations. The cache transaction removes private metadata,
bodies and orphan bodies together. An interruption or storage failure can
leave readable data on disk. Keep private caching off on shared devices.
Use **Forget token** or **Retry disabling private cache** to retry. Only
revocation at GitHub disables a credential there. Restarting does not prove
erasure. See the [controlled validation scope](docs/development/private-repository-validation.md)
and [extension guide](docs/user-guide/browser-extension.md).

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
