# Glyphibe

**Every token, every line, every block, every file, every architecture.
Understand code at every scale.**

Glyphibe is a Chrome extension for reading unfamiliar source on GitHub. Select a
word, get an evidence-backed explanation of that token, then move outward to its
line, enclosing block, file and repository position. Dynamic calls, macro and
reflection limits, partial pages and unproven bindings are stated instead of
guessed. Source analysis is local: no model, no API key, no cloud, no telemetry.

Version **1.3.2 “Performance”** keeps the v1.3.0 Lexis model and the v1.3.1
assurance boundary, and makes range-first analysis the default: a selection,
line range or enclosing block is analyzed without presenting nearby context as
the requested scope. Configuration documents (`.codeforge.toml`) are parsed as
data, source downloads use real UTF-8 byte budgets with streaming cancellation,
and a range cache is bound to the snapshot, request, context policy, profile and
parser version. Downloads and their approval status are listed in
[GitHub Releases](https://github.com/styayur/glyphibe/releases). The
[release gates](docs/development/release-gates.md),
[v1.3.2 acceptance report](docs/development/v1.3.2-acceptance.md) and
[range performance record](docs/benchmarks/range-performance.md) separate
executed checks, remaining work and limitations; the branded Chrome native
side-panel and private-credential gates remain open.
[中文说明](README.zh-CN.md).

<p>
<img src="docs/images/extension-explain.png" alt="Packaged extension explaining the selected calculate function on GitHub" width="24%">
<img src="docs/images/extension-structure.png" alt="Packaged extension Structure view listing functions and source spans" width="24%">
<img src="docs/images/native-galaxy.png" alt="Actual installed desktop Galaxy with a selected function and its source" width="24%">
<img src="docs/images/native-frontier.png" alt="Installed desktop Frontier showing a real two-function calling neighborhood" width="24%">
</p>

The first two images are captures of the packaged v1.3.0 extension's side-panel
document running against the real GitHub page, showing token and Structure
views; the same run also recorded the
[block learning view](docs/images/extension-block.png). The last two are captures
of the actual installed Windows desktop app. All use the project's original
public test fixture. See the
[extension acceptance record](docs/development/extension-acceptance.md).

## The extension (primary surface)

- **Learn by selection** – select a token on a GitHub file, or enter a line range
  in the panel. The panel separates the requested range from named context
  (`enclosing_block`, `import_context`, `referenced_symbol`, …), then explains
  the anchor at four depths. Scale and zoom controls move from token to line,
  block, file and architecture without losing the snapshot.
- **Range-first analysis** – selection is the highest priority, followed by a
  line range, an enclosing block and an explicit whole file. GitHub `#L10-L20`
  anchors prefill the range; repository-wide analysis never starts on its own.
  The panel states scope, completeness, cache use and any declared byte budget.
- **Configuration documents** – `.codeforge.toml` files are shown as tables,
  keys and values. Declared programs, arguments and scripts are never executed,
  and JSON/YAML remain reserved interfaces rather than claimed support.
- **Honest anchors** – every anchor carries a `complete`, `partial`, `ambiguous`,
  `unknown` or `stale` status, exact one-based source spans and the snapshot
  content hash. A partial GitHub render is never reported as a complete file; a
  later rendered range is never renumbered as line 1.
- **Evidence and limits** – explanations separate observed syntax from inferred
  structure, cite source spans and disclose capped CFG and projection bounds.
  Same-name identifiers are never assumed to be the same symbol.
- **Context** – search the file or repository, follow calls and references, inspect
  a bounded graph, trace calls and query directional impact. Repository analysis
  is incremental, cancelable and retryable with coverage disclosure.
- Light/dark/system theme, English/Chinese UI, side-panel layout that follows
  GitHub Turbo navigation without a reload.
- **Local only** – the shared Rust kernel runs as WebAssembly in a dedicated
  worker. The extension does not execute analyzed code or install its
  dependencies. Read-only tokens for private repositories stay in the extension's
  trusted context, never in the page.

Install from the release zip: enable Developer mode at `chrome://extensions`,
choose **Load unpacked** and select the extracted
`Glyphibe-1.3.2-chrome-extension.zip` folder. Chrome 116 or newer. See the
[extension guide](docs/user-guide/browser-extension.md) for installation,
tokens, private repositories, caching and limits.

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
| `Glyphibe-1.3.2-chrome-extension.zip` | Chrome/Chromium extension, unpacked |
| `Glyphibe_1.3.2_x64-setup.exe` | Desktop installer; launch Glyphibe after installation |
| `Glyphibe-1.3.2-windows-x64-portable.zip` | Extract together, then run `glyphibe-desktop.exe` |
| `Glyphibe-1.3.2-windows-x64-cli.zip` | Extract together; run `glyphibe.exe --help` without a GUI |

Keep the included `licenses` directory. The separate CLI executable should be
accompanied by `Glyphibe-1.3.2-licenses.zip`. Desktop requires Microsoft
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

The checked-in `apps/extension/dist` is a build output; rebuild before packaging.
See the [architecture](docs/architecture/browser-extension.md) for the WASM ABI
and worker boundaries, [learning model](docs/architecture/learning-model.md) for
snapshots and anchors, [performance](docs/benchmarks/extension-performance.md)
for measured browser timings, and the [v1.2/v1.3 comparison](docs/benchmarks/lexis.md).

## First use

1. Open a supported file on GitHub. Click the Glyphibe icon to open the side
   panel and select a word or line.
2. Read the token, line or block explanation with evidence and source spans;
   switch depth with 1–4 and zoom across token, line, block, file and
   architecture. See the [learning guide](docs/user-guide/learning.md).
3. Use **Structure** to search and jump between nodes, **Trace** for bounded
   calls and impact, **Learn** for original bilingual concept questions.
4. Choose **Analyze the whole repository** for cross-file context, or **Cancel**
   and **Retry** at any time. Coverage and skipped files are listed.
5. In **Settings**, paste a read-only token for private repositories, review the
   cache, or forget the token. Private caching is opt-in.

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

The browser extension parses Python, Rust, JavaScript and TypeScript/TSX from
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
