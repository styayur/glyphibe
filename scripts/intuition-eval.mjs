// SPDX-License-Identifier: MPL-2.0
// Pass a local copy of the pinned Python standard-library file. Treat it as data.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { equal, ok } from "node:assert/strict";
import { loadKernel } from "./wasm-client.mjs";

const revision = "0fb18b02c8ad56299d6a2910be0bab8ad601ef24";
const source = await readFile(process.argv[2], "utf8");
const digest = createHash("sha256").update(source).digest("hex");
equal(digest, "f1cf7b85fc36b5da249813fc5ab97d9464f8cc1bc817f7146206fa2713e35999");
const length = Buffer.alloc(8);
length.writeBigUInt64LE(BigInt(Buffer.byteLength(source)));
const snapshotHash = createHash("sha256").update(length).update(source).digest("hex");
ok(process.argv.length >= 4, "Supply at least one WASM kernel");
const path = "Lib/bisect.py";
const expected = [
  [41, "loop", ["lo", "hi"], []],
  [42, "step", ["lo", "hi"], ["mid"]],
  [43, "branch", ["x", "a", "mid"], []],
  [44, "step", ["mid"], ["hi"]],
  [46, "step", ["mid"], ["lo"]],
];
for (const wasm of process.argv.slice(3)) {
  const call = await loadKernel(wasm);
  call("learning/session/open", { repository: "python/cpython", revision, file: { path, source } });
  for (const [line, kind, reads, writes] of expected) {
    const anchor = call("learning/inspect", { path, scale: "line", line });
    equal(anchor.snapshot.content_hash, snapshotHash);
    for (const language of ["en", "zh"]) {
      const explanation = call("learning/explain", { anchor, depth: 1, language });
      const parts = explanation.presentation.parts;
      ok(parts.some(p => p.kind === kind));
      for (const [role, names] of [["read", reads], ["write", writes]]) {
        const sites = parts.filter(p => p.kind === role);
        equal(sites.length, names.length);
        for (const name of names) ok(sites.some(p => p.text === name && p.span.path === path &&
          p.span.start_line === line && Buffer.from(source).subarray(p.span.start_byte, p.span.end_byte).toString() === name));
      }
      ok(explanation.evidence.sources.some(span => span.path === path && span.start_line === line));
    }
  }
  console.log(JSON.stringify({ version: call("version").version, revision, digest, lines: expected.map(e => e[0]),
    languages: ["en", "zh"], tested: ["read and write roles", "operation category", "line and byte citations"] }));
}
