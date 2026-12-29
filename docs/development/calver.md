# Renaissance versioning and upgrade

Use UTC year, unpadded month and a patch counter starting at zero. A second release in the same month increments the patch. Old SemVer tags and assets stay immutable. The first source candidate is `2026.12.0-rc.1`. Stable has no suffix. A candidate can be promoted only through a reviewed version change, a fresh build and full verification on main. If the month rolls over, choose that month's next unused number and repeat the checks.

## Product identifiers

[Cargo](https://doc.rust-lang.org/cargo/reference/manifest.html#the-version-field), [npm](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/), [Tauri](https://v2.tauri.app/reference/config/#version), CLI, MCP server information, filenames and extension version_name carry the same three-component string with optional prerelease. Git tags add a leading v. The [Chrome numeric version](https://developer.chrome.com/docs/extensions/reference/manifest/version) uses a fourth field. Each component is at most 65535. Patch is 0–65535 and N is 1–9999. A later stage sorts after every previous stage within the patch.

| Product | Manifest version |
| --- | --- |
| 2026.12.0-alpha.1 | 2026.12.0.1 |
| 2026.12.0-beta.1 | 2026.12.0.10001 |
| 2026.12.0-rc.1 | 2026.12.0.20001 |
| 2026.12.0-rc.2 | 2026.12.0.20002 |
| 2026.12.0 | 2026.12.0.65535 |

The desktop uses NSIS. Do not interpret the numeric Windows file resource as a channel. Verify the embedded application version, CLI, filenames, provenance and actual upgrade path. No MSI is shipped. An MSI would need a different mapping because [Windows Installer limits its major component to 255](https://learn.microsoft.com/en-us/windows/win32/msi/productversion). Run `python scripts/check-version.py` to compare the manifests and locks. The additional `--stable` check enforces the UTC month and rejects prereleases. Follow [the release procedure](releasing.md) for the remaining gates.

## Independent contracts

| Boundary | Negotiation and ownership |
| --- | --- |
| SQLite | Layout 1 describes the pre-existing tables. No rewrite or change to PRAGMA user_version. Reuse only for the same canonical root. |
| Export | schema_version 1. Consumers validate references and reject unsupported versions. Preserve all edges and spans. |
| Query API | Version 1. Consumers may discover it via CLI doctor. Preserve evidence, revision, coverage and uncertainty when adapting a result. |
| MCP | Negotiate protocolVersion through initialize and inspect tools/list. serverInfo.version identifies the product. |
| WASM | ABI 1. Validate kernel metadata before consuming query results. Keep interface changes separate from dates. |
| Extension | Manifest V3, cache layout 3 and row format 2 have separate lifetimes. See [cache migration](../architecture/browser-extension.md#cache-layout). |

Future AnamaAura and CodeForge Engine clients can each use the same read-only [stdio tools](../user-guide/cli-and-mcp.md) or schema-checked graph exports. Bind requests to a selected repository and snapshot. Do not pass browser session tokens or read SQLite tables as a cross-product API. Integration remains unevaluated.

## Reproduce an upgrade

1. Verify the archived v1.4.1 and candidate executables against independently authenticated release evidence. Close other writers. Back up the index with SQLite's backup API or copy the closed, checkpointed database with any sidecars. Retain original settings and a separate browser profile for rollback.
2. Run `python scripts/compare-releases.py VERIFIED_OLD VERIFIED_CANDIDATE NEW_DIRECTORY --rounds 10`. The script writes public fixture copies, indexes, exports, raw subprocess streams, integrity checks, search equality and interleaved timings. A cold index is a new database. The OS cache remains uncontrolled.
3. Run `cargo run --locked -p glyphibe-core --example relation_delta -- NEW_DIRECTORY/before.json NEW_DIRECTORY/after.json` to compare adjacency replacement with a full rebuild. Production still reconstructs relationships and serializes the complete snapshot.
4. Exercise the old and new Windows packages in an isolated user environment and the browser with synthetic credentials. The extension upgrades v2 atomically. An older extension cannot open a v3 cache. To roll back, restore the isolated pre-upgrade profile or use a fresh profile and reanalyze. Never copy session tokens. A failed upgrade or cache cleanup must be visible.

If a local index is damaged, preserve the failure and use an unused `--index` path for a fresh analysis. Check integrity and compare coverage before retiring the backup. Desktop theme, opacity and language are stored under `glyphibe.workspace.v1`. Existing extension language and depth are retained. Unrecognized theme settings fall back to light.

## Relationship replay cost

The [example](../../crates/glyphibe-core/examples/relation_delta.rs) maintains
an edge map and two adjacency maps. For E total edges, K touched owners and
D removed plus inserted edges, replacement takes O((K + D) log(E + D + 2))
ordered-map operations, with O(D) temporary keys. Count string and evidence
sizes separately. Rebuild and full owner discovery still take O(E log(E + 2))
work and O(E) storage for comparable before and after graphs. The example
checks exact equality including stale edges, self loops, evidence and both
directions. Owner moves must include both owners. Duplicate IDs and conflicts
fail before mutation. Production still rebuilds relationships. File-level
invalidation and atomic incremental publication belong to Scalability.
