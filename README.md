# Glyphibe

Select unfamiliar code on GitHub. Glyphibe opens a plain-language explanation in Chrome's side panel. Follow a definition, check who calls a function or see what a change could affect. Every step keeps the source within reach.

**Renaissance · 2026.12.0** · [Install](docs/user-guide/browser-extension.md) · [Approved downloads](https://github.com/styayur/glyphibe/releases/latest) · [中文说明](README.zh-CN.md)

![GitHub and the native Chrome side panel](docs/images/lucidity/window.png)

Captured with the packaged 1.3.4 extension on public GitHub pages. [Native Chrome evidence and Focus comparison](docs/development/lucidity-chrome.md)

Try [line 23 of the Python example](https://github.com/styayur/glyphibe/blob/1ddbf69e2f73876f7ef725ca269ffca5b43b0025/tests/fixtures/python/main.py#L23). It passes `value` to `calculate` and assigns the result to `base`. Select `calculate`, follow its definition and choose **Block** to see the possible return values.

[Trace calls, inspect a diff and export cited context](docs/user-guide/spectrum.md)

Press Ctrl+K to find a symbol or a command. Open ⓘ for language, theme and diagnostics. The workspace follows [CalVer and independent data versions](docs/development/calver.md). [Roadmap](ROADMAP.md) · [Browser architecture](docs/architecture/browser-extension.md) · [Analysis pipeline](docs/architecture/analysis-pipeline.md)

## Start with a question

- **What does this do?** Select one or more lines to see operations, reads, writes and calls. Enter a range if nothing is selected. Use **Source** to highlight the evidence.
- **What does this word mean?** Read its definition in context or open a related term. Choose Meaning, Syntax, Mechanism or Design. Illustrative examples are labeled separately.
- **What could a change affect?** Move from a word to the enclosing block. Follow callers and possible dependencies. Check warnings about dynamic calls, permissions and incomplete source.
- **Where should I look next?** Browse file declarations and follow module references from Architecture. Request a wider graph only when needed. Repository analysis can be cancelled and retried.
- **What does this setting mean?** Read TOML keys, types and values in their tables. A configuration reader determines their behavior. Declared commands are never run.

Analysis runs locally, with no model, AI key, source upload, telemetry or execution of the code you read. Use ⓘ for English or Chinese, light, dark or system theme and analysis details.

Install on Chrome 116 or newer. At `chrome://extensions`, enable Developer mode and choose **Load unpacked**. Select the extracted extension folder. See the [extension guide](docs/user-guide/browser-extension.md) and [reading guide](docs/user-guide/learning.md).

## Desktop, CLI and MCP

The desktop app, command-line interface (CLI) and Model Context Protocol (MCP) server share the same Rust engine.

- **Desktop** – Tauri app with Frontier, Dense, Cluster and 3D Galaxy views,
  six architecture levels, explanation plane, knowledge and teaching.
- **CLI** – run `glyphibe --help` for the full command list. Use `analyze` to index
  a folder, `search` to find names and `spectrum` to inspect dependencies. The
  scanner limits its work and keeps the SQLite index outside the source folder.
- **MCP** – standard stdio server exposing named read tools scoped to one chosen
  repository; proposal writes only with an explicit flag.

These filenames match this source version. Install the version shown on [Latest](https://github.com/styayur/glyphibe/releases/latest) and use its matching checksums. See [upgrades and rollback](docs/development/calver.md).

| File | Use |
|---|---|
| `Glyphibe-2026.12.0-chrome-extension.zip` | Chrome/Chromium extension, unpacked |
| `Glyphibe_2026.12.0_x64-setup.exe` | Desktop installer; launch Glyphibe after installation |
| `Glyphibe-2026.12.0-windows-x64-portable.zip` | Extract together, then run `glyphibe-desktop.exe` |
| `Glyphibe-2026.12.0-windows-x64-cli.zip` | Extract together; run `glyphibe.exe --help` without a GUI |

Keep the included `licenses` directory. The separate CLI executable should be
accompanied by `Glyphibe-2026.12.0-licenses.zip`. Desktop requires Microsoft
WebView2; the CLI requires the
[Microsoft Visual C++ v14 x64 Runtime](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist).
Native packages are unsigned and Windows may display publisher/SmartScreen
warnings. Compare `Get-FileHash FILE -Algorithm SHA256` with the published
`SHA256SUMS`. See the [installation guide](docs/user-guide/installation.md) and
[Renaissance release record](docs/development/renaissance.md). A source version alone does not mean a download has been
approved or published.

## Build from source

Install Rust 1.98.1, Node.js 24 or newer and, for the desktop app, the platform
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). Windows needs
MSVC Build Tools and WebView2.

```sh
cargo install --locked --path crates/glyphibe-cli
glyphibe analyze tests/fixtures/python
```

[Extension build](docs/user-guide/browser-extension.md#build-from-source) · [Architecture](docs/architecture/browser-extension.md) · [Contributing](CONTRIBUTING.md)

## First use

1. Open a supported GitHub file and click the Glyphibe icon. Double-click a word or use GitHub's line numbers.
2. Read the first sentence, switch scale or depth and inspect evidence or a related term.
3. Use **Explore further** for symbol search, dependencies, possible impact and repository indexing. Manage a read-only token under **Information and settings**. In Renaissance, the worker keeps the credential only in memory. After a worker restart, verify again and opt in again for private caching. If cleanup fails, retry it and revoke unwanted tokens at GitHub. [Authorization and limits](SECURITY.md#browser-extension).

On desktop, choose **Open folder**. A Git repository is optional. The default
index lives in the user cache.
Ctrl+K opens commands and symbol search, or focuses progress during a scan.
Ctrl+O opens a folder, F toggles focus mode and Esc restores the controls.
The browser build of the desktop UI imports `glyphibe export` JSON. Full
source teaching runs in the desktop Rust host.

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

The extension parses Python, Rust, JavaScript, TypeScript/TSX and TOML from
GitHub-rendered code or REST/raw fetches. It skips LFS pointers, binaries,
symlinks, submodules and unsupported files, and discloses truncated trees and
budgets. Anonymous GitHub API access is limited to 60 requests per hour per IP.
A supported file already visible on the page can be analyzed locally. If its
text is missing, the extension can request the file from GitHub. See the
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

[Additional AGPL option for selected application files](APPLICATION-LICENSE.md)
