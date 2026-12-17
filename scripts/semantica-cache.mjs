// SPDX-License-Identifier: MPL-2.0
// node scripts/semantica-cache.mjs <uncached.wasm> <cached.wasm>
import { deepStrictEqual, throws } from "node:assert";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { loadKernel } from "./wasm-client.mjs";

const paths = process.argv.slice(2);
if (paths.length !== 2) throw Error("Provide the uncached and cached WASM modules");
const hashes = await Promise.all(paths.map(async p => createHash("sha256").update(await readFile(p)).digest("hex")));
const kernels = await Promise.all(paths.map(loadKernel));
const rows = [];
const path = "main.py";
const source = await readFile(new URL("../tests/fixtures/python/main.py",import.meta.url),"utf8");
let previous;
for (const [revision, text] of [["first",source],["edited",source.replace("base = calculate(value)","base = calculate(value + 1)")]]) {
  const snapshots = kernels.map(call => call("learning/session/open",{repository:"fixture",revision,file:{path,source:text,complete:true}}));
  deepStrictEqual(...snapshots);
  if (previous) {
    for (const call of kernels) throws(() => call("learning/semantics",{path,line:24,expected_hash:previous}),/matching source/);
  }
  previous = snapshots[0].content_hash;
  for (const line of [24,5,35]) {
    for (let i=0;i<32;i++) {
      const times=[],answers=[];
      for (const k of i%2 ? [1,0] : [0,1]) {
        const start = performance.now();
        answers[k]=kernels[k]("learning/semantics",{path,line,expected_hash:previous});
        times[k]=performance.now()-start;
      }
      deepStrictEqual(...answers);
      rows.push({revision,line,i,uncached_ms:times[0],cached_ms:times[1]});
    }
  }
}
console.log(JSON.stringify({host:[process.platform,process.arch,process.version],hashes,rows},null,2));
