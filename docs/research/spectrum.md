# Spectrum research and design

The starting question was how to tell whether an AI-authored edit is worth
checking. The [pre-implementation answer key](../development/spectrum-plan.md)
contains the source readings used for this design. No interview data was
available. A person following a call needs both ends of that call, the reason
for the match, and a way to see missing context.

## Reading decisions

1. Start from the selected source. A file can introduce declarations without
   revealing a business purpose. Architecture begins with an import and up to
   three references. The outline stays useful with networking disabled.
2. After an explicit request, find the module under its language's path rules.
   Look up the binding inside that module. Follow at most 16 named forwarding
   steps and reject repeated path/name pairs. Use the existing resolver for
   graph calls and indexed symbol lookup. Preserve observed import syntax and
   distinguish the inferred target. Never use repository-wide name similarity.
3. Use live source nodes and evidence-bearing calls, imports, references and
   implementations. Exclude historical edges, containment and communities.
   Traverse incoming edges breadth first in source order. A path example
   follows calls only. A reference to a callback does not prove invocation.
   An edge can have several sites. Collapse references that only repeat calls.
4. For each queried file show three definitions and up to two operations from distinct callers,
   preferring a cross-file call where available. An immediate return, assignment,
   argument or field access can explain how a result is used. This does not
   establish data flow through arbitrary statements. A possible route starts
   at a discovered caller, with a source location for each step.
5. The [Git patch format](https://git-scm.com/docs/diff-format) distinguishes
   before and after images, extended headers and merge formats. Accept a
   narrow unified subset. Consume hunk counts before recognizing another
   header so that a removed line starting with dashes cannot change paths.
   A post-image lookup uses added lines only. Deleted lines cannot identify a
   vanished declaration without a base snapshot. Return unmapped paths.
   Suggest checking the observed call sites, with no assertion of test coverage.

## Handoff to another agent

[Aider's repository map](https://aider.chat/docs/repomap.html) uses a relevance
budget. [Repomix's security guide](https://repomix.com/guide/security) describes
scanning file content for sensitive data. For a focused question we can avoid
including file bodies in the first place. A user can preview the bounded JSON,
check names and paths, then copy it into their chosen tool. Path and symbol
names themselves can disclose private information. This is no secret scanner.
No built-in assistant, remote service, clipboard permission or automatic send
is needed. The report labels repository text as untrusted data.

The [MCP tools specification](https://modelcontextprotocol.io/specification/2025-06-18/server/tools)
supports a structured object with a text representation for older clients.
The existing SDK serializes both. The independent client compares both forms
with CLI and WASM. A consumer should retain coverage and unknowns, retrieve
source at the cited revision, and independently check any proposed test.

## Contract and cost

The new CLI subcommand, read-only indexed MCP tool and WASM dispatch method
are additive. No changed graph schema, anchor construction, public Rust data
fields, permissions, cache visibility policy or dependency versions. The new
Rust method is Graph::spectrum. Parser cache identity moves from parser-12
to parser-14. Old graph JSON can still be read. Reanalyze for new resolution
and call-use hints. Existing import edges still carry observed syntax and
call edges carry inference. Call evidence notes may include a byte offset,
static spelling and usage hint. Do not parse those notes as an API.

The browser never starts repository analysis just to switch scales.
Spectrum reads the existing index on demand. In v1.4.0 each query built temporary
lookups by scanning live nodes and edges. The one-shot `Graph::spectrum`
method still does this. The [browser](../../crates/glyphibe-browser/src/lib.rs)
now reuses a [lazy lookup](../../crates/glyphibe-core/src/spectrum.rs) for
the life of a graph snapshot. See the [paired kernel measurements](../benchmarks/assurance-141.md#kernel-comparison).

Each query caps seeds, reverse edges, hop
depth, sites, paths and serialized report size. These limits bound displayed
results. They do not establish a constant memory cost for a large index.
The repository acquisition policy and 60-second worker budget remain in
force. See the [measurement record](../benchmarks/spectrum.md).

The maintainer approved the four additive interfaces and v1.4.0 on 2026-12-16.
No new global symbol identity is introduced. Hosted checks, independent
artifact review, real accounts and participant studies have separate evidence.
