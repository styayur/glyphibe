// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from "vitest";
import {
  ByteBudget,
  SourceBudgetError,
  readUtf8Stream,
  utf8Bytes,
} from "../src/shared/stream";

function streamed(
  chunks: Uint8Array[],
  options: { contentLength?: number | null; onCancel?: () => void } = {},
): Response {
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index >= chunks.length) {
        controller.close();
        return;
      }
      controller.enqueue(chunks[index++]);
    },
    cancel() {
      options.onCancel?.();
    },
  });
  const headers = new Headers();
  if (options.contentLength != null) {
    headers.set("content-length", String(options.contentLength));
  }
  return new Response(body, { headers });
}

const encoder = new TextEncoder();

describe("readUtf8Stream", () => {
  it("uses real UTF-8 byte counts, not JavaScript string length", async () => {
    const text = "你好😀\nname = \"值\"\n";
    const fetched = await readUtf8Stream(streamed([encoder.encode(text)]), {
      maxBytes: 1024,
    });
    expect(fetched.text).toBe(text);
    expect(fetched.bytes).toBe(utf8Bytes(text));
    expect(fetched.bytes).toBeGreaterThan(text.length);
  });

  it("decodes multi-byte characters split across chunks", async () => {
    const bytes = encoder.encode("你好");
    const fetched = await readUtf8Stream(
      streamed([bytes.slice(0, 2), bytes.slice(2, 4), bytes.slice(4)]),
      { maxBytes: 1024 },
    );
    expect(fetched.text).toBe("你好");
    expect(fetched.bytes).toBe(6);
  });

  it("rejects a declared Content-Length over the budget before reading", async () => {
    let cancelled = false;
    const response = streamed([encoder.encode("unused")], {
      contentLength: 200,
      onCancel: () => {
        cancelled = true;
      },
    });
    await expect(readUtf8Stream(response, { maxBytes: 100 })).rejects.toMatchObject({
      kind: "budget",
    });
    expect(cancelled).toBe(true);
  });

  it("cancels when a lying Content-Length hides an oversized body", async () => {
    let cancelled = false;
    const response = streamed([new Uint8Array(80), new Uint8Array(80)], {
      contentLength: 10,
      onCancel: () => {
        cancelled = true;
      },
    });
    await expect(readUtf8Stream(response, { maxBytes: 100 })).rejects.toMatchObject({
      kind: "budget",
    });
    expect(cancelled).toBe(true);
  });

  it("accepts exactly the budget and rejects one byte over", async () => {
    const exact = new Uint8Array(100).fill(65);
    const fetched = await readUtf8Stream(streamed([exact]), { maxBytes: 100 });
    expect(fetched.bytes).toBe(100);
    await expect(
      readUtf8Stream(streamed([new Uint8Array(101).fill(65)]), { maxBytes: 100 }),
    ).rejects.toMatchObject({ kind: "budget" });
  });

  it("reserves a shared budget per chunk and never over-commits it", async () => {
    const budget = new ByteBudget(150);
    const first = await readUtf8Stream(streamed([new Uint8Array(100)]), {
      maxBytes: 200,
      budget,
    });
    expect(first.bytes).toBe(100);
    expect(budget.total).toBe(100);
    await expect(
      readUtf8Stream(streamed([new Uint8Array(60)]), { maxBytes: 200, budget }),
    ).rejects.toMatchObject({ kind: "budget" });
    expect(budget.total).toBe(100);
  });

  it("releases a partial reservation when decoding fails", async () => {
    const budget = new ByteBudget(10);
    await expect(
      readUtf8Stream(streamed([new Uint8Array([0xff, 0xfe])]), {
        maxBytes: 10,
        budget,
      }),
    ).rejects.toMatchObject({ kind: "invalid_utf8" });
    expect(budget.total).toBe(0);
  });

  it("cancels when the abort signal is already set", async () => {
    const controller = new AbortController();
    controller.abort();
    let cancelled = false;
    const response = streamed([encoder.encode("data")], {
      onCancel: () => {
        cancelled = true;
      },
    });
    await expect(
      readUtf8Stream(response, { maxBytes: 100, signal: controller.signal }),
    ).rejects.toMatchObject({ kind: "cancelled" });
    expect(cancelled).toBe(true);
  });

  it("returns a typed error rather than a replacement character on invalid UTF-8", async () => {
    await expect(
      readUtf8Stream(streamed([new Uint8Array([0xc3, 0x28])]), { maxBytes: 10 }),
    ).rejects.toBeInstanceOf(SourceBudgetError);
  });

  it("cannot over-commit the shared budget under concurrent reads", async () => {
    const budget = new ByteBudget(150);
    const read = (size: number) =>
      readUtf8Stream(streamed([new Uint8Array(size)]), { maxBytes: 200, budget });
    const results = await Promise.allSettled([read(100), read(100)]);
    expect(budget.total).toBe(100);
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter(
      (result) => result.status === "rejected" && result.reason?.kind === "budget",
    );
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
  });

  it("stops at the next chunk boundary when aborted during a read", async () => {
    const controller = new AbortController();
    let pulls = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(stream) {
        pulls += 1;
        if (pulls > 2) {
          stream.close();
          return;
        }
        stream.enqueue(encoder.encode("ab"));
        controller.abort();
      },
      cancel() {
        cancelled = true;
      },
    });
    await expect(
      readUtf8Stream(new Response(body), { maxBytes: 100, signal: controller.signal }),
    ).rejects.toMatchObject({ kind: "cancelled" });
    expect(cancelled).toBe(true);
    expect(pulls).toBeLessThanOrEqual(2);
  });
});
