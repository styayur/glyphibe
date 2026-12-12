// SPDX-License-Identifier: MPL-2.0
// Streaming source retrieval with real UTF-8 byte accounting. The network may
// deliver more than Content-Length claims, so the budget is enforced on every
// chunk and the reader is cancelled as soon as a limit is crossed.

export interface FetchedText {
  text: string;
  bytes: number;
  decodeMs?: number;
}

export class SourceBudgetError extends Error {
  constructor(
    readonly kind: "budget" | "invalid_utf8" | "cancelled",
    message: string,
  ) {
    super(message);
    this.name = "SourceBudgetError";
  }
}

export class ByteBudget {
  private used = 0;
  constructor(readonly limit: number) {}
  reserve(bytes: number): boolean {
    if (this.used + bytes > this.limit) return false;
    this.used += bytes;
    return true;
  }
  release(bytes: number): void {
    this.used = Math.max(0, this.used - bytes);
  }
  get total(): number {
    return this.used;
  }
}

export interface StreamOptions {
  maxBytes: number;
  budget?: ByteBudget;
  measureDecode?: boolean;
  signal?: AbortSignal;
}

export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

export async function readUtf8Stream(
  response: Response,
  options: StreamOptions,
): Promise<FetchedText> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let decodeMs = 0;
  function decode(chunk?: Uint8Array<ArrayBufferLike>, stream = false): string {
    if (!options.measureDecode) return decoder.decode(chunk, { stream });
    const started = performance.now();
    const text = decoder.decode(chunk, { stream });
    decodeMs += performance.now() - started;
    return text;
  }
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > options.maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new SourceBudgetError(
      "budget",
      `This file exceeds the ${options.maxBytes} byte analysis budget`,
    );
  }
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > options.maxBytes) {
      throw new SourceBudgetError(
        "budget",
        `This file exceeds the ${options.maxBytes} byte analysis budget`,
      );
    }
    if (options.budget && !options.budget.reserve(bytes.byteLength)) {
      throw new SourceBudgetError(
        "budget",
        "The cumulative source budget was reached; this file was skipped",
      );
    }
    try {
      return {
        text: decode(bytes),
        ...(options.measureDecode ? { decodeMs } : {}),
        bytes: bytes.byteLength,
      };
    } catch {
      options.budget?.release(bytes.byteLength);
      throw new SourceBudgetError("invalid_utf8", "This file is not valid UTF-8");
    }
  }
  const reader = response.body.getReader();
  let total = 0;
  let reserved = 0;
  let text = "";
  try {
    for (;;) {
      if (options.signal?.aborted) {
        await reader.cancel().catch(() => undefined);
        throw new SourceBudgetError("cancelled", "Source retrieval was cancelled");
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > options.maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new SourceBudgetError(
          "budget",
          `This file exceeds the ${options.maxBytes} byte analysis budget`,
        );
      }
      if (options.budget) {
        if (!options.budget.reserve(value.byteLength)) {
          await reader.cancel().catch(() => undefined);
          throw new SourceBudgetError(
            "budget",
            "The cumulative source budget was reached; this file was skipped",
          );
        }
        reserved += value.byteLength;
      }
      text += decode(value, true);
    }
    text += decode();
    return { text, bytes: total, ...(options.measureDecode ? { decodeMs } : {}) };
  } catch (error) {
    options.budget?.release(reserved);
    if (error instanceof TypeError) {
      throw new SourceBudgetError("invalid_utf8", "This file is not valid UTF-8");
    }
    throw error;
  }
}
