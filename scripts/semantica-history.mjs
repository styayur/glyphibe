// SPDX-License-Identifier: MPL-2.0
// node scripts/semantica-history.mjs PREVIEW_WASM DIR_WITH_REVISION_NAMED_PY_FILES
// Inspect pinned sources as bytes. Never import or execute them.
import { deepStrictEqual, equal, throws } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { loadKernel } from "./wasm-client.mjs";

const [wasm, dir] = process.argv.slice(2);
const kernel = await loadKernel(wasm);
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const repository = "python/cpython";
const path = "Lib/bisect.py";
const keyed = "e5b2ff166f48a06e70ae831d8c9b47283fcd0c254306eee12d3dae9c55e11526";
const inputs = [
  ["de73d432bb29f6439f2db16cb991e15e09c70c26", "6a233031b5092ef33695b0a6b3232b04c43b35560801bf74bb5c84df20952c3b", [3, 15, 37, 50]],
  ["871934d4cf00687b3d1411c6e344af311646c1ae", keyed, [4, 19, 53, 68]],
  ["87adc63d66349566b6459f93be60861b9d37782f", keyed, [4, 19, 53, 68]],
  ["1fd603fad20187496619930e5b74aa7690425926", "f1cf7b85fc36b5da249813fc5ab97d9464f8cc1bc817f7146206fa2713e35999", [4, 21, 57, 74]],
];
const functions = ["insort_right", "bisect_right", "insort_left", "bisect_left"];
const documents = [];
for (const [revision, sha256] of inputs) {
  const source = await readFile(join(dir, revision + ".py"), "utf8");
  equal(digest(source), sha256);
  const snapshot = kernel("learning/session/open", { repository, revision, file: { path, source, complete: true } });
  documents.push({ snapshot, source });
}
const results = [];
for (const [i, scenario] of ["key_parameter", "same_bytes", "docstrings"].entries()) {
  const before = documents[i], after = documents[i + 1];
  const diff = kernel("learning/semantic_diff", { before, after });
  equal(diff.before.revision, inputs[i][0]);
  equal(diff.after.revision, inputs[i + 1][0]);
  const changes = diff.changes.map(({ before, after, changed, relation }) => ({
    old: before?.name, from: before?.span.start_line,
    current: after?.name, to: after?.span.start_line, changed, relation,
  }));
  const expected = scenario === "same_bytes" ? [] : functions.map((name, index) => ({
    old: name, from: inputs[i][2][index],
    current: name, to: inputs[i + 1][2][index],
    changed: scenario === "key_parameter"
      ? ["header", "body", "location", "calls", "assignments", "conditions"]
      : index === 0 ? ["body"] : ["body", "location"],
    relation: "unique_kind_and_name",
  }));
  deepStrictEqual(changes, expected);
  results.push({ scenario, changes });
}
throws(() => kernel("learning/semantic_diff", {
  before: documents[0], after: { snapshot: documents[1].snapshot, source: documents[0].source },
}), /matching sources/);
console.log(JSON.stringify({ repository, path, inputs, wasm_sha256: digest(await readFile(wasm)), results,
  mismatched_source_rejected: true }, null, 2));
