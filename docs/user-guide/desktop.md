# Desktop workflow

## Renaissance source builds

Use **Ctrl+K** (⌘K on macOS) to search symbols and commands together. During a scan or import, this shortcut focuses progress. Otherwise, an exact symbol comes first. Its path and line disambiguate matches. Choosing a symbol moves the graph and opens its evidence. Switch to Source to check the span. Selecting a connected entity changes the active evidence.

Use **Ctrl+O** for a local folder. The command menu can revisit the last eight folders opened in this process. Folder paths stay on the native side. Reopen to refresh the external index. A JSON import remains a snapshot. Drag a vertical separator or use Left and Right while it has keyboard focus. Double-click to reset. Choose Compact layout in the command menu, **F** for focus and Escape to return. Alt+wheel changes architecture level over the graph. Open ⓘ for language, theme, opacity, version and diagnostics. Only appearance and language preferences persist across launches.

## Project and graph

Open a source folder and inspect its actual file progress and diagnostics.
No Git repository is required. `glyphibe-desktop --repo PATH` also opens an
explicit local directory. Reopen a folder to reuse its external content cache;
changed files are reparsed and relationships are rebuilt.

Search or switch architecture/explanation planes in the left island. Selecting
a result updates its level. The right Evidence panel shows provenance, source
ranges, relationships and mappings. Following a mapping changes plane and level
together. Structural parents and children are graph links, not an enforced tree.

Frontier shows a local neighborhood. Dense shows the chosen level with a density
cap. Cluster projects communities and directory components, aggregating canonical
dependency evidence for display. Galaxy uses a Three.js 3D scene with rotation,
zoom, focus and node selection, bounded to 2,000 visible nodes. Unsupported or
slow graphics have fallbacks; display projections never add facts.

The bottom controls independently select six code levels, four explanation
depths and density. Evidence controls dependency direction and hops, displays
counts and paths, and highlights possible effects. Reachability is not risk.

Source text is available for a live desktop repository. Changed fingerprints
require a rescan before old source ranges can be trusted. Imported graphs retain
locations without granting arbitrary filesystem access. Learn offers questions,
hints, answers and review. Knowledge shows original concepts, prerequisites
and attribution; business interpretations without evidence remain uncertain.

Pin panels you want to keep open. Unpinned panels collapse when the pointer leaves.
You can also reach the controls by keyboard. Choose dark/light or opaque panels; system reduced
motion is respected. Native Mica is attempted with ordinary background fallback.

The browser imports `glyphibe export` JSON; it does not scan folders. Full
source-backed teaching uses the desktop Rust engine. Verification reports
record genuine screenshots and platform checks separately from builds.

From the native welcome screen, expand **Read a file range**, enter inclusive line numbers
and choose a supported source or TOML file. The result names the file, requested and effective
lines, coverage and tokens. The folder picker still opens the repository graph.
