#!/usr/bin/env node
// Exercised by CI and release verification: loads the built Graph API WASM
// module outside a browser, drives one Python session and checks the envelope.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const wasmPath = process.argv[2] ?? join(root, "target/wasm32-unknown-unknown/release/glyphibe_browser.wasm");
const { instance } = await WebAssembly.instantiate(await readFile(wasmPath), {});
const { memory, gb_alloc, gb_free, gb_call, gb_release } = instance.exports;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function write(bytes) {
  const pointer = gb_alloc(bytes.length);
  new Uint8Array(memory.buffer, pointer, bytes.length).set(bytes);
  return pointer;
}

function call(method, payload = null) {
  const methodBytes = encoder.encode(method);
  const methodPointer = write(methodBytes);
  const payloadBytes = payload === null ? new Uint8Array() : encoder.encode(JSON.stringify(payload));
  const payloadPointer = payloadBytes.length ? write(payloadBytes) : 0;
  const resultPointer = gb_call(methodPointer, methodBytes.length, payloadPointer, payloadBytes.length);
  const length = new DataView(memory.buffer).getUint32(resultPointer, true);
  const envelope = JSON.parse(decoder.decode(new Uint8Array(memory.buffer, resultPointer + 4, length)));
  gb_release(resultPointer);
  gb_free(methodPointer, methodBytes.length);
  if (payloadBytes.length) gb_free(payloadPointer, payloadBytes.length);
  if (!envelope.ok) throw new Error(`${method}: ${envelope.error}`);
  return envelope.data;
}

function expect(condition, label) {
  if (!condition) throw new Error(`assertion failed: ${label}`);
  console.log(`ok - ${label}`);
}

const version = call("version");
expect(version.schemaVersion === 1, "schema version 1");
expect(version.languages.includes("python"), "python listed");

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
call("session/reset");
expect(true, "session reset");
