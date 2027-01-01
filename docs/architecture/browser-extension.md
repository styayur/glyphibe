# Browser extension architecture

The extension is a presentation and transport shell around the same Rust
analysis kernel shipped in the desktop and CLI products. There is no second
parser or graph implementation in TypeScript.

```
GitHub page ──content script──▶ service worker ──▶ panel
                                    │                │
                         GitHub REST │                │ JSON ABI
                                    ▼                ▼
                              api.github.com   learning and graph workers
                                               (one WASM instance each)
```

## Boundaries

| Boundary | Native products | Browser extension |
| --- | --- | --- |
| `SourceProvider` | filesystem, bounded scan, SQLite cache | GitHub page DOM / REST/raw fetch, IndexedDB |
| `ParserBackend` | Tree-sitter native | Tree-sitter compiled to WebAssembly |
| `GraphStore` | external SQLite | WASM linear memory, one graph per worker |
| `AnalysisSession` | process lifetime | worker lifetime; termination cancels |
| UI | Tauri desktop | MV3 side panel (React 19 + Sigma) |

## Rust kernel (`crates/glyphibe-browser`)

The crate depends on `glyphibe-core`, `glyphibe-parser` (without the `fs`
feature), `glyphibe-analysis`, `glyphibe-explain`, `glyphibe-learning` and
`glyphibe-knowledge`. It is
built for `wasm32-unknown-unknown` as a `cdylib` plus `rlib` for tests.

The C ABI is deliberately small:

- `gb_alloc(len)` / `gb_free(ptr, len)` – caller-owned request and method
  buffers.
- `gb_release(ptr)` – frees a length-prefixed response allocated by the kernel.
- `gb_call(method_ptr, method_len, payload_ptr, payload_len)` – dispatches one
  JSON request and returns a 4-byte little-endian length followed by UTF-8 JSON
  `{ok, data}` or `{ok, error}`.

The [Rust dispatcher](../../crates/glyphibe-browser/src/lib.rs) accepts requests
up to 64 MiB. The panel opens a source snapshot with `learning/session/open`.
It can call `learning/range`, `learning/inspect` and `learning/explain` before
it needs a graph. See [demand-driven analysis](demand-driven-analysis.md).

An explicit graph action starts a separate worker. After `session/new`, the
host queues files with `session/add`. Both `session/checkpoint` and
`session/finish` extend the index with new facts and resolve the accepted
files together. If a directory, community or explanation layer cannot fit,
the kernel reports reduced coverage. A checkpoint leaves the session open
for further batches. Finishing closes it.

The kernel defaults to 20,000 files, 2 MiB per file and 256 MiB of source.
The panel requests up to 300 files and 24 MiB in total. The 250,000 limit
on extraction items includes calls and references. Separate limits apply to
the resulting graph and its projections. Use `graph/summary` to check coverage,
`graph/nodes_page` and `graph/edges_page` to continue beyond a preview, and
`graph/spectrum` for a [Spectrum report](../user-guide/spectrum.md).
See [bounded queries](bounded-graph.md) for budgets and cursor lifetimes.

The [parity test](../../crates/glyphibe-browser/tests/parity.rs) compares
node and edge signatures from the portable and native filesystem pipelines on
the Python fixture. It excludes cluster nodes, cluster membership,
`maps_to` and `has_concept` edges. The test does not exercise browser retrieval.

## Worker protocol

`kernel.worker.ts` is a module Web Worker. It fetches `kernel.wasm` relative to
its own URL, instantiates it with no imports and serves one request at a time.
`kernel-client.ts` serializes calls from the panel, records per-method
timings and recovers from a crashed worker.

Cancellation terminates the worker. That drops the session, the graph and all
retained source in one step; a subsequent call lazily creates a fresh worker and
loads the WASM again. This also covers MV3 service-worker suspension: the
analysis state lives in the panel document and the kernel worker, not in the
suspended background worker.

## Service worker and content script

- The service worker owns GitHub network access. `credentials.ts` validates a
  user-submitted credential against `/user`. `requests.ts` coalesces concurrent metadata requests and
  reads retry delays. `background.ts` enforces authorization, budgets and
  cancellation. `storage.ts` owns IndexedDB transactions.
- Visible text can be analyzed locally without a token. A private page hint
  denies anonymous remote file, repository and streaming requests before the
  metadata lookup. The hint cannot grant access. The API must still establish
  repository visibility before any tree or remote source is fetched.
- `content.ts` runs on `github.com`. It detects repository, directory and file
  contexts, reads rendered code and line-number columns, maps the current
  selection to a line range and reports context to the service worker. It
  observes Turbo navigation and re-rendered line DOM without reloading the page.
  It highlights selected spans with a temporary class and never inserts source
  into the panel.
- The panel can show a graph of the open file first. For a repository, the
  service worker selects up to three candidates in the first batch and up to
  32 in each later batch, with at most six concurrent reads. The panel requests
  each new batch and publishes checkpoints as the graph grows. It can also
  replay a [cached repository](repository-prioritization.md) in groups of
  up to 32 files and publish the final graph directly.

## Cache layout

IndexedDB database `glyphibe` uses layout 3. Store `entries` holds only metadata. Store `bodies` holds the source bundle with the same key. A v2 upgrade walks one cursor and moves bodies in the upgrade transaction. Failure rolls it back. Layout 1 lacks file and account identity and retains the existing invalidation rule. Listing reads metadata only. A hit loads one pair and verifies the stored digest. One read/write transaction evicts older writes and updates both stores. The limit is 128 entries and 64 MiB of serialized bundle bytes, excluding metadata and database overhead.

The key binds owner, repository, revision, scope, path, content digest, optional policy and private account fingerprint. Repository entries require an immutable revision. Sign-in on a page is insufficient to persist a private bundle. The extension requires separately validated API access, current source generation and explicit consent. Forget, account changes, revoked consent and every startup trigger private cleanup. The two stores are cleaned in one transaction. A private cache hit requires a successful Git tree permission check on the exact revision. See the [recovery limits](../../SECURITY.md) for storage loss and interrupted commits.

Concurrent metadata reads share a request within one authority generation. Aborting one subscriber detaches it. The last subscriber aborts the request. A rate-limit response with Retry-After or a reset time gates later requests until the indicated time. The UI requests the advanced graph renderer only when needed. On a network deadline an idle worker keeps its published graph. If WASM is busy it is terminated. The next query can rebuild just the most recent published checkpoint from its existing inputs under a new query timeout. It does not fetch the interrupted batch. Cancelling or invalidating the worker drops the deferred replay. An incomplete graph always displays its coverage.

## Security checks

- One memory-only credential and consent per worker. The worker sends the
  bearer header only to `api.github.com`. Legacy session and local keys are
  removed without reading them. Only an explicit verified submission after
  successful cleanup can create a grant. See the [transition table](../development/private-repository-validation.md).
- The account label contains only a SHA-256 fingerprint prefix.
- No GitHub cookies are read and no page session is reused; the extension never
  issues authenticated requests on behalf of the page's session cookie.
- Source fetching is limited to the repository and revision in the reported
  context. Redirects are not followed for knowledge imports; repository API
  requests use fixed hosts.
- Analyzed source is data. It is never executed, imported, installed or
  interpreted as instructions.
- Content Security Policy: `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'`.
- No telemetry, analytics, remote code or third-party endpoints.
