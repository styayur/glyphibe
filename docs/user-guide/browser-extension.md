# Browser extension

The Glyphibe Chrome extension is the primary surface. It reads the GitHub
file you are already viewing, analyzes it locally in WebAssembly and shows an
evidence-bearing side panel: token, line and block learning, structure, trace and
concept learning. The extension never sends source to a model or a third-party
service.

Source version **1.3.3**, manifest version 3, minimum Chrome 116. The release
asset is `Glyphibe-1.3.3-chrome-extension.zip`; the zip has `manifest.json` at
its root.

## Install from the release zip

The package is not published in the Chrome Web Store. Install it as an
unpacked developer-mode extension:

1. Download `Glyphibe-1.3.3-chrome-extension.zip` and `SHA256SUMS` from
   [Releases](https://github.com/styayur/glyphibe/releases).
2. Verify with `Get-FileHash .\Glyphibe-1.3.3-chrome-extension.zip -Algorithm SHA256`
   and compare the full hash with the `SHA256SUMS` entry.
3. Extract the zip to a folder you keep; do not delete it while the extension is
   loaded.
4. Open `chrome://extensions`, enable **Developer mode**, choose **Load
   unpacked** and select the extracted folder.
5. Open any supported file on `github.com`. Click the Glyphibe toolbar icon to
   open the side panel. Chrome 116+ also opens it from the side-panel picker.

Chrome can disable developer-mode extensions at startup. Re-enable or reload the
extension from `chrome://extensions`; the analysis cache survives reloads.

## What the panel shows

- **Learn by selection** – select a word in the rendered file. The panel
  identifies the token, its syntax role, one provable static binding and a
  bilingual explanation at depths D1–D4. The scale ribbon moves to the physical
  line, enclosing block, file and architecture while keeping the same snapshot.
  Status chips distinguish `complete`, `partial`, `ambiguous`, `unknown` and
  `stale` anchors.
- **Structure** – searchable nodes for the current scope. Frontier/Dense/Cluster
  graph views use the same graph data; selecting a node follows it in the page.
- **Trace** – bounded call tracing and directional impact reachability. These
  are possible dependencies, not failure probabilities.
- **Learn** – bundled bilingual concept explanations, questions, hints and
  answers. No network call and no generated text.

A multi-line selection opens at block scale; selecting a single word opens at
token scale. Evidence and limits quote exact source spans and the snapshot
content hash. A partially rendered page stays `partial` and a later visible range
is never relabelled as line 1. The panel follows GitHub Turbo navigation without
a page reload.

## Range-first analysis

The panel has an **Analysis scope** control: Selection, Line range, Enclosing
block, Current file and Repository projection, with Start/End line inputs,
**Analyze** and **Use page selection**.

- A live GitHub selection fills the range and is preferred when analysis starts.
- A GitHub URL anchor such as `#L10` or `#L10-L20` prefills the range; columns in
  `#L10C3-L12C8` are read as well.
- Invalid or out-of-file lines are rejected before any analysis. Opening a file
  alone opens the range input. Structure and Trace start a file graph on demand.
- Results separate the requested range from named context. Each context row says
  why it exists (`enclosing_block`, `import_context`, `referenced_symbol`,
  `configuration_table`, …) and can be revealed in the page. `complete` means the
  request is fully covered by a complete snapshot; otherwise the panel says
  partial and why.
- Switching scope or editing the range cancels the stale result: an older
  response cannot overwrite a newer request.

`.codeforge.toml` files are shown as configuration documents: tables, keys and
values with exact lines. A "configuration document" chip and the notice that
declared programs and scripts are never executed accompany the result. JSON and
YAML are not supported and are reported as unsupported.

## Scope

- **Range** is the default. Open a selection or enter lines to get a learning result. **File** explicitly requests the visible file graph. The content script reads the
  rendered source from the page, so this works offline and while the GitHub API
  quota is exhausted.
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
- Enter the token only in the panel's **Settings**. It is kept in
  `chrome.storage.session`, whose access is restricted to trusted extension
  contexts. It is sent only by the service worker to `api.github.com`, never to
  the page, content script, DOM, logs, telemetry or sync storage.
- The panel identifies a stored token by a truncated SHA-256 fingerprint and
  account label, never by the token value. **Forget token** clears the session
  entry and purges private cache entries.
- If the token changes, the service worker purges private cache entries before
  accepting the new account. Private results are not shared across accounts,
  repositories or commits. When authorization cannot be verified the private
  path is denied.

## Privacy and caching

- Analysis runs in a dedicated Web Worker containing the shared Rust Graph API
  compiled to WebAssembly. No source leaves the browser.
- Public results may be stored in IndexedDB keyed by repository, revision and
  scope. The cache view lists entries and can delete one or purge all.
- Within a session, parsed syntax and range analyses are cached in memory. A
  range entry is tied to the file content hash, observed lines, requested range,
  context policy, analysis profile and parser version; changing the source or
  range creates a different entry. These caches disappear when the extension
  session ends and are never reused across accounts.
- Private results are not written to IndexedDB by default. Enabling
  **Persistent private cache** in Settings is an explicit opt-in and stores
  decrypted private analysis on this device; leave it off on shared machines.
  Disabling it, forgetting the token or changing accounts purges private
  entries. On startup, private entries are purged while the setting is off.
- The extension has no telemetry, analytics, remote configuration or
  third-party requests. Host permissions are limited to `github.com`,
  `api.github.com` and `raw.githubusercontent.com`.

## Limits and honest status

- GitHub's line DOM changes over time. The content script reads the rendered
  code and line-number columns and marks partial reads; a major GitHub redesign
  can break selection until selectors are updated.
- Explanation and trace are static analysis. Reflection, dynamic dispatch,
  Monkey-patched calls, path aliases, re-exports and cross-language bridges are
  incomplete and remain explicit diagnostics.
- The extension cannot analyze private pages that the current GitHub session
  cannot render, nor repositories the user is not authorized to read.
- Automated acceptance runs on Playwright's bundled Chromium (same engine as
  Chrome) because branded Chrome 137+ ignores `--load-extension`. Manual
  install in Chrome follows the steps above; the packaged manifest is the same.
  See [extension acceptance](../development/extension-acceptance.md) for the
  exact executed and `NOT_EXECUTED` checks.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| Panel says no GitHub context | Open a `github.com` file, then reload the page once so the content script attaches. |
| Token rejected | Create a fine-grained token with Contents: Read for the repository; tokens without it are reported as forbidden. |
| Rate limit | Wait for the reset, enter a token, or stay in file scope (no API call). |
| Repository analysis is partial | Read the coverage line: budgets, truncated trees, LFS, submodules and unsupported files are listed. |
| Blank panel after an extension update | Reload the extension and refresh the GitHub tab. |
