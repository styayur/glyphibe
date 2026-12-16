// SPDX-License-Identifier: MPL-2.0
import { readFile } from "node:fs/promises";

export async function loadKernel(wasmPath) {
  const { instance } = await WebAssembly.instantiate(await readFile(wasmPath), {});
  const { memory, gb_alloc, gb_free, gb_call, gb_release } = instance.exports;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  function write(bytes) {
    const pointer = gb_alloc(bytes.length);
    new Uint8Array(memory.buffer, pointer, bytes.length).set(bytes);
    return pointer;
  }

  function call(method, payload = null) {
    const methodBytes = encoder.encode(method);
    const methodPointer = write(methodBytes);
    const payloadBytes = payload === null ? new Uint8Array() : encoder.encode(JSON.stringify(payload));
    const payloadPointer = payloadBytes.length ? write(payloadBytes) : 0;
    const resultPointer = gb_call(methodPointer, methodBytes.length, payloadPointer, payloadBytes.length);
    const length = new DataView(memory.buffer).getUint32(resultPointer, true);
    const envelope = JSON.parse(decoder.decode(new Uint8Array(memory.buffer, resultPointer + 4, length)));
    gb_release(resultPointer);
    gb_free(methodPointer, methodBytes.length);
    if (payloadBytes.length) gb_free(payloadPointer, payloadBytes.length);
    if (!envelope.ok) throw new Error(`${method}: ${envelope.error}`);
    return envelope.data;
  }

  return call;
}
