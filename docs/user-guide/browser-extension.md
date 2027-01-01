# Browser extension

See [Spectrum](spectrum.md) for repository expansion, patch review and local context export.

Select a name, an operator or several lines in a GitHub file. The side panel explains the selection locally. It can tell you what a statement reads, where a name is defined or what may depend on a function. No account or model key is needed for public source.

Renaissance uses Manifest V3 and requires Chrome 116 or newer. The source version builds `Glyphibe-2026.12.0-chrome-extension.zip`. The ZIP has `manifest.json` at
its root.

## Reading with Renaissance source builds

Open a file and choose a token. Press **Ctrl+K** (⌘K on macOS) or use the search icon. Type a symbol to search this snapshot, or move with the arrow keys to callers, callees, impact, learning or repository expansion. Enter opens the result. Escape returns to the reader. Source links use the reported path and lines. Open the advanced graph only when needed.

Expand a repository to see the coverage of the current batch. Cancel when the required evidence arrives. Retry after a rate limit or incomplete download and check the revision and coverage again. A partial answer does not prove that a symbol has no other callers. Open ⓘ to change language, select light, dark or system appearance, inspect cache entries and manage authorization. Keep private persistence off unless you accept local storage of source.

## Install from the release zip

The package is not published in the Chrome Web Store. Install it as an
unpacked developer-mode extension:

1. Download the Chrome extension ZIP and `SHA256SUMS` from
   [Releases](https://github.com/styayur/glyphibe/releases/latest).
2. Use the version on the release page in place of the example filename.
   Verify with `Get-FileHash .\Glyphibe-2026.12.0-chrome-extension.zip -Algorithm SHA256`
   and compare the full hash with the `SHA256SUMS` entry.
3. Extract the zip to a folder you keep; do not delete it while the extension is
   loaded.
4. Open `chrome://extensions`, enable **Developer mode**, choose **Load
   unpacked** and select the extracted folder.
5. Open any supported file on `github.com`. Click the Glyphibe toolbar icon to
   open the side panel. Chrome 116+ also opens it from the side-panel picker.

Chrome can disable developer-mode extensions at startup. Re-enable or reload the
extension from `chrome://extensions`. Public cache entries can survive reloads.
Private caching requires fresh authorization and consent after a restart.

## Build from source

On Linux, use Rust 1.98.1 through rustup, Node.js 24 and the WASI SDK.
Set `WASI_SDK_PATH` to the SDK directory containing `bin/clang` and
`bin/llvm-ar`. The [extension job](../../.github/workflows/ci.yml) pins the
Linux x64 SDK archive and checksum. Start at the repository root.

```sh
cargo fetch --locked
./scripts/build-wasm.sh
cd apps/extension
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

With a custom Cargo target directory, set `GLYPHIBE_WASM` to the absolute
path of `wasm32-unknown-unknown/release/glyphibe_browser.wasm` under that
directory before running `npm run build`. Load `apps/extension/dist` in
developer mode for local testing. For distribution, `npm run package`
in `apps/extension` adds the license files and writes a ZIP and
`SHA256SUMS` under `artifacts`. Set `SEVEN_ZIP` to the 7-Zip executable
on Linux.

## Start with a question

Open [the public Python example](https://github.com/styayur/glyphibe/blob/1ddbf69e2f73876f7ef725ca269ffca5b43b0025/tests/fixtures/python/main.py#L23). At line 23, `calculate(value)` supplies the value assigned to `base`.

1. Double-click `calculate`. Use **Go to definition** when the binding is confirmed. **Source** highlights the supporting lines on GitHub. Expand the evidence to read a short extract.
2. Choose **Block** to read the function's parameters and possible returns. **Who calls this function?** requests the graph. Possible dependencies describe what to review, without guaranteeing a particular failure.
3. Choose **File** for a directory of declarations. **Architecture** starts with module references from this file. For a wider search open **Explore further**. Repository analysis is explicit and cancellable.
4. Select a term for a short definition or continue to the learning path. Change language, theme, authorization or cache settings under **Information and settings** (ⓘ). The same entry contains analysis details.

## Choose a range

A live selection wins over an old GitHub line anchor. A single word opens in Token. A multi-line selection opens in Line, with operations across the requested lines. GitHub anchors such as `#L10-L20` and `#L10C3-L12C8` also work. With no selection, enter inclusive start and end lines. **Choose lines** reopens the form. A manual range is distinct from context added to find an enclosing block, declaration, import or configuration table. Invalid inputs show an error.

For a TOML file, choose **File** for all visible tables and fields or select one key to see its type and neighbors. In the [Calligra example](https://github.com/styayur/calligra/blob/583590dd6e3c2ca010de9d54a616dae46b917a55/.codeforge.toml#L3), `args` belongs to `commands.syntax`. Its string array and the adjacent `program` suggest Python arguments. Only the consuming application determines the behavior. Glyphibe never runs the command or assumes the script exists. JSON and YAML remain unsupported.

## Scope

- **Range** and **File** use rendered source locally when available. A partial page stays partial. If a supported file has no page text, the extension can request it from GitHub. The reader keeps GitHub's physical line numbers. A new selection supersedes an older response. Changing files via Turbo navigation invalidates the previous snapshot.
- **Repository** fetches the recursive tree and supported files through the
  GitHub API. Defaults: 300 files, 2 MiB per file, 24 MiB total. Larger trees,
  submodules, LFS pointers, binaries and unsupported languages are disclosed in
  the coverage line and skipped, not silently analyzed.

Only Python, Rust, JavaScript, TypeScript/TSX and TOML configuration documents
are parsed. Repository source is read as a stream: limits apply to actual UTF-8
bytes, the reader is cancelled as soon as a per-file or cumulative budget is
crossed, and a server that understates `Content-Length` cannot bypass the
budget. The repository budget is bounded and cancelable; after cancel, **Retry**
starts a fresh analysis. Selecting a range does not make the network download
only those lines: repository scope still fetches whole supported files, and the
panel never claims otherwise.

## Authorization

- Without a token the extension uses anonymous requests: public repositories,
  60 requests per hour per IP. Rate-limit errors are reported with the reset
  value when GitHub supplies it.
- Repository-wide analysis of a private repository requires a read-only token.
  Use a fine-grained personal access token limited to the intended repositories
  with **Contents: Read**.
- In Renaissance, enter the token only in **Information and settings**.
  The field clears on submission. Only the background worker keeps the
  credential in memory. It sends the token only to `api.github.com`.
  If Chrome stops the worker, enter the token again. The panel shows a
  short fingerprint. Each replacement cancels previous authorization.
- **Forget token** immediately stops local access. It separately attempts
  to remove old session data, old preferences and private cache entries.
  An alert means a cleanup step needs attention. Revoke the credential
  separately on GitHub. Version 1.4.1 used its
  [earlier session policy](https://github.com/styayur/glyphibe/blob/v1.4.1/SECURITY.md).

## Privacy and caching

- Analysis runs in a dedicated Web Worker containing the shared Rust Graph API
  compiled to WebAssembly. Analysis does not upload source. Review any context you choose to export before sharing it.
- Public results may be stored in IndexedDB keyed by repository, revision and
  scope. Private entries show only their size and privacy label. Delete an
  individual entry or use **Delete everything** to clear both stores together.
  If storage cannot be verified, retry the read. An unavailable list does not
  establish that cleanup succeeded.
- Within a session, parsed syntax and range analyses are cached in memory. A
  range entry is tied to the file content hash, observed lines, requested range,
  context policy, analysis profile and parser version; changing the source or
  range creates a different entry. These caches disappear when the extension
  session ends and are never reused across accounts.
- Private results are not written to IndexedDB by default. Enabling
  **Persistent private cache** under ⓘ is an explicit opt-in and stores
  decrypted private analysis on this device; leave it off on shared machines.
  Each worker starts with this setting off. Disabling it, forgetting a
  token, changing accounts or starting a new worker triggers private
  cleanup. A private cache hit still requires a live permission check.
- If cleanup is unconfirmed, stop reading private sources. Check browser
  storage and use **Forget token** or **Retry disabling private cache** under
  ⓘ. Revoke an affected token at GitHub. A restart is not proof of deletion.
  A failed cleanup can leave readable data on disk. See the
  [storage failure limits](../../SECURITY.md#browser-extension).
- The extension has no telemetry, analytics, remote configuration or
  third-party requests. Host permissions are limited to `github.com`,
  `api.github.com` and `raw.githubusercontent.com`.

## Limits and honest status

- GitHub's line DOM changes over time. The content script reads the rendered
  code and line-number columns and marks partial reads; a major GitHub redesign
  can break selection until selectors are updated.
- Explanation and trace are static analysis. Reflection, dynamic dispatch,
  monkey-patched calls, path aliases, re-exports and cross-language bridges are
  incomplete and remain explicit diagnostics.
- The extension cannot analyze private pages that the current GitHub session
  cannot render, nor repositories the user is not authorized to read.
- The [native Chrome record](../development/lucidity-chrome.md) covers the browser's real side panel. The [paired measurements](../benchmarks/lucidity-performance.md) use separate Chromium tabs for repeatability.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| Panel says no GitHub context | Open a `github.com` file, then reload the page once so the content script attaches. |
| Token rejected | Create a fine-grained token with Contents: Read for the repository; tokens without it are reported as forbidden. |
| Rate limit | Wait for the reset or analyze supported text already visible in the current file. |
| Repository analysis is partial | Read the coverage line: budgets, truncated trees, LFS, submodules and unsupported files are listed. |
| Blank panel after an extension update | Reload the extension and refresh the GitHub tab. |
