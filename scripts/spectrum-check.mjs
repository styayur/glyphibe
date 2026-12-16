// SPDX-License-Identifier: MPL-2.0
// No fixture installation. Read just the pinned blobs from sibling public clones.
import { execFileSync, spawn } from "node:child_process";
import { deepStrictEqual, ok } from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { loadKernel } from "./wasm-client.mjs";

const bin = resolve(process.env.GLYPHIBE_BIN ?? "target/debug/glyphibe");
const call = await loadKernel(process.env.GLYPHIBE_WASM ?? "target/wasm32-unknown-unknown/release/glyphibe_browser.wasm");
const projects = process.argv[2] ?? "..";
const scratch = await mkdtemp(join(tmpdir(), "spectrum-"));

async function mcp(args, requests) {
  const server = spawn(bin, [...args, "mcp", "serve"], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  const lines = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
  let id = 0;
  const write = (message) => server.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  const send = async (method, params) => {
    write({ id: ++id, method, params });
    for (;;) {
      const { done, value } = await lines.next();
      if (done) throw Error("MCP exited");
      const reply = JSON.parse(value);
      if (reply.id !== id) continue;
      if (reply.error || reply.result.isError) throw Error("MCP rejected " + method);
      return reply.result;
    }
  };
  const timeout = setTimeout(() => server.kill(), 30000);
  try {
    await send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "spectrum", version: "1" } });
    write({ method: "notifications/initialized" });
    const reports = [];
    for (const args of requests) {
      const reply = await send("tools/call", { name: "spectrum", arguments: args });
      deepStrictEqual(JSON.parse(reply.content[0].text), reply.structuredContent);
      reports.push(reply.structuredContent);
    }
    return reports;
  } finally { clearTimeout(timeout); server.stdin.end(); }
}

async function evaluate(name, files, requests, check) {
  const dir = join(scratch, name);
  for (const { path, source } of files) {
    const file = join(dir, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, source);
  }
  const args = ["--repo", dir, "--index", dir + ".sqlite"];
  const run = (params, input) => JSON.parse(execFileSync(bin, [...args, ...params], { encoding: "utf8", input, windowsHide: true }));
  run(["analyze"]);
  const server = await mcp(args, requests);
  const start = performance.now();
  call("session/new", { repository: name, revision: "unversioned" });
  call("session/add", { files });
  call("session/finish");
  const graphMs = performance.now() - start;
  const timings = [];
  for (let i = 0; i < 30; i++) {
    const before = performance.now();
    const data = call("graph/spectrum", requests[0]);
    timings.push(performance.now() - before);
    deepStrictEqual(data, server[0]);
  }
  timings.sort((a, b) => a - b);
  for (const [i, request] of requests.entries()) {
    const cli = run(["spectrum", ...(request.path ? [request.path] : ["--diff"]),
      ...(request.hops ? ["--hops", String(request.hops)] : []),
      ...(request.line ? ["--line", String(request.line)] : [])], request.diff);
    const wasm = call("graph/spectrum", request);
    deepStrictEqual(wasm, call("graph/spectrum", request));
    deepStrictEqual(wasm, cli);
    deepStrictEqual(wasm, server[i]);
    deepStrictEqual(wasm.coverage.admitted, files.length);
  }
  check(server);
  console.log(JSON.stringify({ name, requests: requests.length, files: files.length,
    graphMs, queryMs: timings,
    operations: server.flatMap((r) => r.summaries.map((s) => s.operation?.en ?? null)),
    firstRoute: server[0].routes[0]?.chain.map((n) => n.name) ?? [], parity: true }));
  call("session/reset");
}
function blobs(name, sha, base, paths) {
  return paths.map((path) => ({ path, source: execFileSync("git", ["-C", join(projects, name), "show", sha + ":" + base + path], { encoding: "utf8" }) }));
}
const sites = (r, fn, path) => r.upstream.filter((e) => e.relation === "calls" && e.to.name === fn && e.from.span.path === path)
  .flatMap((e) => e.sites.map((s) => s.span.start_line)).sort((a, b) => a - b);
try {
  await evaluate("generic", [
    { path: "entry.js", source: "import { api as run } from './bridge'; export function entry(){return run()}" },
    { path: "bridge.ts", source: "export { leaf as api } from './leaf';" },
    { path: "leaf.ts", source: "export function leaf(){return 3}" },
    { path: "decoy.tsx", source: "export function leaf(){return 1}" },
  ], [{ path: "leaf.ts", line: 1 }, { diff: "--- a/leaf.ts\n+++ b/leaf.ts\n@@ -1 +1 @@\n-old\n+export function leaf(){return 3}\n" }], ([read, change]) => {
    deepStrictEqual(sites(read, "leaf", "entry.js"), [1]);
    deepStrictEqual(change.suggestions[0].caller.name, "entry");
    deepStrictEqual(change.suggestions[0].kind, "proposed");
  });
  for (const [label, entry, bridge, target, duplicate] of [
    ["python", ["main.py", "from pkg import api as run\ndef start(): return run()\n"],
      ["pkg/__init__.py", "from .impl import leaf as api\n"],
      ["pkg/impl.py", "def leaf(): return 1\n"], ["pkg.py", "def api(): return 0\n"]],
    ["rust", ["lib.rs", "mod bridge; mod inner; use crate::bridge::api as run;\nfn start(){run()}"],
      ["bridge.rs", "pub use crate::inner::leaf as api;"],
      ["inner.rs", "pub fn leaf(){}"], ["bridge/mod.rs", "pub fn api(){}"]],
    ...["js", "ts", "tsx"].map(ext => [ext,
      ["main." + ext, "import { api as run } from './bridge';\nfunction start(){ return run() }"],
      ["bridge.ts", "export { leaf as api } from './impl';"],
      ["impl.ts", "export function leaf(){}"], ["bridge.js", "export function api(){}"]]),
  ]) {
    for (const ambiguous of [false, true]) {
      const inputs = [entry, bridge, target];
      if (ambiguous) inputs.push(duplicate);
      await evaluate(label + (ambiguous ? "-ambiguous" : "-alias"),
        inputs.map(([path, source]) => ({ path, source })), [{ path: target[0], line: 1 }], ([r]) => {
          deepStrictEqual(sites(r, "leaf", entry[0]), ambiguous ? [] : [2]);
          if (ambiguous) ok(r.coverage.reasons.unresolved_import > 0);
          else deepStrictEqual(r.routes[0].chain.map(n => n.name), ["start", "leaf"]);
        });
    }
  }
  await evaluate("bounded", [
    { path: "entry.py", source: "from mid import step as run\ndef start(): return run()\n" },
    { path: "mid.py", source: "from config import read\ndef step(): return read().setting\n" },
    { path: "config.py", source: "def read(): return None\n" },
    { path: "dynamic.py", source: "def unknown(obj): return obj.read()\n" },
  ], [{ path: "config.py", line: 1, hops: 1 }, { path: "config.py", line: 1, hops: 2 },
    { path: "mid.py" }], ([one, two, module]) => {
    ok(one.coverage.limits.includes("hop_limit"));
    deepStrictEqual(one.routes[0].chain.map(n => n.name), ["step", "read"]);
    deepStrictEqual(two.routes[0].chain.map(n => n.name), ["start", "step", "read"]);
    deepStrictEqual(sites(two, "read", "dynamic.py"), []);
    ok(two.coverage.reasons.unresolved_call > 0);
    ok(module.summaries[0].operation.en.includes("setting"));
  });
  if (!process.argv.includes("--generic")) {
    const skimmer = "93b95ed48bebedaa9684007ce58ba66b24b283a5";
    const ts = "src/flight/controlSettings.ts";
    // A real single-file creation patch. Both blobs match the later pinned snapshot.
    const created = "a05b8f24cf75f668ab3f5bcc5d53cff20bbedd67";
    const mathFiles = [ts, "src/core/math.ts"];
    const pair = blobs("Skimmer-Scraper", skimmer, "", mathFiles);
    deepStrictEqual(pair, blobs("Skimmer-Scraper", created, "", mathFiles));
    const creation = execFileSync("git", ["-C", join(projects, "Skimmer-Scraper"),
      "diff-tree", "--root", "--no-ext-diff", "--no-textconv", "--no-commit-id", "-p",
      created, "--", "src/core/math.ts"], { encoding: "utf8" });
    await evaluate("Skimmer-Scraper", pair,
      [{ path: "src/core/math.ts", line: 13 }, { path: ts }, { diff: creation }], ([r, module, change]) => {
        deepStrictEqual(sites(r, "clamp", ts), [39, 59]);
        deepStrictEqual(module.summaries[0].operation.definition.start_line, 13);
        deepStrictEqual(module.summaries[0].operation.site.start_line, 59);
        deepStrictEqual(module.summaries[0].anotherOperation.site.start_line, 39);
        ok(module.summaries[0].operation.zh.includes("相乘"));
        ok(r.routes.some(({ chain }) => chain.map((n) => n.name).join("/") === "loadControls/normalizeControls/numeric/clamp"));
        deepStrictEqual(change.changes[0].added, 42);
        deepStrictEqual(change.changes[0].old, null);
        deepStrictEqual(sites(change, "clamp", ts), [39, 59]);
        ok(change.affectedFiles.includes(ts));
        ok(change.suggestions.some(s => s.callee.name === "clamp" && s.caller.name === "shapeAxis"));
      });
    const tests = "tests/unit/controls-shield.test.ts";
    await evaluate("existing-checks", blobs("Skimmer-Scraper", skimmer, "", [...mathFiles, tests]),
      [{ path: ts, line: 59 }, { diff: creation }], ([axis, change]) => {
        deepStrictEqual(sites(axis, "shapeAxis", tests), [29, 30, 31]);
        ok(change.affectedFiles.includes(tests));
        ok(sites(change, "normalizeControls", tests).includes(32));
      });
    const py = "app/database.py";
    await evaluate("calligra", blobs("calligra", "d32f93fc96e710c6f4b7dcf4924dc49239dd26d6", "apps/api/", ["app/config.py", py, "app/cli.py"]),
      [{ path: "app/config.py", line: 57 }, { path: py }], ([r, db]) => {
        deepStrictEqual(sites(r, "get_settings", py), [59]);
        deepStrictEqual(sites(r, "get_settings", "app/cli.py"), [31, 133, 154]);
        ok(db.summaries[0].operation.en.includes("database_url"));
      });
    const rust = "9c04c556fea242d70f41719d7bcf816c181525c9";
    await evaluate("engines", blobs("codeforge-engine", rust, "crates/codeforge-engines/src/", ["lib.rs", "builtin.rs", "language.rs"]),
      [{ path: "language.rs", line: 51 }, { path: "builtin.rs", line: 43 }], ([r]) => {
        deepStrictEqual(sites(r, "parse", "builtin.rs"), [43]);
      });
    const protocol = "crates/codeforge-protocol/src/lib.rs";
    const main = "crates/codeforge-cli/src/main.rs";
    await evaluate("without-manifests", blobs("codeforge-engine", rust, "", [protocol, main]),
      [{ path: protocol, line: 1695 }], ([r]) => {
        deepStrictEqual(sites(r, "diagnostics_to_sarif", main), []);
        ok(r.coverage.reasons.unresolved_import > 0);
      });
  }
} finally { await rm(scratch, { recursive: true, force: true }); }
