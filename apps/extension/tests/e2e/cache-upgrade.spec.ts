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
