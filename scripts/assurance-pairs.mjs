// SPDX-License-Identifier: MPL-2.0
// node scripts/assurance-pairs.mjs BASELINE_WASM CANDIDATE_WASM
import { deepStrictEqual, equal, throws } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { loadKernel } from "./wasm-client.mjs";

const kernels = [];
for (const path of process.argv.slice(2)) {
  const call = await loadKernel(path);
  kernels.push({ call, version: call("version").version,
    sha256: createHash("sha256").update(await readFile(path)).digest("hex") });
}
equal(kernels.length, 2);
const pairs = [];
for (const size of [10, 300, 10]) {
  const revision = "fixture-" + pairs.length;
  const files = [{ path: "base.py", source: "def leaf(x): return x\n" }];
  for (let i = 1; i < size; i++) files.push({ path: "user" + i + ".py",
    source: "from base import leaf\ndef caller" + i + "(x): return leaf(x)\n" });
  for (const { call } of kernels) {
    call("session/new", { repository: "generated", revision });
    for (let i = 0; i < size; i += 32) call("session/add", { files: files.slice(i, i + 32) });
    call("session/finish", { maxFiles: 300, learning: true });
  }
  for (let i = 0; i < 32; i++) {
    const query = i % 2 ? { path: "base.py", line: 1 } : { path: "user" + (1 + i % (size - 1)) + ".py" };
    const ms = [], reports = [];
    for (const k of ((i + Math.floor(pairs.length / 32)) % 2 ? [1, 0] : [0, 1])) {
      const start = performance.now();
      reports[k] = kernels[k].call("graph/spectrum", query);
      ms[k] = performance.now() - start;
    }
    deepStrictEqual(reports[0], reports[1]);
    equal(reports[1].revision, revision);
    equal(reports[1].coverage.admitted, size);
    pairs.push({ size, revision, i, query, ms });
  }
  for (const { call } of kernels) {
    call("session/reset");
    throws(() => call("graph/spectrum", { path: "base.py" }));
  }
}
console.log(JSON.stringify({ kernels, pairs }, null, 2));
