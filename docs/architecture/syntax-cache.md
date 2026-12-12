# Syntax and range caches

Focus stores parsed trees, prepared source coordinates and materialized learning results in memory. Neither is a
persistent cross-session store; the IndexedDB bundle cache remains the extension's
source cache and keeps its v1.3.1 identity rules.

## Syntax cache

`glyphibe-parser` keeps a thread-local LRU of parsed Tree-sitter trees
(`TREE_CACHE_ENTRIES = 4`, `TREE_CACHE_BYTES = 64 MiB`). The key includes the language, grammar identity, parser version and source hash; graph analysis and learning extraction
share it, so the default file flow parses a source once per process instead of
twice. Terminating the browser worker releases its thread-local tree cache. Tree-sitter trees are never
written to persistent storage: their layout is not a stable serialization
contract.

Learning files (tokens/statements/blocks) are cached per engine by path and
content hash, bounded to 128 files. Re-registering a source evicts its learning
file, its lazy control flow and its range entries.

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
replacement evicts that path's range entries. The engine itself is constructed
for one repository revision, and the extension creates one kernel session per
document, so entries cannot cross accounts. Account-scoped persistence remains
the IndexedDB rule: private bundles are keyed with the account fingerprint and
purged when the token changes or persistent caching is off.

The cache holds at most 64 entries and only when the result has at most 4,000
objects and is not a repository projection. Full-file results for large
repositories are recomputed rather than retained, which keeps range memory
bounded (no peak-RSS target is claimed in v1.3.2).

The browser ABI exposes `learning/cache_stats` for per-engine counts of prepared source entries,
learning views and range results. The parser's thread-local trees live outside these counts. A
repository source-cache key also includes the indexing policy, file-selection options and budgets.
Private retrieval and persistence validate the authorization active when the source was obtained.
See [repository prioritization](repository-prioritization.md).

## Invalidation matrix

| Change | Syntax | Learning file | Range |
|---|---|---|---|
| Same source, new range/profile | reuse | reuse | separate entry |
| Source content changed | new tree | evicted | evicted |
| Observed ranges changed | same syntax can be reused | evicted | evicted |
| Parser/context/schema version | new key | evicted with engine | new key |
| Account or token changed | session ends | session ends | session ends |
| Repository revision changed | new key | new engine | new engine |

## What is not cached

- Cross-account results, private source without a session token, or a moving
  branch name (repository identity requires a full commit SHA).
- Control flow during range analysis; it is built lazily at mechanism/design
  depth from the cached tree.
- Tree-sitter trees on disk.
