# Range extraction in Focus

The first selection uses the complete source snapshot and a focused semantic view. It can produce an anchor, explanation, evidence and related objects before any graph session exists. A file opened without a selection can stay at source registration until the reader asks a question.

## From a selection to evidence

1. Registration binds the repository, revision, relative path, UTF-8 byte length, line count, content digest and observed ranges. The line index maps coordinates in the requested unit to original source bytes. Semantic objects keep the original one-based spans.
2. On the first source query, `LearningSyntax` gets the complete Tree-sitter tree and records the locations of up to twelve direct module imports for named import context. This preparatory operation reads top-level child metadata. It does not extract their bodies.
3. `RangeOptions` identifies the requested lines and optional half-open byte selection. A caret seeks its containing leaf. For explicit block expansion the engine checks the enclosing syntactic boundary against the snapshot's observed lines. Unproven boundaries receive a fallback note.
4. Each extraction pass seeks directly to overlapping children by byte offset. Disjoint import context and the requested interval share ancestor paths. Structure extraction reads the required ancestors and parameter declarations. Token objects are generated for the selected syntax and requested context. Overlapping multiline statements carry their own source evidence. A sibling function body outside the selected scope produces no tokens, statements or flow.
5. Focused line and selection results report their enclosing block's identity, boundary and header evidence. The Block action requests its body and nested structure. Block mechanism/design explanations can construct a bounded local control-flow graph on demand. Ordinary Token and Line explanations at D3/D4 do not need that graph.
6. A File request activates full-file extraction. Returning to File after focused reading can reuse the explicit file view. TOML retains its dedicated, static configuration parser and table-aware range projection. Its parser builds the configuration document on first use. It never executes declared commands.

A selection, a learning scale and an explanation depth are independent inputs. An ID-only legacy query with no coordinates can require a full-file lookup after the originating view is evicted. Coordinate-bearing selections and anchors take the focused path.

## Scope and binding

For a graph-backed session the shared `SymbolResolver` supplies the existing lexical, qualified and import bindings. In a source-only session, direct enclosing lexical containers can prove a unique declaration. The lookup checks the declaration kind, source span, parameters, scope, interfering bindings and applicable declaration order. It examines binding metadata outside the selected range without materializing the corresponding statements or tokens. Dynamic receivers, opaque patterns, ambiguous declarations, incomplete syntax and exhausted lookup budgets can leave a reference unresolved. A module/import spelling by itself does not identify an external declaration.

Sibling checks are bounded to 2,048 steps per lookup and an aggregate query budget. The shared parser retains its AST depth bound of 1,024. Focused extraction reports depth/semantic truncation and syntax limitations. A complete source snapshot and complete coverage of the request are distinct from a claim of compiler-level binding or a complete reference list.

## Cache identities

- The parser's in-process, thread-local cache binds language, linked grammar identity, parser version and the source SHA-256. Its LRU holds up to four trees and charges the source byte size against a 64 MiB budget. This accounting does not measure the tree's actual heap size.
- A prepared syntax handle owns the immutable bytes and snapshot for its tree. Each learning engine holds up to four prepared handles. Changed source invalidates its handle, cached ranges and the graph-derived bindings that could reference the old source.
- Each active semantic view records its extraction options. Up to four explicitly requested full-file views can remain available while a focused view is active. Focused explanations never need to prewarm a full-file view.
- Range responses bind the exact request (including an omitted versus explicit zero column), coordinate unit, source hash and observed coverage, context policy, profile, parser and scope schema. The session supplies repository and revision isolation. At most 64 responses are retained and responses above 4,000 semantic objects are excluded.
- `LearningEngine::cache_counts` returns engine-owned prepared syntax handles, semantic views, and cached range responses. The first count excludes the parser thread's shared tree LRU. `last_range_cache_hit` reports whether the most recent scope query returned its response directly from that cache. Reusing only a tree still requires fresh semantic extraction.

## Included-range experiment

The five shipping grammars parsed nested declarations, a multiline expression and a reference to an outer parameter. Each was parsed in full, with just the reference-bearing line included, and with two disjoint ranges included. In both fragment cases the identifier kept its original byte span and lost enclosing function ancestry in every grammar. The production path keeps the complete tree. The experiment and a semantic-walk regression live in `glyphibe-parser`'s range extraction tests. The latter compares the visited semantic nodes with one and with 5,000 unrelated function bodies. [Tree-sitter's included-range documentation](https://tree-sitter.github.io/tree-sitter/using-parsers/3-advanced-parsing.html)

The [kernel benchmark report](../benchmarks/focus-kernel.md) separates syntax preparation, range extraction and the cold first query. End-to-end product timings include additional work for source retrieval, workers and UI rendering.
