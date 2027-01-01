# Syntax and range caches

Focus keeps parsed trees, prepared source coordinates and learning results
in memory. The extension can persist source bundles separately in
[IndexedDB](browser-extension.md#cache-layout).

## Syntax cache

`glyphibe-parser` keeps a thread-local LRU of up to four Tree-sitter trees.
It charges source bytes against a 64 MiB limit. Actual tree memory can differ.
The key includes language, grammar identity, parser version and source hash.
Graph and learning queries on the same thread can reuse a tree while it
remains in the cache. The panel runs those queries in separate workers,
each with its own cache. Terminating a worker releases its trees.
Tree layouts have no stable serialization contract.

The [learning engine](../../crates/glyphibe-learning/src/lib.rs) can keep
active views for up to 128 paths, up to four additional full-file views
and up to four prepared syntax handles. Re-registering a source evicts
that path's views, handle and range results. If its snapshot changed, the
engine also clears graph-derived bindings, semantic views and range results
across files because other files can refer to the previous declaration.

## Range cache

Identity (`RangeCacheKey`) contains:

- repository-relative path and snapshot content hash;
- snapshot completeness, observed ranges, line count and byte length;
- scope, requested start/end lines and columns, and coordinate unit;
- analysis profile;
- context policy (`range-context-v2`);
- parser version (`PARSER_VERSION`) and scope schema version.

A cache hit returns the previously materialized `RangeAnalysis` only after the
request path has been bound to the current source and snapshot; a source
replacement evicts that path's range entries. Each engine belongs to one repository revision. Changing credentials
ends the panel session. The service worker checks authorization separately
for persistent private bundles. See the [current policy](../../SECURITY.md).

The cache holds at most 64 entries and only when the result has at most 4,000
objects and is not a repository projection. This rule applies to the range response. It does not evict a
separately retained full-file view or establish a peak memory bound.

The browser ABI exposes `learning/cache_stats` for per-engine counts of prepared source entries,
learning views and range results. The parser's thread-local trees live outside these counts. A
repository source-cache key also includes the indexing policy, file-selection options and budgets.
Private retrieval and persistence validate the authorization active when the source was obtained.
See [repository prioritization](repository-prioritization.md).

## Invalidation matrix

| Change | Syntax | Learning file | Range |
|---|---|---|---|
| Same source, new range/profile | reuse if resident | reuse or extract for the new scope | separate entry |
| Source content changed | new tree | evicted | evicted |
| Observed ranges changed | same syntax can be reused | evicted | evicted |
| Parser/context/schema version | new key | evicted with engine | new key |
| Account or token changed | session ends | session ends | session ends |
| Repository revision changed | same bytes can reuse a tree on the same thread | new engine | new engine |

## What is not cached

- Persistent repository bundles for moving branches. Repository cache keys
  require a full commit SHA. A private bundle also requires validated API
  access and explicit consent. Visible text can still be read locally.
- Control flow during range analysis; it is built lazily at mechanism/design
  depth from the cached tree.
- Tree-sitter trees on disk.
