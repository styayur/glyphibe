#!/usr/bin/env node
// Exercised by CI and release verification: loads the built Graph API WASM
// module outside a browser, drives one Python session and checks the envelope.
import { deepStrictEqual, throws } from "node:assert";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const wasmPath = process.argv[2] ?? join(root, "target/wasm32-unknown-unknown/release/glyphibe_browser.wasm");
import { loadKernel } from "./wasm-client.mjs";
const call = await loadKernel(wasmPath);

function expect(condition, label) {
  if (!condition) throw new Error(`assertion failed: ${label}`);
  console.log(`ok - ${label}`);
}

const version = call("version");
expect(version.schemaVersion === 1, "schema version 1");
expect(version.languages.includes("python"), "python listed");

const focused = { repository: "fixture", revision: "source-revision", file: {
  path: "active.py", source: "def sample(x):\n    return x + 1\n", complete: false,
  observedRanges: [{ start_line: 1, end_line: 2 }],
} };
const opened = call("learning/session/open", focused);
expect(opened.complete === false && opened.content_hash.length === 64, "learning opens a bound partial snapshot before graph creation");
throws(() => call("learning/semantics", {path: "active.py", line: 2}), /complete matching source/);
const doc = (revision, source) => ({source, snapshot: call("learning/session/open", {
  repository: "fixture", revision, file: {path:"example.py", source, complete:true},
})});
const pair = {before: doc("a", "def tax(x): return x * 2"), after: doc("b", "def tax(x): return x * 3")};
const change = call("learning/semantic_diff", pair);
deepStrictEqual(change.changes[0].changed, ["body", "returns"]);
throws(() => call("learning/semantic_diff", {...pair, after:{...pair.after,source:pair.before.source}}), /matching sources/);
call("learning/session/open", focused);
const rangeRequest = { path: "active.py", scope: "line_range", start_line: 2, end_line: 2 };
const selected = call("learning/range", rangeRequest);
expect(selected.coverage.complete === false && selected.tokens.some(token => token.text === "return"), "graph-free range preserves exact source and partial coverage");
call("session/new", { repository: "unrelated", revision: "graph-revision" });
expect(call("learning/snapshot", { path: "active.py" }).content_hash === opened.content_hash, "new graph cannot overwrite active learning");
call("session/reset");

call("session/new", { repository: "fixture", revision: "unversioned" });
const files = [];
for (const name of ["main.py", "helpers.py"]) {
  files.push({ path: name, source: await readFile(join(root, "tests/fixtures/python", name), "utf8") });
}
const added = call("session/add", { files });
expect(added.queued === 2, "two files queued");
const finished = call("session/finish", { resolution: 1.0 });
expect(finished.nodes > 0 && finished.edges > 0, "graph has nodes and edges");

const summary = call("graph", { includeEvidence: false });
const nodes = Object.values(summary.nodes);
const calculate = nodes.find((node) => node.label === "calculate");
expect(calculate, "calculate node present");
const explanation = call("explain", { nodeId: calculate.id, depth: 2, language: "en" });
expect(typeof explanation.title === "string" && explanation.title.length > 0, "explanation returned");
expect(Array.isArray(explanation.facts) && explanation.facts.length > 0, "explanation carries facts");
expect(explanation.source && explanation.source.path === "main.py", "explanation cites main.py");

const search = call("search", { query: "factorial", limit: 5 });
expect(search.nodes.some((node) => node.label === "factorial"), "search finds factorial");
const neighbors = call("neighbors", { nodeId: calculate.id });
expect(neighbors.nodes.some((node) => node.id === calculate.id), "neighbors include self");
const cycles = call("cycles");
expect(Array.isArray(cycles.cycles), "cycles accepted");
const parity = call("graph", { includeEvidence: true });
expect(parity.edges.some((edge) => edge.relation === "calls"), "call edges preserved");
expect(!JSON.stringify(summary).includes('"sources":[{"'), "summary strips evidence source text");

for (const [path, peer] of [["main.py","helpers.py"],["helpers.py","main.py"]]) {
  const anchor = call("learning/inspect", {path, scale:"architecture"});
  const explanation = call("learning/explain", {anchor,depth:1,language:"en"});
  const indexed = explanation.sections.find(s => s.id === "dependencies");
  expect(indexed?.evidence.some(s=>s.path==="main.py" && [1,2].includes(s.start_line)) &&
    explanation.summary.includes(peer) && explanation.sections[0].body === explanation.summary, "cited architecture direction for " + path);
}
const capabilities = call("learning/capabilities", { path: "main.py" });
expect(capabilities.language === "python" && capabilities.line, "learning capabilities returned");
const token = call("learning/inspect", {
  path: "main.py",
  scale: "token",
  line: 4,
  column: 4,
  unit: "utf16_code_unit",
});
expect(token.scale === "token" && token.primary.start_line === 4, "token anchor on the calculate declaration");
expect(token.symbol?.name === "calculate", "token anchor resolves calculate without name guessing");
const learningExplanation = call("learning/explain", { anchor: token, depth: 3, language: "en" });
expect(learningExplanation.presentation?.version === 1, "versioned reading document returned");
expect(learningExplanation.sections.length >= 3, "D3 explanation returned");
expect(
  learningExplanation.evidence.sources.some((span) => span.path === "main.py"),
  "learning explanation cites its snapshot",
);
const related = call("learning/related", { anchor: token });
expect(Array.isArray(related), "related objects returned");
const block = call("learning/inspect", { path: "main.py", scale: "block", line: 5 });
expect(block.scale === "block" && block.block_ids.length > 0, "block anchor from a line");
const projection = call("learning/zoomOut", { anchor: block, limit: 10 });
expect(projection.scale === "file" && projection.anchors.length === 1, "block zooms out to file");
expect(projection.note.includes("bounded"), "projection discloses its bound");
const evidence = call("learning/evidence", { anchor: token });
expect(evidence.sources.length > 0 && evidence.note.includes("No runtime"), "evidence is observed-only");
call("session/reset");
expect(true, "session reset");

if (process.env.GLYPHIBE_PARITY_CLI) {
  for (const path of ["python/main.py", "rust/lib.rs", "javascript/main.js", "typescript/helper.ts", "typescript/main.tsx"]) {
    const fixture = join(root, "tests/fixtures");
    const args = ["--repo", fixture, "learn", path, "--line", "1", "--end-line", "3", "--scale", "line"];
    const native = JSON.parse(execFileSync(process.env.GLYPHIBE_PARITY_CLI, args, { encoding: "utf8" }));
    const { repository, revision } = native.range.snapshot;
    call("learning/session/open", { repository, revision, file: { path, source: await readFile(join(fixture, path), "utf8") } });
    const line = path === "python/main.py" ? 24 : 2;
    const slice = call("learning/semantics", {path, line, expected_hash: native.range.snapshot.content_hash});
    const cli = execFileSync(process.env.GLYPHIBE_PARITY_CLI,
      ["--repo", fixture, "semantics", path, "--line", String(line)], { encoding: "utf8" });
    deepStrictEqual(slice, JSON.parse(cli));
    expect(slice.schema_version === 1, "WASM and CLI semantic evidence match for " + path);
    throws(() => call("learning/semantics", {path, line, expected_hash: "old"}), /complete matching source/);
    const result = call("learning/range", {
      path, scope: "line_range", start_line: 1, start_column: 0, end_line: 3, unit: "utf8_byte",
    });
    const { cache_hit: cacheHit, ...range } = result;
    expect(cacheHit === false, "first request is a range cache miss");
    deepStrictEqual(range, native.range);
    expect(true, "WASM and native range evidence match for " + path);
    const anchor = call("learning/inspect", {
      path, scale: "line", line: 1, column: 0, end_line: 3, unit: "utf8_byte",
    });
    const explained = call("learning/explain", { anchor, depth: 2, language: "en" });
    deepStrictEqual(explained.presentation, native.explanation.presentation);
    deepStrictEqual(explained.summary, native.explanation.summary);
    expect(explained.presentation?.version === 1, "native/WASM presentation parity for " + path);
  }
}
