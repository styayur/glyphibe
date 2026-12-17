# Semantica development preview

This branch still has the Assurance II version number. The public release sequence and the verification ledger are tracked [separately](semantica-progress.md). The preview adds two version 1 responses to the existing Rust engine. It installs no language server, runs no user code and requires no model.

## Follow a value

In a complete file, open a line or block and expand **Where do values come from and what paths can follow?** Each line button reveals the corresponding source location. A link from a write to a read means that a path in the local model can connect them. Test both outcomes before relying on a branch prediction. A missing link can mean that the binding, scope or path is unknown.

For example, choose line 2 in the example below. The parameter on line 1 may supply `x`. If you change how `y` is computed, inspect the comparison on line 3 and the return on line 4. With ordinary integers, changing `x` from 3 to 4 changes `y` from 9 to 12. That crosses the threshold of 10. Try the equality case too. A different runtime type could have a different meaning for multiplication.

![The selected assignment, its input and two places to check](../images/semantica/selected-flow.png)

Selecting the comparison instead brings its input from line 2 forward. Open **Values on other lines** to see the rest of the local links. The headings use the requested line, which is the start line for a block. A read without a local origin, an absent link and a budget limit are different kinds of missing evidence. None can prove an edit safe.

| Reader | Local evidence | Two sources |
| --- | --- | --- |
| Rust | `LearningEngine::semantics(SemanticRequest)` | `glyphibe_learning::semantic_diff(DiffRequest)` |
| CLI | `glyphibe --repo tests/fixtures/python semantics main.py --line 24 --budget 16` | `glyphibe --repo my-project semantic-diff old/check.py new/check.py` |
| MCP | `semantics` with path, line, optional budget and expected_hash | `semantic_diff` with before, after and optional before_hash and after_hash |
| WASM | `learning/semantics` after opening a complete learning session | `learning/semantic_diff` with before and after, each containing source and its complete snapshot |

For a repeat read, copy the returned content_hash into `--expected-hash`. Diff uses `--before-hash` and `--after-hash`. Glyphibe uses its existing length-prefixed source fingerprint. A release asset checksum has a different purpose. The two local paths must already exist within the selected root. The disk adapters compare working files and report their individual fingerprints and current repository revision. They never check out historical commits. For a PR, the extension supplies the merge base and head as separate, pinned GitHub snapshots.

## Inspect a change

On Files changed, explicitly read the file list, select a path and expand **Which functions changed?** Open the old and new links. Check the signature, assignments, calls, conditions and explicit return statements. Index the head on demand to inspect current users. A disappeared caller in the old version can be missing from that view. The existing paste workflow remains available.

![Function changes in a controlled Chromium review](../images/semantica/semantic-diff.png)

### Analysis boundaries

1. Syntax comes from the cached complete source tree. A selected callable above 128 KiB is rejected. A partial source cannot support a flow query.
2. Binding uses a resolved symbol and a declaration span. The Python resolver inspects both arms of a guard. A simple assignment to a different ASCII name can preserve the queried binding. Assignments to the same name, unpacking, assignment expressions, comprehensions, unsupported syntax and exhausted budgets can leave references unresolved.
3. Operations carry statement kinds, source spans and reads, writes, declarations and calls. Supported explicit annotations are source observations. The engine does not type-check the program. A null symbol conveys uncertainty.
4. Within each modeled graph, start with reads closest to the requested line and use source byte order for ties. For each read, search predecessor nodes back to a matching write or parameter. Stop at omitted or incompletely projected predecessor nodes and the first matching write on each path. Stop after 8,192 predecessor visits per flow graph. The evidence budget is 1–64, default 24, per collection and per statement for accesses. A truncated projection can omit paths.
5. Branch, loop and exit edges describe structured control. Runtime dispatch, exceptions crossing calls, aliases and branch feasibility remain unknown. The result distinguishes a call used directly as an argument, assignment or return where syntax proves that use.
6. Repository callers and dependencies still come from Spectrum. Local value links never jump from one function into another on name similarity. General interprocedural value propagation remains NOT_VERIFIED.
7. Diff validates snapshot identity, size, syntax and fingerprint before comparing named functions with bodies. It limits each file to 128 KiB, 128 definitions, 50,000 visited nodes and 4 MiB of cumulative traversal spans. Unique kind and name are a matching heuristic. A unique unchanged body can suggest a rename. Ambiguous overloads can appear as unmatched. Header changes include formatting, location changes include line shifts and a missing difference cannot prove semantic equivalence.
8. Explanation reuses the same evidence across the panel, CLI, MCP and Rust. A separate explicit export preview is required for external agent context.

### Reuse and cancellation

One small projection is retained per engine, keyed by the complete snapshot, line and normalized budget. The engine rechecks an expected fingerprint before looking up the entry. It retains only sources up to 64 KiB with budgets up to 32 and up to 128 total accesses. Registering a source clears the retained projection. Replacing source bytes also invalidates resolver and graph evidence. The extension cancels superseded input requests and discards obsolete workers. Persistent semantic storage, fine-grained reverse dependency repair and preemptive scheduling inside one synchronous Rust traversal remain unimplemented.

[192 alternating measurements](../benchmarks/semantica-cache.json) cover the same fixture on two content revisions. All paired results matched and the second source rejected the prior fingerprint. The 186 repeats had a median of 0.365 ms before caching and 0.060 ms after caching. The maximum increased from 2.46 to 5.01 ms. [The harness](../../scripts/semantica-cache.mjs) keeps the first six queries and all tails. These are development kernels on Windows, measured before the later annotation and guard changes. Spectrum 1.4.0 had no such query.

### Comparison with Spectrum

The public Spectrum kernel and the Windows development kernel at b511c03 carry different digests in the [raw paired observations](../benchmarks/semantica-spectrum.json). The development package still reports version 1.4.1. Run [the query harness](../../scripts/assurance-pairs.mjs) with both WASM paths. All 96 complete reports matched. The first query on the 300-file graph got slower, from 3.16 to 10.20 ms. The table shows warm queries after the first lookup on each graph. All cold samples are in the JSON.

| Files | Query | Pairs | Spectrum median ms | Preview median ms | Spectrum max ms | Preview max ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 10 | Caller file | 30 | 0.252 | 0.252 | 0.683 | 0.402 |
| 10 | Upstream line | 32 | 0.662 | 0.633 | 2.913 | 8.247 |
| 300 | Caller file | 15 | 2.570 | 0.322 | 7.045 | 0.587 |
| 300 | Upstream line | 16 | 5.780 | 3.044 | 11.911 | 6.781 |

These timings cover isolated graph queries. They do not measure panel startup or guarantee a memory plateau. See the [startup and memory observations](../benchmarks/assurance-141.md).

The [reading comparison](../benchmarks/semantica-reading.json) runs eight questions in both English and Chinese. Spectrum met 8 of 16 checks and the preview met 16 of 16. Both passed the token span, return lines, midpoint read and write evidence and incomplete-source warning. The preview added the importer, a citation for the reverse link, the outgoing dependency and a lead for the exported function. Four questions directly probe those additions. The two languages reuse the same examples. These counts cannot measure general accuracy or human comprehension. Run [the script](../../scripts/semantica-reading.mjs) with the published WASM, candidate WASM and the pinned CPython file below. The later guard change preserved every outcome. The [participant protocol](intuition-preview.md#human-comprehension-protocol) remains NOT_EXECUTED.

### Following a real loop variable

The first [CPython probe](../benchmarks/semantica-bisect-before.json) returned the four expected control transfers but missed all three uses of the midpoint in [bisect_right](https://github.com/python/cpython/blob/0fb18b02c8ad56299d6a2910be0bab8ad601ef24/Lib/bisect.py#L41-L46). Assignments to other names in a branch blocked lookup. The [recheck](../benchmarks/semantica-bisect-after.json) connected line 42 to 43, 44 and 46. The CLI gave the same three possible uses. The two writes occur on alternative paths. A run cannot be inferred from the static edges. Bounds modified by the loop remain unresolved in this probe.

Run [the source check](../../scripts/semantica-bisect.mjs) with an unmodified copy of Lib/bisect.py at 0fb18b02c8ad56299d6a2910be0bab8ad601ef24 and the preview WASM. The script verifies the SHA-256 and identifier byte spans, then checks both conditional exits, the loop body and exit, and the complete list of midpoint reads. A missing or additional read fails the check. No CPython code runs.

### Historical changes in CPython

The [history probe](../../scripts/semantica-history.mjs) compares four unchanged copies of Lib/bisect.py from [the key parameter change](https://github.com/python/cpython/commit/871934d4cf00687b3d1411c6e344af311646c1ae) and [the later docstring change](https://github.com/python/cpython/commit/1fd603fad20187496619930e5b74aa7690425926), each with its first parent. Save each file as its full commit ID with a .py extension in a separate directory. Run the script with the WASM path and that directory. It verifies SHA-256 before making any query. The [observations](../benchmarks/semantica-history.json) contain hashes, coordinates and change categories only.

- The addition of the key argument changed the headers, bodies, calls, assignments and conditions of four functions. All four old and new start lines matched.
- Two different revisions with identical file bytes produced no function changes.
- The docstring edit changed four bodies and shifted three definitions. It produced no header, call, return, assignment or condition changes. A changed body alone says little about runtime behavior.
- Supplying old bytes with a newer, different content identity failed closed.

### Reassignments and incomplete statements

Regression tests initially linked a Rust return to the initializer across an intervening assignment. The repair distinguishes a direct write from a read followed by a write. The regression cases cover Rust and TypeScript reassignment, Rust and TypeScript compound updates and JavaScript increment. When access evidence for a statement is truncated, the backward search stops at that statement. It cannot recover a previous value by silently jumping over a hidden write. An indexed store reads the container and index. This model does not describe changes to individual elements or mutable aliases.

### Optional language server decision

The current implementation launches no server. A future native adapter could consume definition, references, type definition, hover and diagnostic responses from a separately authorized server that advertises those capabilities. See the [LSP specification](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/) and the [workspace trust threat model](https://code.visualstudio.com/docs/editing/workspaces/workspace-trust). Keep browser analysis independent.

Require explicit trust for the server binary, project and allowed roots. Never discover executables via repository configuration or automatically install tools. A server that needs builds, plugins, proc macros or arbitrary scripts would need separate authorization and containment. Limit access to the chosen files, reject edits and command requests, disable network access and treat all replies as untrusted data. Bind every reply to document version, content fingerprint, negotiated position encoding and canonical in-root path. Discard stale or late replies. A failure should leave the deterministic result available. No server capability is included in the current acceptance claims.

## Language probes

[Run the probes](../../scripts/semantica-matrix.mjs) with Node and the built WASM file. Each tiny function takes one argument, computes a local value and returns it explicitly. The second revision changes the assignment. The assertions require exactly two directed links, an exit, the listed annotation, invalidation of the old hash and matching body and assignment changes.

| Grammar | Parameter to assignment to return | Observed annotation | Change probe |
| --- | --- | --- | --- |
| Python | PASS | int | PASS |
| JavaScript | PASS | None in source | PASS |
| TypeScript | PASS | number | PASS |
| TSX | PASS | number | PASS |
| Rust | PASS | i32 | PASS |
| TOML | NOT_EXECUTED | Configuration fields use the existing reader | Executable flow unsupported |

The first Rust probe returned a duplicate read from the wrapper around a return expression. The wrapper now yields to the return itself. A separate loop probe first failed because a standalone call was absent from the body. Both regressions have dedicated tests. These observations do not establish equivalent precision across languages. TSX was tested on a function without JSX. The matrix does not assess implicit returns, generated code, macros, dynamic dispatch, framework side effects or inference of generic types.
