// SPDX-License-Identifier: MPL-2.0
import { expect, it, vi } from "vitest";
import { retryDelay, SharedReads } from "../src/background/requests";
import { victims } from "../src/background/storage";
import type { CachedRepository } from "../src/shared/protocol";

function row(n: number, bytes = 1): CachedRepository {
  return { key: String(n), bytes, updatedAt: n } as CachedRepository;
}

it("bounds both bytes and entries, reserves the incoming write and keeps newer rows", () => {
  expect(victims(Array.from({ length: 130 }, (_, i) => row(i)), 1)).toEqual(["2", "1", "0"]);
  expect(victims([row(1, 32 << 20), row(2, 32 << 20)], 1)).toEqual(["1"]);
  expect(victims([row(1, -1), row(2, 65 << 20)])).toEqual(["2", "1"]);
});

it("shares metadata only while readers remain and isolates credential generations", async () => {
  const pool = new SharedReads<string>();
  const start = vi.fn(async (signal: AbortSignal) => {
    await Promise.resolve();
    signal.throwIfAborted();
    return "done";
  });
  const controller = new AbortController();
  const one = pool.read("A/repo", controller.signal, start);
  const two = pool.read("A/repo", undefined, start);
  const other = pool.read("B/repo", undefined, start);
  controller.abort();
  await expect(one).rejects.toMatchObject({ name: "AbortError" });
  expect(await two).toBe("done");
  expect(await other).toBe("done");
  expect(start).toHaveBeenCalledTimes(2);
  await pool.read("A/repo", undefined, start);
  expect(start).toHaveBeenCalledTimes(3);
});

it("aborts the upstream request on last cancellation and retries with fresh state", async () => {
  const pool = new SharedReads<string>();
  const ac = new AbortController();
  const work = vi.fn(async (signal: AbortSignal) => { await Promise.resolve(); signal.throwIfAborted(); return "ok"; });
  const first = pool.read("repo", ac.signal, work);
  ac.abort();
  await expect(first).rejects.toMatchObject({ name: "AbortError" });
  expect(work.mock.calls[0][0].aborted).toBe(true);
  expect(await pool.read("repo", undefined, work)).toBe("ok");
});

it("uses GitHub retry-after before the reset timestamp, without an unbounded retry loop", () => {
  expect(retryDelay(new Headers({ "retry-after": "12", "x-ratelimit-reset": "140" }), 5000)).toBe(12000);
  expect(retryDelay(new Headers({ "x-ratelimit-reset": "140" }), 5000)).toBe(135000);
  expect(retryDelay(new Headers({ "retry-after": "-1" }))).toBe(0);
});
