// SPDX-License-Identifier: MPL-2.0
// Panel-side handle for the WASM kernel worker. Requests are serialized; a
// cancellation or fatal worker error discards the worker and its state.

import type { SourceBundle } from "../shared/protocol";

export interface GraphCheckpoint extends Pick<SourceBundle, "repository" | "revision" | "files"> {
  limits: Record<string, number>;
  learning: boolean;
}

export interface KernelTiming {
  method: string;
  ms: number;
}

export class KernelClient {
  private worker: Worker | null = null;
  private sequence = 0;
  private epoch = 0;
  private publishedGraph = false;

  private replay?: GraphCheckpoint;

  /** An idle snapshot is already queryable. Discard active computation at the deadline.
   * Keep only a reference to the last published inputs for the next explicit query. */
  stopAtDeadline(checkpoint?: GraphCheckpoint): boolean {
    if (!this.busy && this.publishedGraph && this.worker) return true;
    this.cancel("Graph time budget reached");
    this.replay = checkpoint;
    return !!checkpoint;
  }
  private queued = 0;
  get busy(): boolean { return this.queued > 0; }
  private pending = new Map<
    number,
    { method: string; timeout?: ReturnType<typeof setTimeout>; resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  private queue: Promise<unknown> = Promise.resolve();
  readonly timings: KernelTiming[] = [];

  constructor(private readonly onFatal: (message: string) => void = () => {}) {}

  start(): void {
    if (this.worker) return;
    this.worker = new Worker(chrome.runtime.getURL("kernel.worker.js"), { type: "module" });
    this.worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; data?: unknown; error?: string; ms: number }>) => {
      const entry = this.pending.get(event.data.id);
      if (!entry) return;
      clearTimeout(entry.timeout);
      this.pending.delete(event.data.id);
      if (event.data.ok) {
        if (entry.method === "graph") this.publishedGraph = true;
        this.timings.push({ method: entry.method, ms: event.data.ms });
        if (this.timings.length > 128) this.timings.shift();
        entry.resolve(event.data.data);
      } else {
        entry.reject(new Error(event.data.error ?? "kernel failure"));
      }
    };
    this.worker.onerror = (event) => {
      const message = event.message || "kernel worker crashed";
      this.cancel(message);
      this.onFatal(message);
    };
  }

  /** Runs one call; calls are chained so a graph is never mutated concurrently. */
  call<T>(method: string, payload?: unknown): Promise<T> {
    if (this.queued >= 32) return Promise.reject(new Error("Local analysis queue is full"));
    this.start();
    const epoch = this.epoch;
    this.queued++;
    const run = () =>
      new Promise<T>((resolve, reject) => {
        if (this.epoch !== epoch) { reject(new Error("cancelled")); return; }
        if (method === "session/new" || method === "session/finish" || method === "session/checkpoint") {
          this.publishedGraph = false;
        }
        const id = ++this.sequence;
        const replay = method === "session/new" ? undefined : this.replay;
        this.replay = undefined;
        const bounded = !!replay || /^(graph(\/|$)|neighbors$|search$|impact$|session\/(finish|checkpoint)$)/.test(method);
        const requested = (payload as { maxElapsedMs?: number } | undefined)?.maxElapsedMs;
        const ms = typeof requested === "number" && Number.isFinite(requested) && requested > 0
          ? Math.min(60000, requested) : 60000;
        const timeout = bounded ? setTimeout(() => {
          if (this.epoch === epoch && this.pending.has(id)) this.cancel("Graph time budget reached");
        }, ms) : undefined;
        this.pending.set(id, { method, timeout, resolve: resolve as (value: unknown) => void, reject });
        this.worker!.postMessage({ id, method, payload, replay });
      });
    const next = this.queue.then(run, run).finally(() => { if (this.epoch === epoch) this.queued--; });
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Terminates the worker, dropping the session, graph and analysis budgets. */
  cancel(reason = "cancelled"): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timeout);
      entry.reject(new Error(reason));
    }
    this.pending.clear();
    this.dispose();
  }

  dispose(): void {
    this.publishedGraph = false;
    this.replay = undefined;
    this.epoch++;
    this.queued = 0;
    this.queue = Promise.resolve();
    this.worker?.terminate();
    this.worker = null;
  }
}
