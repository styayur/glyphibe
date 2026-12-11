# Multiscale reading research record

Research snapshot for v1.3.0 “Lexis”, observed 2026-12-11. This record documents
public sources consulted for design decisions. No restricted source was copied,
and no product behavior is claimed beyond what the project's own tests and
acceptance records verify.

## Question

How should a browser extension explain an unfamiliar GitHub file at token, line
and block scale without a server, without guessing symbol identity, and without
disrupting the page's native reading and selection behavior?

## Sources consulted

- Tree-sitter project documentation: incremental concrete-syntax parsing, error
  tolerance and per-language grammars.
  <https://tree-sitter.github.io/tree-sitter/using-parsers/index.html>
- GitHub's account of tree-sitter-based code navigation and its tagging model.
  <https://github.blog/news-insights/product-news/bringing-code-navigation-to-communities/>
- Sourcegraph code navigation documentation, including the distinction between
  search-based and precise (index-backed) navigation.
  <https://sourcegraph.com/docs/code-navigation/precise-code-navigation>
- Language Server Protocol 3.17 specification: hover, definition and references
  as language-server features.
  <https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/>
- Chrome Side Panel API reference for Manifest V3 extension surfaces.
  <https://developer.chrome.com/docs/extensions/reference/api/sidePanel>
- MDN Selection and Range API references for DOM selection geometry and text.
  <https://developer.mozilla.org/en-US/docs/Web/API/Selection>
  <https://developer.mozilla.org/en-US/docs/Web/API/Range/getBoundingClientRect>

## Observations and decisions

1. **Precise navigation normally needs an index or a language server.** GitHub
   and Sourcegraph both separate lightweight syntax-based navigation from
   precise cross-file results, and LSP exposes definition/reference features only
   when a language server can answer them. A no-server extension cannot assume
   those answers. Decision: resolve only unique lexical or import bindings, and
   report `ambiguous` or `unknown` otherwise. No same-name guessing.

2. **Incremental parsing is a performance technique, not a truth claim.** A
   tree-sitter tree proves syntax structure for the bytes that were parsed. It
   does not prove runtime types, dynamic dispatch or business intent. Decision:
   label explanations as observed or inferred, carry source spans, and disclose
   bounded control-flow extraction.

3. **Partial renders are the normal browser case.** GitHub's code view can
   render, virtualize or truncate portions of a file, and the extension has no
   stable DOM contract. Decision: map rendered code rows to their physical line
   numbers, keep a partial snapshot partial, and never renumber a later visible
   range as line 1. The DOM reader is covered by unit tests, not treated as an
   API guarantee.

4. **Selection is a user-owned interaction.** Selection, copy, links, line-number
   controls and navigation belong to GitHub and the browser. Decision: the
   content script only observes selections, publishes UTF-16 columns with
   one-based physical lines, and highlights through non-destructive overlays. It
   does not intercept copy, rewrite links or replace line-number behavior.

5. **The side panel is a companion surface, not a replacement page.** The Chrome
   Side Panel API supports a persistent extension document alongside the page.
   Decision: keep the primary learning UI in the panel, render the kernel in a
   dedicated worker, and treat manual branded-Chrome installation as a separate
   acceptance gate rather than inferring it from Playwright results.

6. **One semantic core.** Reimplementing parsing, resolution or explanation in
   TypeScript would create two authorities that can disagree. Decision: the Rust
   kernel remains the only implementation and is called through the documented
   WASM ABI; TypeScript handles presentation and DOM mapping only.

## Open items

- Live branded-Chrome side-panel installation, private-token lifecycle and
  hostile-DOM behavior are not verified for v1.3.0. They remain `NOT_EXECUTED`
  in the release-gate ledger.
- LSP enrichment remains unimplemented. Dynamic calls, macros, reflection,
  wildcard re-exports and custom source layouts remain disclosed limitations.
- The authored semantic corpus measures documented anchor behavior; it is not
  third-party accuracy evidence.
