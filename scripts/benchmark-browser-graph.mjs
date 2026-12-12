#!/usr/bin/env node
// SPDX-License-Identifier: MPL-2.0
// Run with Node 24+. The detached checkouts are read only through git object IDs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} from "node:worker_threads";
import {
  manifestPaths,
  prioritizeSources,
} from "../apps/extension/src/shared/repository.ts";

const corpora = {
  glyphibe: {
    commit: "2cee92468ccbf50fa735a911dcc7fd8aac54d6e3",
    focus: "tests/fixtures/python/main.py",
  },
  django: {
    commit: "9e7cc2b628fe8fd3895986af9b7fc9525034c1b0",
    focus: "django/__init__.py",
  },
};
const repositoryBudget = {
  maxFiles: 300,
  maxFileBytes: 2097152,
  maxTotalBytes: 25165824,
  maxGraphNodes: 250000,
};
const previewBudget = { maxNodes: 400, maxEdges: 800, maxBytes: 1048576 };

function load(cwd, corpus, limit, strata) {
  const git = (args, input) =>
    execFileSync("git", ["-C", cwd, ...args], {
      input,
      maxBuffer: 96 * 1024 * 1024,
    });
  const entries = git(["ls-tree", "-rlz", corpus.commit])
    .toString("utf8")
    .split("\0")
    .flatMap((line) => {
      const match =
        /^(100644|100755) blob ([a-f0-9]+)\s+(\d+)\t([\s\S]+)$/.exec(line);
      return match
        ? [{ hash: match[2], size: Number(match[3]), path: match[4] }]
        : [];
    });
  function bodies(records) {
    const batch = git(
      ["cat-file", "--batch"],
      records.map((r) => r.hash + "\n").join(""),
    );
    let offset = 0;
    const decoder = new TextDecoder("utf-8", { fatal: true });
    return records.map((r) => {
      const end = batch.indexOf(10, offset);
      assert.equal(
        batch.subarray(offset, end).toString("ascii"),
        r.hash + " blob " + r.size,
      );
      const content = batch.subarray(end + 1, end + 1 + r.size);
      offset = end + 2 + r.size;
      return { path: r.path, source: decoder.decode(content) };
    });
  }
  const focus = entries.find((e) => e.path === corpus.focus);
  const manifests = entries.filter((e) =>
    /^(package\.json|Cargo\.toml|pyproject\.toml|tsconfig\.json)$/.test(e.path),
  );
  const targets = new Set(
    bodies(manifests).flatMap((m) => manifestPaths(m.path, m.source)),
  );
  const candidates = entries.filter(
    (e) =>
      /\.(py|rs|[cm]?[jt]s|jsx|tsx)$/.test(e.path) &&
      e.size <= repositoryBudget.maxFileBytes,
  );
  const ordered = strata
    ? [
        focus,
        ...candidates
          .filter((e) => e.path !== focus.path && e.path.startsWith("django/"))
          .map((e) => ({
            ...e,
            order: createHash("sha256").update(e.path).digest("hex"),
          }))
          .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0)),
      ]
    : prioritizeSources(
        candidates,
        focus.path,
        bodies([focus])[0].source,
        targets,
        false,
      );
  assert.ok(ordered.length >= limit);
  return bodies(ordered.slice(0, limit));
}

async function work() {
  const { wasm, files, repo, baseline, soak, profile } = workerData;
  const { instance } = await WebAssembly.instantiate(readFileSync(wasm), {});
  const { memory, gb_alloc, gb_free, gb_call, gb_release } = instance.exports;
  const encoder = new TextEncoder(),
    decoder = new TextDecoder();
  function call(method, data) {
    const write = (obj) => {
      const bytes = encoder.encode(obj);
      const ptr = gb_alloc(bytes.length);
      new Uint8Array(memory.buffer, ptr, bytes.length).set(bytes);
      return [ptr, bytes.length];
    };
    const name = write(method),
      payload = write(JSON.stringify(data));
    const res = gb_call(...name, ...payload);
    const len = new DataView(memory.buffer).getUint32(res, true);
    const result = JSON.parse(
      decoder.decode(new Uint8Array(memory.buffer, res + 4, len)),
    );
    gb_release(res);
    gb_free(...name);
    gb_free(...payload);
    assert.equal(result.ok, true, method + " " + (result.error ?? ""));
    return result.data;
  }
  if (soak) {
    for (let cycle = 1; cycle <= 120; ++cycle) {
      const tick = performance.now();
      call("session/new", { repository: repo, revision: corpora[repo].commit });
      call("session/add", { files: files.slice(0, 3) });
      call("session/finish", { ...repositoryBudget, learning: false });
      const graph = call("graph", previewBudget);
      assert.ok(Object.keys(graph.nodes).length > 0);
      call("session/reset", {});
      parentPort.postMessage({
        stage: "cycle",
        cycle,
        wasmBytes: memory.buffer.byteLength,
        rss: process.memoryUsage.rss(),
      });
      await new Promise((resolve) =>
        setTimeout(resolve, Math.max(0, 1000 - (performance.now() - tick))),
      );
    }
    return;
  }
  call("session/new", { repository: repo, revision: corpora[repo].commit });
  const boundaries = baseline
    ? [files.length]
    : [...new Set([3, 32, 128, files.length].filter((n) => n <= files.length))];
  let consumed = 0;
  for (const end of boundaries) {
    for (let i = consumed; i < end; i += 24)
      call("session/add", { files: files.slice(i, Math.min(i + 24, end)) });
    consumed = end;
    const final = end === files.length;
    const buildStart = performance.now();
    const stats = call(final ? "session/finish" : "session/checkpoint", {
      ...repositoryBudget,
      learning: final,
    });
    const built = performance.now();
    parentPort.postMessage({
      stage: "built",
      files: end,
      nodes: stats.nodes,
      edges: stats.edges,
      wasmBytes: memory.buffer.byteLength,
    });
    const preview = call(
      "graph",
      baseline ? {} : { path: corpora[repo].focus, ...previewBudget },
    );
    const presented = performance.now();
    const ids = new Set(Object.keys(preview.nodes));
    for (const e of preview.edges)
      assert.ok(ids.has(e.source) && ids.has(e.target));
    assert.ok(
      Object.values(preview.nodes).some(
        (n) => n.source?.path === corpora[repo].focus,
      ),
    );
    if (!baseline) {
      assert.ok(
        ids.size <= previewBudget.maxNodes &&
          preview.edges.length <= previewBudget.maxEdges,
      );
      assert.ok(
        Buffer.byteLength(JSON.stringify(preview)) + 20 <=
          previewBudget.maxBytes,
      );
      assert.ok(
        final || preview.diagnostics.some((d) => d.code === "coverage_limit"),
      );
      const page = call("graph/nodes_page", { limit: 7 });
      const second = call("graph/nodes_page", {
        limit: 7,
        cursor: page.nextCursor,
      });
      assert.equal(page.total, stats.nodes);
      assert.ok(
        page.items.every((a) => !second.items.some((b) => a.id === b.id)),
      );
      const edges = call("graph/edges_page", { limit: 7 });
      assert.equal(edges.total, stats.edges);
    }
    parentPort.postMessage({
      stage: "frame",
      files: end,
      indexed: stats.stats.parsed_files,
      inputBytes: stats.stats.source_bytes,
      buildMs: Math.round(built - buildStart),
      queryMs: Math.round(presented - built),
      nodes: stats.nodes,
      edges: stats.edges,
      previewNodes: ids.size,
      previewEdges: preview.edges.length,
      wasmBytes: memory.buffer.byteLength,
      complete: baseline ? null : call("graph/summary", {}).complete,
      indexLimitReasons: preview.coverage?.indexLimitReasons,
    });
  }
  if (profile) {
    const queries = [
      ["graph", { ...previewBudget, path: corpora[repo].focus }],
      ["graph/summary", {}],
      ["graph/nodes_page", { limit: 80, maxBytes: 262144 }],
      ["graph/edges_page", { limit: 80, maxBytes: 262144 }],
    ];
    const timings = {};
    for (const [method, request] of queries) {
      const series = [];
      for (let i = 0; i < 35; i++) {
        const start = performance.now();
        call(method, request);
        if (i >= 5) series.push(performance.now() - start);
      }
      series.sort((a, b) => a - b);
      timings[method] = {
        count: series.length,
        p50: series[14],
        p95: series[28],
        max: series[29],
      };
    }
    parentPort.postMessage({
      stage: "profile",
      timings,
      wasmBytes: memory.buffer.byteLength,
    });
  }
  call("session/reset", {});
  parentPort.postMessage({
    stage: "reset",
    wasmBytes: memory.buffer.byteLength,
  });
}

if (isMainThread) {
  const [wasm, cwd, repo, sampleCount, mode, cohort] = process.argv.slice(2);
  assert.ok(
    wasm && cwd && Object.hasOwn(corpora, repo),
    "WASM, checkout, glyphibe|django, 30|100|300, optional baseline|cancel",
  );
  const size = Number(sampleCount);
  assert.ok([30, 100, 300].includes(size));
  const files = load(cwd, corpora[repo], size, cohort === "hash");
  const started = performance.now();
  const heapBefore = process.memoryUsage.rss();
  const worker = new Worker(new URL(import.meta.url), {
    workerData: {
      wasm,
      files,
      repo,
      baseline: mode === "baseline",
      soak: mode === "soak",
      profile: mode === "profile",
    },
  });
  const frames = [],
    cycles = [];
  let peakRss = heapBefore,
    lastBuild = null,
    queryProfile = null,
    memoryPeak = 0,
    stopped = null,
    reason = null;
  const sampler = setInterval(() => {
    peakRss = Math.max(peakRss, process.memoryUsage.rss());
  }, 25);
  function stop(why) {
    if (reason) return;
    reason = why;
    stopped = performance.now();
    void worker.terminate();
  }
  const deadline = setTimeout(
    () => stop("deadline"),
    mode === "soak" ? 360_000 : 60_000,
  );
  worker.on("message", (m) => {
    memoryPeak = Math.max(memoryPeak, m.wasmBytes);
    if (m.stage === "frame") {
      frames.push({ ...m, elapsedMs: Math.round(performance.now() - started) });
      if (mode === "cancel") stop("cancel");
    } else if (m.stage === "built") lastBuild = m;
    else if (m.stage === "profile") queryProfile = m.timings;
    else if (m.stage === "cycle" && (m.cycle === 1 || m.cycle % 10 === 0))
      cycles.push(m);
  });
  const result = await new Promise((resolve, reject) => {
    worker.once("exit", resolve);
    worker.once("error", reject);
  });
  const ended = performance.now();
  clearInterval(sampler);
  clearTimeout(deadline);
  assert.ok(reason || result === 0, "unexpected worker failure " + result);
  console.log(
    JSON.stringify({
      repo,
      commit: corpora[repo].commit,
      size,
      mode: mode ?? "focus",
      cohort: cohort ?? "priority",
      cohortDigest: createHash("sha256")
        .update(JSON.stringify(files))
        .digest("hex"),
      vendorInputs: files.filter((f) => /(?:^|\/)vendor\//.test(f.path)).length,
      sourceBytes: files.reduce((a, f) => a + Buffer.byteLength(f.source), 0),
      frames,
      cycles,
      lastBuild,
      queryProfile,
      elapsedMs: Math.round(ended - started),
      stopped: reason,
      terminateMs: stopped === null ? null : Math.round(ended - stopped),
      sampledPeakRssBytes: peakRss,
      processPeakRssKiB: process.resourceUsage().maxRSS,
      rssBeforeWorker: heapBefore,
      rssAfterWorker: process.memoryUsage.rss(),
      observedWasmBytes: memoryPeak,
    }),
  );
} else {
  await work();
}
