// SPDX-License-Identifier: MPL-2.0
// Exercise broader public source directories. Read git objects, never check out or execute them.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { deepStrictEqual, equal } from "node:assert/strict";
import { loadKernel } from "./wasm-client.mjs";

const cases = [
  ["codeforge-engine", "9c04c556fea242d70f41719d7bcf816c181525c9", "crates/codeforge-engines/src/", "",
    "language.rs", 51, "parse", "builtin.rs", [43]],
  ["calligra", "d32f93fc96e710c6f4b7dcf4924dc49239dd26d6", "apps/api/", "app/",
    "app/config.py", 57, "get_settings", "app/database.py", [59]],
  ["Skimmer-Scraper", "93b95ed48bebedaa9684007ce58ba66b24b283a5", "", "src/",
    "src/core/math.ts", 13, "clamp", "src/flight/controlSettings.ts", [39, 59]],
];
const limits = { maxFiles: 300, maxFileBytes: 2097152, maxTotalBytes: 25165824, maxGraphNodes: 250000, learning: true };
const results = [];
for (const [repo, revision, base, folder, path, line, target, origin, expected] of cases) {
  const git = (...args) => execFileSync("git", ["-C", join(process.argv[2] ?? "..", repo), ...args],
    { encoding: "utf8", windowsHide: true, maxBuffer: limits.maxFileBytes });
  const blobs = git("ls-tree", "-rz", revision, "--", base + folder).split("\0")
    .map(row => /^100(?:644|755) blob ([0-9a-f]{40})\t(.+\.(?:js|tsx?|py|rs))$/.exec(row)).filter(Boolean);
  const files = blobs.map(([, id, name]) => ({ path: name.slice(base.length), source: git("cat-file", "blob", id) }));
  const bytes = files.reduce((total, file) => total + Buffer.byteLength(file.source), 0);
  const call = await loadKernel(process.env.GLYPHIBE_WASM ?? "target/wasm32-unknown-unknown/release/glyphibe_browser.wasm");
  const start = performance.now();
  call("session/new", { repository: repo, revision });
  for (let i = 0; i < files.length; i += 32) call("session/add", { files: files.slice(i, i + 32) });
  call("session/finish", limits);
  const graphMs = performance.now() - start;
  const queryMs = [];
  let report;
  for (let i = 0; i < 30; i++) {
    const before = performance.now();
    const r = call("graph/spectrum", { path, line });
    queryMs.push(performance.now() - before);
    report ??= r;
    deepStrictEqual(r, report);
  }
  const file = call("graph/spectrum", { path: origin });
  const selected = call("graph/spectrum", { path: origin, line: expected.at(-1) });
  const sites = report.upstream.filter(e => e.relation === "calls" && e.from.span.path === origin && e.to.name === target)
    .flatMap(e => e.sites.map(s => s.span.start_line)).sort((a, b) => a - b);
  const observation = { repo, revision, directory: base + folder, files: files.length, bytes, graphMs, queryMs,
    path, line, target, origin, expected, sites, coverage: report.coverage,
    operation: file.summaries[0]?.operation?.en, anotherOperation: file.summaries[0]?.anotherOperation?.en,
    selectedOperation: selected.summaries[0]?.operation?.en,
    selectedSite: selected.summaries[0]?.operation?.site.start_line,
    route: report.routes[0]?.chain.map(p => p.name) };
  results.push(observation);
  console.error(JSON.stringify({ repo, files: files.length, graphMs, expected, sites, limits: report.coverage.limits }));
  call("session/reset");
}
console.log(JSON.stringify(results, null, 2));
for (const result of results) {
  equal(result.coverage.admitted, result.files);
  deepStrictEqual(result.sites, result.expected);
  equal(result.selectedSite, result.expected.at(-1));
  if (result.target === "get_settings") {
    equal(result.operation?.includes("database_url"), true);
    equal(result.selectedOperation?.includes("database_url"), true);
  }
  if (result.target === "clamp") {
    equal(result.selectedOperation, "shapeAxis multiplies the result of clamp by the result of Math.sign.");
    equal(result.anotherOperation, "numeric stores the result of clamp.");
  }
}
