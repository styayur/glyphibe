#!/usr/bin/env node
// SPDX-License-Identifier: MPL-2.0
// Reproducible v1.2.0/v1.3.0 comparison over one generated corpus. Both
// binaries run the same `analyze` command; samples are interleaved so thermal
// drift and background load affect both versions. Results are environment-bound.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";

const [baselineArg, candidateArg, outputArg] = process.argv.slice(2);
if (!baselineArg || !candidateArg) {
  console.error("usage: node scripts/benchmark-lexis.mjs v1.2.exe v1.3.exe [output.json]");
  process.exit(2);
}
const baseline = resolve(baselineArg);
const candidate = resolve(candidateArg);
const output = resolve(outputArg ?? "docs/benchmarks/lexis-comparison.json");
const corpus = resolve(process.env.GLYPHIBE_BENCH_CORPUS ?? join(tmpdir(), "glyphibe-bench", "corpus"));
const samples = Number(process.env.GLYPHIBE_BENCH_SAMPLES ?? 30);

mkdirSync(corpus, { recursive: true });
for (let file = 0; file < 300; file += 1) {
  const next = (file + 1) % 300;
  writeFileSync(
    join(corpus, `module_${String(file).padStart(3, "0")}.py`),
    [
      `"""Generated benchmark input ${file}. Static text; never imported."""`,
      `def helper_${file}(value: int) -> int:`,
      "    total = 0",
      "    for item in range(value):",
      "        if item % 2 == 0:",
      "            total += item",
      "        else:",
      "            total -= item",
      "    return total",
      "",
      `def caller_${file}(value: int) -> int:`,
      `    return helper_${file}(value) + helper_${next}(value)`,
      "",
    ].join("\n"),
  );
}

function run(binary) {
  const started = performance.now();
  const result = spawnSync(binary, ["analyze", corpus, "--json"], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    windowsHide: true,
  });
  const elapsed = performance.now() - started;
  if (result.status !== 0) {
    throw new Error(`${binary} exited ${result.status}: ${result.stderr?.slice(0, 500)}`);
  }
  const parsed = JSON.parse(result.stdout);
  const nodes = parsed.nodes ?? parsed.graph?.nodes;
  const count = Array.isArray(nodes)
    ? nodes.length
    : typeof nodes === "number"
      ? nodes
      : nodes && typeof nodes === "object"
        ? Object.keys(nodes).length
        : (parsed.nodeCount ?? null);
  return { elapsed, nodes: count };
}

function percentile(values, fraction) {
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1);
  return sorted[index];
}

function summarize(values) {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return {
    samples: values.length,
    p50_ms: Number(percentile(values, 0.5).toFixed(2)),
    p95_ms: Number(percentile(values, 0.95).toFixed(2)),
    min_ms: Number(Math.min(...values).toFixed(2)),
    max_ms: Number(Math.max(...values).toFixed(2)),
    mean_ms: Number(mean.toFixed(2)),
  };
}

for (let warmup = 0; warmup < 3; warmup += 1) {
  run(baseline);
  run(candidate);
}

const baselineTimes = [];
const candidateTimes = [];
let nodeCount = null;
for (let sample = 0; sample < samples; sample += 1) {
  const first = run(sample % 2 === 0 ? baseline : candidate);
  const second = run(sample % 2 === 0 ? candidate : baseline);
  const baselineRun = sample % 2 === 0 ? first : second;
  const candidateRun = sample % 2 === 0 ? second : first;
  baselineTimes.push(baselineRun.elapsed);
  candidateTimes.push(candidateRun.elapsed);
  nodeCount ??= candidateRun.nodes;
}

const report = {
  schema: 1,
  generated_at: new Date().toISOString(),
  command: "glyphibe analyze <generated-python-corpus> --json",
  corpus: { files: 300, path: corpus, node_count: nodeCount },
  environment: {
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    note: "Local Windows GNU-target executables; process startup and JSON output are included. Not hosted CI or MSVC evidence.",
  },
  baseline: { version: "1.2.0", ...summarize(baselineTimes) },
  candidate: { version: "1.3.0", ...summarize(candidateTimes) },
  overhead: {
    p50_percent: Number(
      ((percentile(candidateTimes, 0.5) / percentile(baselineTimes, 0.5) - 1) * 100).toFixed(1),
    ),
    p95_percent: Number(
      ((percentile(candidateTimes, 0.95) / percentile(baselineTimes, 0.95) - 1) * 100).toFixed(1),
    ),
  },
};
writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
