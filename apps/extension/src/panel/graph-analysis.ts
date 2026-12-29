// SPDX-License-Identifier: MPL-2.0
import type { GitHubContext, SourceBundle } from "../shared/protocol";
import type { GraphSummary } from "../shared/graph";
import { repositoryCacheIdentity } from "../shared/cache";
import { request } from "./api";
import type { KernelClient } from "./kernel-client";

export type Scope = "file" | "repo";
export interface GraphFrame {
  summary: GraphSummary;
  bundle: SourceBundle;
  done: boolean;
  indexComplete: boolean;
  learning: boolean;
}

async function* fetchBatches(context: GitHubContext, includeExternal: boolean, signal: AbortSignal) {
  const port = chrome.runtime.connect({ name: "repository" });
  let respond: ((batch: SourceBundle & { done: boolean }) => void) | undefined;
  let fail: ((error: Error) => void) | undefined;
  let closed = false;
  const disconnected = () => { closed = true; fail?.(new Error("Repository stream closed")); };
  const abort = () => { disconnected(); port.disconnect(); };
  signal.addEventListener("abort", abort, { once: true });
  port.onDisconnect.addListener(disconnected);
  port.onMessage.addListener((message: { batch?: SourceBundle & { done: boolean }; error?: string }) => {
    if (message.batch) respond?.(message.batch);
    else fail?.(new Error(message.error ?? "Source retrieval failed"));
  });
  try {
    for (let first = true; ; first = false) {
      signal.throwIfAborted();
      if (closed) throw new Error("Repository stream closed");
      const batch = await new Promise<SourceBundle & { done: boolean }>((resolve, reject) => {
        respond = resolve;
        fail = reject;
        port.postMessage(first ? { context, includeExternal } : { next: true });
      });
      yield batch;
      if (batch.done) return;
    }
  } finally {
    signal.removeEventListener("abort", abort);
    port.disconnect();
  }
}

export const graphBudget = { maxFiles: 300, maxFileBytes: 2097152, maxTotalBytes: 25165824, maxGraphNodes: 250000 };

export async function buildGraph(
  kernel: KernelClient, context: GitHubContext, scope: Scope, source: SourceBundle | null,
  includeExternal: boolean, signal: AbortSignal, frame: (value: GraphFrame) => void,
) {
  async function start(bundle: SourceBundle) {
    signal.throwIfAborted();
    await kernel.call("session/new", { repository: bundle.repository, revision: bundle.revision });
  }
  async function publish(bundle: SourceBundle, final: boolean, done: boolean) {
    signal.throwIfAborted();
    await kernel.call(final ? "session/finish" : "session/checkpoint", { ...graphBudget, learning: final });
    signal.throwIfAborted();
    const summary = await kernel.call<GraphSummary>("graph", { path: context.path ?? "", maxNodes: 400, maxEdges: 800, maxBytes: 1048576 });
    signal.throwIfAborted();
    const diagnostics = [...bundle.coverage.diagnostics, ...summary.diagnostics];
    if (summary.coverage?.indexComplete === false) {
      for (const [code, count] of Object.entries(summary.coverage.indexLimitReasons ?? {})) {
        diagnostics.push({ code, message: `${count} indexed diagnostic(s) of this kind` });
      }
    }
    frame({ summary, done, learning: final, indexComplete: done && bundle.coverage.complete && summary.coverage?.indexComplete !== false, bundle: { ...bundle, coverage: { ...bundle.coverage, diagnostics,
      complete: done && bundle.coverage.complete && summary.coverage?.indexComplete !== false && !diagnostics.some((d) => ["input_truncated", "coverage_limit"].includes(d.code)) } } });
  }
  if (source) {
    await start(source);
    await kernel.call("session/add", { files: source.files });
    await publish(source, true, scope === "file");
  }
  if (scope === "file") {
    if (!source) throw new Error("Source has not loaded");
    return;
  }

  const identity = repositoryCacheIdentity(context.owner ?? "", context.repo ?? "", context.commit ?? "",
    JSON.stringify(["focus-1", context.path, includeExternal, graphBudget]));
  const cached = identity ? await request<{ value: { bundle: SourceBundle } | null }>({ type: "cache/get", identity, visibility: context.privateView === false ? "public" : "private" }) : null;
  signal.throwIfAborted();
  const saved = cached?.value?.bundle;
  if (saved) {
    await start(saved);
    for (let i = 0; i < saved.files.length; i += 32) {
      signal.throwIfAborted();
      await kernel.call("session/add", { files: saved.files.slice(i, i + 32) });
    }
    await publish(saved, true, true);
    return;
  }
  const files: SourceBundle["files"] = [];
  let initialized = false;
  let nextCheckpoint = 3;
  for await (const batch of fetchBatches(context, includeExternal, signal)) {
    signal.throwIfAborted();
    if (!initialized) { await start(batch); initialized = true; }
    if (batch.files.length) {
      await kernel.call("session/add", { files: batch.files });
      files.push(...batch.files);
    }
    if (files.length >= nextCheckpoint || batch.done) {
      const bundle = { ...batch, files: files.slice() };
      await publish(bundle, batch.done, batch.done);
      nextCheckpoint = Math.max(32, files.length * 4);
      if (batch.done && identity && bundle.coverage.sourceBytes < 16 * 1024 * 1024 && bundle.coverage.complete) {
        signal.throwIfAborted();
        void request({ type: "cache/put", identity, value: { bundle }, visibility: bundle.private ? "private" : "public" }).catch(() => {});
      }
    }
  }
}
