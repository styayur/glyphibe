// SPDX-License-Identifier: MPL-2.0
// Small, hand-written probes. Never evaluate the input programs.
import { loadKernel } from "./wasm-client.mjs";
import { deepStrictEqual, equal, ok, throws } from "node:assert/strict";

const kernel = await loadKernel(process.argv[2]);
const cases = {
  py: "def next_value(x: int):\n    y = x + 1\n    return y\n",
  js: "function next_value(x) {\n  const y = x + 1;\n  return y;\n}\n",
  ts: "function next_value(x: number) {\n  const y = x + 1;\n  return y;\n}\n",
  tsx: "function next_value(x: number) {\n  const y = x + 1;\n  return y;\n}\n",
  rs: "fn next_value(x: i32) -> i32 {\n  let y = x + 1;\n  return y;\n}\n",
};
const matrix = [];
for (const [extension, text] of Object.entries(cases)) {
  const path = "fixture." + extension;
  const open = (source, revision) => ({ source, snapshot:kernel("learning/session/open",
    {repository:"matrix", revision, file:{path, source, complete:true}}) });
  const before = open(text, "first");
  const params = { path, line:3, expected_hash:before.snapshot.content_hash };
  const slice = kernel("learning/semantics", params);
  deepStrictEqual(kernel("learning/semantics", params), slice);
  const links = slice.data_flow.map(({origin, read}) => [origin.start_line,read.start_line]).sort();
  deepStrictEqual(links, [[1, 2], [2, 3]]);
  ok(slice.control_flow.some(e=>e.kind==="return" && e.exits_scope));
  const annotations = slice.operations.flatMap(o => o.accesses.flatMap(a => a.annotation ? [a.annotation.spelling] : []));
  deepStrictEqual(annotations, extension === "js" ? [] : [({py:"int",rs:"i32",ts:"number",tsx:"number"})[extension]]);
  const after = open(text.replace("+ 1","+ 2"), "second");
  throws(() => kernel("learning/semantics",params),/matching source/);
  const diff = kernel("learning/semantic_diff", {before,after});
  equal(diff.changes.length, 1);
  equal(diff.changes[0].after.name, "next_value");
  deepStrictEqual(diff.changes[0].changed, ["body","assignments"]);
  matrix.push({extension,links,annotations,returns:slice.control_flow.some(e=>e.kind==="return"),
    matched:diff.changes[0].changed});
}
console.log(JSON.stringify(matrix,null,2));
