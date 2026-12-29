// SPDX-License-Identifier: MPL-2.0
import { expect, test } from "./fixtures";

test("v2 upgrades a real row, lists only metadata, and deletes both halves", async ({ context, extensionId }) => {
  // The fixture creates a fresh throwaway Chromium profile for this test alone.
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  const send = (message: object) => panel.evaluate(m => chrome.runtime.sendMessage(m), message);
  const revision = "b".repeat(40);
  const identity = { owner: "sample", repo: "public", revision, scope: "repo", path: null, contentHash: revision };
  const bundle = { repository: "sample/public", revision, private: false, visibleOnly: false,
    files: [{ path: "hello.py", source: "answer = 42" }] };
  expect(await send({ type: "cache/put", identity, value: { bundle }, visibility: "public" }))
    .toMatchObject({ ok: true, data: { stored: true } });
  const [meta] = (await send({ type: "cache/list" })).data.entries;
  expect(meta).not.toHaveProperty("value");
  await panel.evaluate(async legacy => {
    const request = (op: IDBOpenDBRequest) => new Promise<IDBDatabase>((resolve, reject) => {
      op.onsuccess = () => resolve(op.result);
      op.onerror = () => reject(op.error);
      op.onblocked = () => reject(new Error("Leaked cache connection"));
    });
    await request(indexedDB.deleteDatabase("glyphibe"));
    const op = indexedDB.open("glyphibe", 2);
    op.onupgradeneeded = () => op.result.createObjectStore("entries", { keyPath: "key" }).put(legacy);
    const db = await request(op);
    db.close();
  }, { ...meta, value: { bundle } });
  expect(await send({ type: "cache/get", identity })).toMatchObject({ data: { value: { bundle } } });
  const inspect = () => panel.evaluate(() => new Promise<unknown[]>((resolve, reject) => {
    const op = indexedDB.open("glyphibe");
    op.onerror = () => reject(op.error);
    op.onsuccess = () => {
      const db = op.result;
      const tx = db.transaction(["entries", "bodies"]);
      const entries = tx.objectStore("entries").getAll();
      const bodies = tx.objectStore("bodies").getAll();
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => { db.close(); resolve([db.version, entries.result, bodies.result]); };
    };
  }));
  expect(await inspect()).toEqual([3, [meta], [{ key: meta.key, value: { bundle } }]]);
  expect(await send({ type: "cache/delete", key: meta.key })).toMatchObject({ ok: true });
  expect(await inspect()).toEqual([3, [], []]);
});

test("an unreadable list is not empty and a failed full purge rolls back both stores", async ({ context, extensionId }) => {
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  const send = (message: object) => panel.evaluate(m => chrome.runtime.sendMessage(m), message);
  await expect.poll(async () => (await send({ type: "auth/status" })).data.status.cleanup.privateCache).toBe("complete");
  const identity = { owner: "sample", repo: "public", revision: "a".repeat(40), scope: "repo", contentHash: "fixture" };
  const bundle = { repository: "sample/public", revision: identity.revision, private: false, visibleOnly: false,
    files: [{ path: "hello.py", source: "answer = 42" }] };
  expect((await send({ type: "cache/put", identity, value: { bundle }, visibility: "public" })).data.stored).toBe(true);
  const counts = (orphan = false) => panel.evaluate(seed => new Promise<number[]>((resolve, reject) => {
    const open = indexedDB.open("glyphibe");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction(["entries", "bodies"], "readwrite");
      const bodies = tx.objectStore("bodies");
      if (seed) bodies.put({ key: "orphan", value: { bundle: {} } });
      const meta = tx.objectStore("entries").count(), values = bodies.count();
      tx.oncomplete = () => { db.close(); resolve([meta.result, values.result]); };
      tx.onabort = () => reject(tx.error);
    };
  }), orphan);
  expect(await counts(true)).toEqual([1, 2]);
  await context.serviceWorkers()[0].evaluate(() => {
    const read = IDBObjectStore.prototype.getAll, clear = IDBObjectStore.prototype.clear;
    IDBObjectStore.prototype.getAll = function () {
      IDBObjectStore.prototype.getAll = read;
      throw new Error("Storage unavailable");
    };
    IDBObjectStore.prototype.clear = function () {
      if (this.name === "bodies") {
        IDBObjectStore.prototype.clear = clear;
        throw new Error("Failure after metadata clear");
      }
      return clear.call(this);
    };
  });
  await panel.locator(".info").click();
  await panel.getByRole("button", { name: "English" }).click();
  await expect(panel.getByText(/Storage could not be verified/)).toBeVisible();
  await expect(panel.getByText("Nothing stored.")).toHaveCount(0);
  await panel.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(panel.locator(".cache")).toContainText("sample/public");
  const purge = panel.getByRole("button", { name: "Delete everything" });
  await purge.click();
  await expect(panel.getByText(/Cache change unconfirmed/)).toBeVisible();
  expect(await counts()).toEqual([1, 2]);
  await purge.click();
  await expect(panel.getByText("Nothing stored.")).toBeVisible();
  await expect(panel.getByText(/Cache change unconfirmed/)).toHaveCount(0);
  expect(await counts()).toEqual([0, 0]);
});
