// SPDX-License-Identifier: MPL-2.0
// Compare the same 256 source replacements without executing configuration.
import { deepStrictEqual, equal } from "node:assert/strict";
import { loadKernel } from "./wasm-client.mjs";
const calls = await Promise.all(process.argv.slice(2).map(loadKernel));
equal(calls.length, 2);
const samples = [];
for (let i = 0; i < 256; i++) {
  const path = "config-" + (i % 64) + ".toml";
  const source = "[config]\nrevision = " + i + "\n" +
    Array.from({ length: 100 }, (_, n) => "field" + n + " = " + (n + i)).join("\n");
  const file = { path, source };
  const ms = [], ranges = [];
  for (const k of (i % 2 ? [1, 0] : [0, 1])) {
    const call = calls[k];
    const start = performance.now();
    const opened = call("learning/session/open", { repository: "generated", revision: "fixed", file });
    const range = call("learning/range", { path, scope: "line_range", start_line: 2, end_line: 2 });
    ms[k] = performance.now() - start;
    equal(range.snapshot.content_hash, opened.content_hash);
    equal(range.cache_hit, false);
    equal(range.document_kind, "config_document");
    equal(range.tokens.some(t => t.text === String(i)), true);
    ranges[k] = range;
  }
  deepStrictEqual(ranges[0], ranges[1]);
  samples.push(ms);
}
console.log(JSON.stringify({ versions: calls.map(c => c("version").version), fields: 101, samples }));
