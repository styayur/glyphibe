// SPDX-License-Identifier: MPL-2.0
// Measure deterministic query limits independently of network and panel startup.
import { deepStrictEqual, equal, ok, throws } from "node:assert/strict";
import { loadKernel } from "./wasm-client.mjs";

const call = await loadKernel(process.env.GLYPHIBE_WASM ?? "target/wasm32-unknown-unknown/release/glyphibe_browser.wasm");
const limits = { maxFiles: 300, maxFileBytes: 2097152, maxTotalBytes: 25165824, maxGraphNodes: 250000, learning: true };
const query = { path: "base.py", line: 1, hops: 3 };
const files = [{ path: query.path, source: "def leaf(value): return value\n" }];
for (let i = 0; i < 300; i++) {
  const label = String(i).padStart(3, "0");
  files.push({ path: "user" + label + ".py", source: "from base import leaf\ndef caller" + label + "(x): return leaf(x)\n" });
}
const samples = [];
for (const count of [10, 300, 301]) {
  const admitted = Math.min(count, limits.maxFiles);
  const start = performance.now();
  call("session/new", { repository: "generated", revision: "fixed" });
  for (let i = 0; i < count; i += 32) call("session/add", { files: files.slice(i, Math.min(i + 32, count)) });
  call("session/finish", limits);
  const graphMs = performance.now() - start;
  const queryMs = [];
  let first;
  for (let i = 0; i < 30; i++) {
    const before = performance.now();
    const result = call("graph/spectrum", query);
    queryMs.push(performance.now() - before);
    first ??= result;
    deepStrictEqual(result, first);
  }
  equal(first.coverage.admitted, admitted);
  equal(first.coverage.omitted, count - admitted);
  equal(first.upstream.length, Math.min(admitted - 1, 64));
  equal(first.coverage.limits.includes("upstream_limit"), admitted > 65);
  equal(first.routes.length, 8);
  ok(first.coverage.limits.includes("route_limit"));
  equal(first.upstream[0].from.name, "caller000");
  equal(first.upstream.at(-1).from.name, "caller" + String(first.upstream.length - 1).padStart(3, "0"));
  for (const request of [
    { ...query, hops: 7 }, { ...query, line: 0 }, { ...query, diff: "mixed" },
    { diff: "--- a/../bad\n+++ b/base.py\n@@ -1 +1 @@\n-old\n+new" },
    { diff: "--- a/base.py\n+++ b/base.py\n@@ -1 +1 @@\n-old\n+" + "x".repeat(262144) },
    { diff: "--- a/base.py\n+++ b/base.py\n@@ -1,2 +1 @@\n-old\n+new" },
  ]) throws(() => call("graph/spectrum", request));
  deepStrictEqual(call("graph/spectrum", query), first);
  samples.push({ count, graphMs, queryMs, bytes: Buffer.byteLength(JSON.stringify(first)),
    links: first.upstream.length, paths: first.routes.length, coverage: first.coverage });
  call("session/reset");
}
console.log(JSON.stringify({ limits, samples }, null, 2));
