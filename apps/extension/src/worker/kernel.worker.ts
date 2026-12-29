// SPDX-License-Identifier: MPL-2.0
// Dedicated worker hosting the shared Rust Graph API compiled to WebAssembly.
// A single worker call runs to completion; cancellation is implemented by the
// panel terminating this worker, which also releases all retained source data.

import { panelRange, type RangeAnalysis } from "../shared/learning";

import type { GraphCheckpoint } from "../panel/kernel-client";

interface KernelRequest {
  replay?: GraphCheckpoint;
  id: number;
  method: string;
  payload: unknown;
}

interface KernelResponse {
  id: number;
  ok: boolean;
  data?: unknown;
  error?: string;
  ms: number;
  linearMemoryBytes: number;
}

interface GbExports {
  memory: WebAssembly.Memory;
  gb_alloc(len: number): number;
  gb_free(pointer: number, len: number): void;
  gb_release(pointer: number): void;
  gb_call(methodPointer: number, methodLen: number, payloadPointer: number, payloadLen: number): number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
let wasm: GbExports | null = null;
let ready: Promise<GbExports> | null = null;

function load(): Promise<GbExports> {
  ready ??= (async () => {
    const url = new URL("kernel.wasm", self.location.href).href;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`kernel fetch failed: ${response.status}`);
    // Let Chrome compile the packaged module while it reads the local resource.
    // Some unpacked extension hosts serve binary resources as octet-stream.
    const mime = response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
    const { instance } = mime === "application/wasm"
      ? await WebAssembly.instantiateStreaming(response, {})
      : await WebAssembly.instantiate(await response.arrayBuffer(), {});
    wasm = instance.exports as unknown as GbExports;
    return wasm;
  })();
  return ready;
}

function write(bytes: Uint8Array): number {
  const pointer = wasm!.gb_alloc(bytes.length);
  new Uint8Array(wasm!.memory.buffer, pointer, bytes.length).set(bytes);
  return pointer;
}

function call(method: string, payload: unknown): unknown {
  const methodBytes = encoder.encode(method);
  const methodPointer = write(methodBytes);
  const payloadBytes = payload === undefined ? new Uint8Array() : encoder.encode(JSON.stringify(payload));
  const payloadPointer = payloadBytes.length ? write(payloadBytes) : 0;
  const resultPointer = wasm!.gb_call(methodPointer, methodBytes.length, payloadPointer, payloadBytes.length);
  const view = new DataView(wasm!.memory.buffer);
  const length = view.getUint32(resultPointer, true);
  const text = decoder.decode(new Uint8Array(wasm!.memory.buffer, resultPointer + 4, length));
  wasm!.gb_release(resultPointer);
  wasm!.gb_free(methodPointer, methodBytes.length);
  if (payloadBytes.length) wasm!.gb_free(payloadPointer, payloadBytes.length);
  const envelope = JSON.parse(text) as { ok: boolean; data?: unknown; error?: string };
  if (!envelope.ok) throw new Error(envelope.error ?? "kernel call failed");
  return envelope.data;
}

// Workers are created on demand. Start reading the local module immediately.
// The first request awaits the same promise and reports any startup error.
void load().catch(() => {});

self.onmessage = async (event: MessageEvent<KernelRequest>) => {
  const { id, method, payload } = event.data;
  const started = performance.now();
  const respond = (response: Omit<KernelResponse, "id" | "ms" | "linearMemoryBytes">) =>
    (self as unknown as { postMessage: (value: KernelResponse) => void }).postMessage({
      id,
      ms: performance.now() - started,
      linearMemoryBytes: wasm?.memory.buffer.byteLength ?? 0,
      ...response,
    });
  try {
    await load();
    // A new, independently bounded query may need the preceding completed checkpoint.
    // Never refetch sources, append the interrupted batch or continue an abandoned job.
    const replay = event.data.replay;
    if (replay) {
      call("session/new", { repository: replay.repository, revision: replay.revision });
      for (let offset = 0; offset < replay.files.length; offset += 32) {
        call("session/add", { files: replay.files.slice(offset, offset + 32) });
      }
      call(replay.learning ? "session/finish" : "session/checkpoint",
        { ...replay.limits, learning: replay.learning });
    }
    const data = call(method, payload);
    respond({ ok: true, data: method === "learning/range" ? panelRange(data as RangeAnalysis) : data });
  } catch (error) {
    respond({ ok: false, error: error instanceof Error ? error.message : String(error) });
  }
};
