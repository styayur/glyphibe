// SPDX-License-Identifier: MPL-2.0
import { afterEach, expect, it, vi } from "vitest";
import { KernelClient } from "../src/panel/kernel-client";

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage?: (event: { data: object }) => void;
  calls: { id: number; method: string }[] = [];
  terminate = vi.fn();
  constructor() { FakeWorker.instances.push(this); }
  postMessage(message: { id: number; method: string }) { this.calls.push(message); }
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); FakeWorker.instances = []; });

it("terminates a busy graph query at its wall-time budget and drops the abandoned queue", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("chrome", { runtime: { getURL: () => "worker.js" } });
  vi.stubGlobal("Worker", FakeWorker);
  const graph = new KernelClient();
  const first = graph.call("graph/nodes_page", { maxElapsedMs: 10 }).catch((error: Error) => error.message);
  const stale = graph.call("graph/summary").catch((error: Error) => error.message);
  await vi.advanceTimersByTimeAsync(12);
  expect(await first).toContain("time budget");
  expect(await stale).toContain("cancelled");
  expect(FakeWorker.instances[0].terminate).toHaveBeenCalledTimes(1);
  expect(FakeWorker.instances[0].calls.map((c) => c.method)).toEqual(["graph/nodes_page"]);
  const next = graph.call("version");
  await Promise.resolve();
  const replacement = FakeWorker.instances[1];
  replacement.onmessage!({ data: { id: replacement.calls[0].id, ok: true, data: 3, ms: 1 } });
  expect(await next).toEqual(3);
  graph.cancel();
});
