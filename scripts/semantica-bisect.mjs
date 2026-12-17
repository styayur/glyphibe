// SPDX-License-Identifier: MPL-2.0
// Pass the unmodified pinned Lib/bisect.py and one or more development kernels.
// No source bytes are included in the observations. All supplied kernels must pass.
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { equal } from "node:assert/strict";
import { loadKernel } from "./wasm-client.mjs";

const [external, ...kernels] = process.argv.slice(2);
if (!kernels.length) throw new Error("Provide Lib/bisect.py and at least one preview WASM file");
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const bytes = await readFile(external);
equal(digest(bytes), "f1cf7b85fc36b5da249813fc5ab97d9464f8cc1bc817f7146206fa2713e35999");
const path = "Lib/bisect.py";
const revision = "0fb18b02c8ad56299d6a2910be0bab8ad601ef24";
const expected = [43, 44, 46];
const branches = [[43, "true", 44], [43, "false", 46], [41, "loop_body", 42], [41, "loop_exit", 54]];
const results = [];
const at = span => bytes.subarray(span.start_byte, span.end_byte).toString();
for (const wasm of kernels) {
  const call = await loadKernel(wasm);
  const snapshot = call("learning/session/open", {
    repository: "python/cpython", revision, file: { path, source: bytes.toString(), complete: true },
  });
  const flow = call("learning/semantics", { path, line: 42, budget: 64, expected_hash: snapshot.content_hash });
  const reads = flow.data_flow.filter(edge =>
    edge.origin.start_line === 42 && at(edge.origin) === "mid" && at(edge.read) === "mid"
  ).map(edge => edge.read.start_line).sort((a, b) => a - b);
  const missing = branches.filter(([from, kind, to]) =>
    !flow.control_flow.some(e => e.from.start_line === from && e.kind === kind && e.to?.start_line === to));
  const passed = !flow.truncated && !missing.length && reads.length === expected.length &&
    reads.every((line, i) => line === expected[i]);
  results.push({ wasm_sha256: digest(await readFile(wasm)), reads, missing, truncated: flow.truncated,
    status: passed ? "PASS" : "FAILED" });
  if (!passed) process.exitCode = 1;
}
console.log(JSON.stringify({ revision, path, source_sha256: digest(bytes), expected, branches, results }, null, 2));
