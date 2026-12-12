// SPDX-License-Identifier: MPL-2.0
import type { Page } from "@playwright/test";

export interface Probe {
  events: { method: string; start: number; end: number; wasmMs?: number; linearBytes?: number }[];
  activeWorkers: number;
  peakWorkers: number;
}
declare global { interface Window { focusProbe: Probe } }

// Captures only method names, timings and counters. Page and WASM payloads never enter the report.
export async function installProbe(panel: Page) {
  await panel.addInitScript(() => {
    const probe: Probe = { events: [], activeWorkers: 0, peakWorkers: 0 };
    window.focusProbe = probe;
    const RuntimeWorker = window.Worker;
    window.Worker = class extends RuntimeWorker {
      private calls = new Map<number, { start: number; method: string }>();
      private live = true;
      constructor(url: URL | string, opts?: WorkerOptions) {
        super(url, opts);
        probe.activeWorkers++;
        probe.peakWorkers = Math.max(probe.peakWorkers, probe.activeWorkers);
        this.addEventListener("message", ({ data }) => {
          const call = this.calls.get(data.id);
          if (!call) return;
          this.calls.delete(data.id);
          probe.events.push({ ...call, end: performance.now(), wasmMs: data.ms, linearBytes: data.linearMemoryBytes });
        });
      }
      postMessage(data: { id: number; method: string }) {
        this.calls.set(data.id, { method: data.method, start: performance.now() });
        super.postMessage(data);
      }
      terminate() {
        if (this.live) { probe.activeWorkers--; this.live = false; }
        super.terminate();
      }
    };
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    // The panel uses only Chrome's promise overload.
    chrome.runtime.sendMessage = ((msg: { type: string }) => {
      const start = performance.now();
      return send(msg).finally(() => probe.events.push({ method: msg.type, start, end: performance.now() }));
    }) as typeof chrome.runtime.sendMessage;
  });
}
