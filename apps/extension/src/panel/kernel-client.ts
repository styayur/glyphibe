// SPDX-License-Identifier: MPL-2.0
// Panel-side handle for the WASM kernel worker. Requests are serialized; a
// cancellation or fatal worker error discards the worker and its state.

export interface KernelTiming {
  method: string;
  ms: number;
}

export class KernelClient {
  private worker: Worker | null = null;
  private sequence = 0;
  private epoch = 0;
  private queued = 0;
  get busy(): boolean { return this.queued > 0; }
  private pending = new Map<
    number,
    { method: string; resolve: (value: unknown) => void; reject: (error: Error) => void }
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
      this.pending.delete(event.data.id);
      if (event.data.ok) {
        this.timings.push({ method: entry.method, ms: event.data.ms });
        if (this.timings.length > 128) this.timings.shift();
        entry.resolve(event.data.data);
      } else {
        entry.reject(new Error(event.data.error ?? "kernel failure"));
      }
    };
    this.worker.onerror = (event) => {
      const message = event.message || "kernel worker crashed";
      for (const entry of this.pending.values()) entry.reject(new Error(message));
      this.pending.clear();
      this.dispose();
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
        const id = ++this.sequence;
        this.pending.set(id, { method, resolve: resolve as (value: unknown) => void, reject });
        this.worker!.postMessage({ id, method, payload });
      });
    const next = this.queue.then(run, run).finally(() => { if (this.epoch === epoch) this.queued--; });
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Terminates the worker, dropping the session, graph and analysis budgets. */
  cancel(): void {
    for (const entry of this.pending.values()) entry.reject(new Error("cancelled"));
    this.pending.clear();
    this.dispose();
  }

  dispose(): void {
    this.epoch++;
    this.queued = 0;
    this.queue = Promise.resolve();
    this.worker?.terminate();
    this.worker = null;
  }
}
