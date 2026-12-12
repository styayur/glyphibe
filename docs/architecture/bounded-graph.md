# Browser graph sessions and bounded queries

Structure, Trace, File and Repository use a graph worker separate from the active source-learning worker. The host sends UTF-8 source units for one repository and revision. Selecting Repository starts a source stream with backpressure. The current file can produce a navigable graph while the background retrieves further batches. The host publishes checkpoints at geometrically increasing file counts and at the end of the stream. A cached repository bundle can go directly to the final index after the initial file view.

| Method | Request | Result |
| --- | --- | --- |
| `session/new` | `repository`, `revision` | Opens an empty graph session. |
| `session/add` | `files` containing path, source and optional Rust crate root | Validates the batch before queueing. Counts and bytes apply across calls. Paths must be unique. |
| `session/checkpoint` | `maxFiles`, `maxFileBytes`, `maxTotalBytes`, `maxGraphNodes` | Adds new per-file facts to the index, resolves the entire accepted prefix and publishes a partial generation. |
| `session/finish` | Same budgets as the first checkpoint, optional `learning` | Resolves the final accepted file set and releases the input session. With graph-backed learning enabled, the resolver and sources are retained for the first such learning query. |
| `graph/summary` | Empty object | Constant-size counts, revision, generation, index completeness, checkpoint status and parse statistics. |
| `graph` | Optional `path`, `maxNodes`, `maxEdges`, `maxBytes`, `includeEvidence` | Bounded view in the established GraphSummary shape. The focus path gets priority. Every returned edge has both endpoints in the view. |
| `graph/file_graph` | Required `path`, same view budgets | Bounded induced view of indexed nodes with a source span in that file. |
| `graph/nodes_page`, `graph/edges_page` | Optional `cursor`, `limit`, `maxBytes`, `includeEvidence` | Records, total, generation, index completeness and a continuation cursor. An edge page references node IDs in the index. |
| `neighbors`, `graph/related_symbols` | `nodeId`, optional `limit`, `maxBytes` | Local adjacency. Related symbols select dependency relations. Both omit stale and proposed edges, disclose truncation and include referenced nodes. |

The browser repository policy admits up to 300 selected files, 2 MiB per file, 24 MiB of source and 250,000 extraction items. The existing `maxGraphNodes` argument budgets per-file facts, references and calls before cross-file linking. An over-budget file is excluded as a unit and the index carries a coverage diagnostic. Enrichment adds structural and explanation nodes and edges, so exact final counts are reported separately. Completeness is relative to the files supplied to the kernel. Network errors, a truncated Git tree, unknown ownership and policy-skipped files belong to the host's coverage report.

The default graph view permits 512 nodes, 1,024 edges and 1 MiB of serialized output. Hard ceilings are 2,048 nodes, 4,096 edges and 4 MiB. Pages contain at most 512 records. An insufficient byte budget yields a shorter page or an explicit error when even its first record cannot fit. Full evidence follows the same limits. A file or repository preview can be partial while a complete underlying index remains pageable. The `coverage` field supplies total counts and `indexComplete`. A `coverage_limit` diagnostic discloses omitted preview records.

## Work performed at a checkpoint

Each new file contributes syntax-derived facts once. A later batch can introduce or disambiguate a declaration, so the checkpoint recomputes symbol resolution and derived relations across all accepted facts. The graph retains its evidence and identity checks. Subsequent lookups share one node ordering, per-file lists and local edge indices built after enrichment. Node pages use the existing order and edge pages index the underlying vector. Every cursor belongs to one collection and graph generation. A replacement graph rejects old cursors.

A preview visits a bounded selection of nodes and their incident edges. A high-degree node has a separate bound on scanned edges. Serialization measures the encoded bytes of each candidate row and stops at the budget. Legacy `graph` callers still receive full small graphs that fit. Large graph callers can continue with pages or an adjacency query.

The panel enforces a 60-second wall deadline across repository retrieval, construction and projection. It aborts the network stream, terminates a busy WASM worker and keeps the last delivered view with partial coverage. A terminated worker releases its indexes and cursors. Retrying starts a new graph generation. The separate learning worker remains available for the current source.

The v1.3.2 full summary materialized every node and edge as a JSON value, wrapped the entire result in another JSON value, serialized it, copied it from WASM and parsed it again in JavaScript. The packaged WASM baseline reached 27,657 nodes and 124,519 edges on a fixed 30-file cohort and then produced no summary before the benchmark's 60-second deadline. On a smaller 300-file Django input, v1.3.2 returned all 50,454 edges after a 15.6-second summary call. The bounded candidate returned a preview in 10 ms at that graph size. Timings include ABI serialization and JavaScript decoding. See the [repository stress measurements](../benchmarks/focus-graph.md).
