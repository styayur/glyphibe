# Learning from token to architecture

Version 1.3.0 turns the side panel's first tab into a learning surface. Open a
supported GitHub file, select a word, and the panel explains that word from the
parsed source snapshot. Then zoom out to the line, block, file or architecture.

## Reading flow

1. Select a token on a GitHub `blob` page. The panel sends the physical line and
   UTF-16 start/end columns, not a copied string.
2. The shared kernel finds the token, its role and its unique static binding. It
   never assumes two matching names are the same symbol.
3. The explanation opens at depth 2 by default. Depth 1 gives a plain-language
   orientation; depth 4 adds design trade-offs, alternatives and limitations.
4. Use the scale strip or zoom controls: token → line → block → file →
   architecture. The header shows status, span, symbol resolution, language and
   the current snapshot.
5. Click **Source** to highlight the exact observed lines. Native selection,
   copy, links, line-number actions and scrolling remain GitHub's own.
6. Related definitions, references, calls, callers, children and parent blocks
   are listed with evidence type. Rows without a proven span are not clickable.

Changing depth or language re-explains the current anchor. A new selection
inspects a new token without re-running repository analysis. Switching files or
Turbo navigation invalidates the anchor and reads the new rendered page.

## Status and partial pages

GitHub renders files incrementally and truncates large files. Glyphibe reports
`partial` when a requested line was not observed, when rendered lines have gaps,
or when the file payload is truncated. It does not pretend a partial DOM read is
a complete file, and it does not renumber a later range as if it began at line 1.
If a selection spans more than one token, the anchor is `ambiguous` and lists
candidates instead of choosing by name.

## What an explanation contains

Each scale has D1–D4 sections, evidence spans, limitations and optional knowledge
concepts. A token explanation distinguishes a declaration from a reference and
claims only a provable static binding. A line explanation may list statements,
reads, writes, calls and conditions. A block explanation summarizes the bounded
control flow without flattening branches. File and architecture explanations use
the shared graph projection and say so.

No explanation claims runtime values, execution counts, dynamic dispatch,
network effects or types that were not statically observed.

## Supported languages

Python, Rust, JavaScript, TypeScript and TSX are supported for token, line and
block scales. C, C++, Java, Go and other languages may still receive repository
graph navigation but do not pretend to support the same learning scales. The
capabilities panel lists language-specific limits.

## Keyboard and layout

The scale strip is a radio group, the depth picker follows native button
semantics, and the zoom controls are ordinary buttons. The panel follows the
light/dark/system theme and the English/Chinese setting. The side-panel document
is designed for narrow widths; graph views remain available below the learning
surface.

## Privacy

Learning runs on the extension's own WASM kernel in a dedicated worker. There is
no model API, no telemetry and no source upload. Public pages use the GitHub API
without a token where the anonymous quota permits. Private repositories require a
fine-grained read-only token supplied by the reader. The token stays in the
service worker and extension storage, never in the page DOM, repository content,
test files or logs. Persistent private caching is opt-in and is purged on account
change.

## Honest limits

- Static syntax and lexical resolution only; no compiler IR or runtime tracing.
- Cross-file references depend on resolvable imports and unique declarations.
- Macros, reflection, dynamic property access and prototype changes stay
  unresolved and are described as such.
- Large files are bounded; omitted lines and projections are disclosed, never
  silently filled.
- The authored evaluation corpus measures the documented v1.3.0 behavior. It is
  not a third-party accuracy benchmark.
