# Glyphibe

**Understand what AI builds. From a single token to an entire system.**

**Spectrum development branch** · [Follow a call across files, review a Git diff and export cited context](docs/user-guide/spectrum.md). See the [native Chrome screenshots and open gates](docs/development/spectrum-acceptance.md). The published Lucidity download below remains v1.3.4.

Select unfamiliar code on GitHub. Glyphibe opens a plain-language explanation in Chrome's side panel. Follow a definition, check who calls a function or see what a change could affect. Every step keeps the source within reach.

Try [line 23 of the Python example](https://github.com/styayur/glyphibe/blob/1ddbf69e2f73876f7ef725ca269ffca5b43b0025/tests/fixtures/python/main.py#L23). It passes `value` to `calculate` and assigns the result to `base`. Select `calculate`, follow its definition and choose **Block** to see the possible return values.

**1.3.4 “Lucidity”** · [Install](docs/user-guide/browser-extension.md) · [Acceptance record](docs/development/v1.3.4-acceptance.md) · [Approved downloads](https://github.com/styayur/glyphibe/releases) · [中文说明](README.zh-CN.md)

![GitHub and the native Chrome side panel](docs/images/lucidity/window.png)

<p>
<img src="docs/images/lucidity/return.png" alt="What return means in this function" width="31%">
<img src="docs/images/lucidity/calculation.png" alt="Reads, writes and calls in a calculation" width="31%">
<img src="docs/images/lucidity/toml-en.png" alt="A TOML field and its table" width="31%">
</p>

Captured with the packaged 1.3.4 extension on public GitHub pages. [Native Chrome evidence and Focus comparison](docs/development/lucidity-chrome.md)

## Start with a question

- **What does this do?** Select one or more lines to see operations, reads, writes and calls. Enter a range if nothing is selected. Use **Source** to highlight the evidence.
- **What does this word mean?** Read its definition in context or open a related term. Choose Meaning, Syntax, Mechanism or Design. Illustrative examples are labeled separately.
- **What could a change affect?** Move from a word to the enclosing block. Follow callers and possible dependencies. Check warnings about dynamic calls, permissions and incomplete source.
- **Where should I look next?** Browse file declarations and follow module references from Architecture. Request a wider graph only when needed. Repository analysis can be cancelled and retried.
- **What does this setting mean?** Read TOML keys, types and values in their tables. A configuration reader determines their behavior. Declared commands are never run.

Analysis runs locally, with no model, AI key, source upload, telemetry or execution of the code you read. Use ⓘ for English or Chinese, light, dark or system theme and analysis details.

Install on Chrome 116 or newer. At `chrome://extensions`, enable Developer mode and choose **Load unpacked**. Select the extracted `Glyphibe-1.3.4-chrome-extension.zip` folder. See the [extension guide](docs/user-guide/browser-extension.md) and [reading guide](docs/user-guide/learning.md).

## Desktop, CLI and MCP

The same kernel drives the native products:

- **Desktop** – Tauri app with Frontier, Dense, Cluster and 3D Galaxy views,
  six architecture levels, explanation plane, knowledge and teaching.
- **CLI** – `glyphibe analyze|graph|search|trace|explain|impact|learn|kb|export|doctor`,
  bounded scanning and external SQLite caches.
- **MCP** – standard stdio server exposing named read tools scoped to one chosen
  repository; proposal writes only with an explicit flag.

Windows x64 release files:

| File | Use |
|---|---|
| `Glyphibe-1.3.4-chrome-extension.zip` | Chrome/Chromium extension, unpacked |
| `Glyphibe_1.3.4_x64-setup.exe` | Desktop installer; launch Glyphibe after installation |
| `Glyphibe-1.3.4-windows-x64-portable.zip` | Extract together, then run `glyphibe-desktop.exe` |
| `Glyphibe-1.3.4-windows-x64-cli.zip` | Extract together; run `glyphibe.exe --help` without a GUI |

Keep the included `licenses` directory. The separate CLI executable should be
accompanied by `Glyphibe-1.3.4-licenses.zip`. Desktop requires Microsoft
WebView2; the CLI requires the
[Microsoft Visual C++ v14 x64 Runtime](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist).
Native packages are unsigned and Windows may display publisher/SmartScreen
warnings. Compare `Get-FileHash FILE -Algorithm SHA256` with the published
`SHA256SUMS`. See the [installation guide](docs/user-guide/installation.md) and
release gates. A source version alone does not mean a download has been
approved or published.

## Build from source

Install Rust 1.98.1, Node.js 24 or newer and, for the desktop app, the platform
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). Windows needs
MSVC Build Tools and WebView2.

```sh
cargo install --locked --path crates/glyphibe-cli
glyphibe analyze tests/fixtures/python

# browser kernel
rustup target add wasm32-unknown-unknown
cargo build --release --target wasm32-unknown-unknown -p glyphibe-browser
node scripts/wasm-smoke.mjs

# extension
cd apps/extension
npm ci
npm run build        # copies target/wasm32-unknown-unknown/release/glyphibe_browser.wasm
npm test             # vitest
npm run typecheck && npm run lint
npm run test:e2e     # Playwright, packaged dist/
npm run package      # Glyphibe-<version>-chrome-extension.zip + SHA256SUMS

# desktop
cd ../desktop
npm ci
npm run tauri -- dev
```

`apps/extension/dist` is a build output; rebuild before packaging.
See the [architecture](docs/architecture/browser-extension.md) for the WASM ABI
and worker boundaries, [learning model](docs/architecture/learning-model.md) for
snapshots and anchors, [performance](docs/benchmarks/extension-performance.md)
for measured browser timings, and the [v1.2/v1.3 comparison](docs/benchmarks/lexis.md).

## First use

1. Open a supported GitHub file and click the Glyphibe icon. Double-click a word or use GitHub's line numbers.
2. Read the first sentence, switch scale or depth and inspect evidence or a related term.
3. Use **Explore further** for symbol search, dependencies, possible impact and repository indexing. Manage a read-only token under **Information and settings**. Persistent private caching requires opt-in.

Desktop: choose **Open folder**; ordinary directories without Git work too.
Ctrl+K search, Ctrl+O open, F focus, Esc restore. The browser imports
`glyphibe export` JSON; full source teaching runs in the desktop Rust host.

See the [desktop guide](docs/user-guide/desktop.md),
[CLI/MCP guide](docs/user-guide/cli-and-mcp.md) and
[knowledge/teaching guide](docs/user-guide/knowledge-and-teaching.md).

## Limits, evidence and privacy

Observed means syntax facts; Inferred means algorithmic derivation; Proposed
means an unaccepted suggestion; Verified requires independent evidence. A
structural community does not prove a business domain. Dynamic calls, reflection,
unproven cross-language bridges, wildcard/re-exports, TypeScript path aliases and
custom Rust source layouts have limitations. LSP enrichment is not implemented.
Lessons explain recorded syntax and concepts, not runtime values or proven
business intent. Source stays local during core analysis.

The browser extension parses Python, Rust, JavaScript and TypeScript/TSX and TOML from
GitHub-rendered code or REST/raw fetches. It skips LFS pointers, binaries,
symlinks, submodules and unsupported files, and discloses truncated trees and
budgets. Anonymous GitHub API access is limited to 60 requests per hour per IP;
file-scope analysis uses the page source and needs no API call. See the
[extension guide](docs/user-guide/browser-extension.md#limits-and-honest-status).

The [benchmark reports](docs/benchmarks/) separate measurements from unverified
targets. Density changes projection rather than facts; 2D has a 10,000-node cap
and Galaxy a 2,000-node maximum with device fallback. Default native scan budgets
are 20,000 files, 2 MiB per file, 256 MiB source and 250,000 extracted facts.
Broader platform and installation claims require recorded validation.

Original code and original default knowledge use MPL-2.0. Dependencies retain
their licenses: [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES),
[inventory](docs/development/dependency-inventory.json),
[research](docs/research/competitive-analysis.md) and the
[multiscale reading research record](docs/research/multiscale-reading.md).
Restricted reference source was not copied. Read [SECURITY.md](SECURITY.md), [CONTRIBUTING.md](CONTRIBUTING.md)
and [SUPPORT.md](SUPPORT.md).
