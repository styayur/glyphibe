// SPDX-License-Identifier: MPL-2.0
import { expect, test } from "./fixtures";

test("opting back in cannot persist a private bundle from the previous consent period", async ({ context, extensionId }) => {
  const worker = context.serviceWorkers()[0];
  await worker.evaluate(() => {
    globalThis.fetch = async () => Response.json({ login: "synthetic" });
  });
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  const send = (msg: object) => panel.evaluate((m) => chrome.runtime.sendMessage(m), msg);
  const consent = async (enabled: boolean) => {
    expect(await send({ type: "settings/persistentCache", enabled })).toMatchObject({ ok: true });
  };
  const auth = await send({ type: "auth/set", token: "fixture-account" });
  expect(auth.ok).toBe(true);
  await consent(true);
  const identity = { owner: "sample", repo: "private", revision: "abc", scope: "repository", contentHash: "stub" };
  const bundle = { repository: "sample/private", revision: "abc", private: true, visibleOnly: false,
    sourceGeneration: auth.data.status.sourceGeneration, files: [{ path: "a.py", source: "value = 1" }] };
  const put = { type: "cache/put", identity, value: { bundle }, visibility: "private" };
  expect(await send(put)).toMatchObject({ ok: true, data: { stored: true } });
  await consent(false);
  await consent(true);
  expect(await send(put)).toMatchObject({ ok: false });
  expect(await send({ type: "cache/get", identity })).toMatchObject({ data: { value: null } });
  expect(await send({ type: "auth/status" })).toMatchObject({ data: { status: { tokenSession: true } } });
});

test("Forget remains effective across a Chromium worker restart with a retained token and private row", async ({ context, extensionId }) => {
  const worker = context.serviceWorkers()[0];
  await worker.evaluate(() => {
    globalThis.fetch = async () => Response.json({ login: "synthetic" });
  });
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  const send = (msg: object) => panel.evaluate((m) => chrome.runtime.sendMessage(m), msg);
  const auth = await send({ type: "auth/set", token: "fixture-account" });
  expect(auth.ok).toBe(true);
  expect((await send({ type: "settings/persistentCache", enabled: true })).ok).toBe(true);
  const identity = { owner: "sample", repo: "private", revision: "abc", scope: "repository", contentHash: "stub" };
  const bundle = { repository: "sample/private", revision: "abc", private: true, visibleOnly: false,
    sourceGeneration: auth.data.status.sourceGeneration, files: [{ path: "a.py", source: "value = 1" }] };
  expect(await send({ type: "cache/put", identity, value: { bundle }, visibility: "private" }))
    .toMatchObject({ data: { stored: true } });
  const get = () => send({ type: "cache/get", identity, visibility: "private" });
  expect((await get()).data.value.bundle.private).toBe(true);
  await panel.locator(".info").click();
  await panel.getByRole("button", { name: "English" }).click();
  await worker.evaluate(() => {
    chrome.storage.session.remove = async () => { throw new Error("session unavailable"); };
    IDBObjectStore.prototype.delete = () => { throw new Error("delete unavailable"); };
  });
  const forget = panel.getByRole("button", { name: "Forget token" });
  await forget.click();
  await expect(panel.getByRole("alert").filter({ hasText: "Session cleanup unconfirmed" })).toBeVisible();
  await expect(forget).toBeVisible();
  expect(await get()).toMatchObject({ data: { value: null } });
  expect(await panel.evaluate(async () => Boolean((await chrome.storage.session.get("token")).token)
    && (await chrome.storage.local.get("tokenBlocked")).tokenBlocked === true)).toBe(true);

  const devtools = await context.newCDPSession(panel);
  let versionId = "";
  devtools.on("ServiceWorker.workerVersionUpdated", ({ versions }) => {
    for (const version of versions) if (version.scriptURL === worker.url()) versionId = version.versionId;
  });
  await devtools.send("ServiceWorker.enable");
  await expect.poll(() => versionId, { timeout: 5000 }).not.toBe("");
  let stopped = false;
  devtools.on("ServiceWorker.workerVersionUpdated", ({ versions }) => {
    if (versions.some(v => v.versionId === versionId && v.runningStatus === "stopped")) stopped = true;
  });
  const before = (await send({ type: "auth/status" })).data.status.sourceGeneration;
  await devtools.send("ServiceWorker.stopWorker", { versionId });
  await expect.poll(() => stopped, { timeout: 10000 }).toBe(true);
  expect((await send({ type: "auth/status" })).data.status.sourceGeneration).not.toBe(before);
  expect(await send({ type: "auth/status" })).toMatchObject({ data: { status: { tokenSession: false, retryForget: true } } });
  expect(await get()).toMatchObject({ data: { value: null } });
  await panel.reload();
  await panel.locator(".info").click();
  await expect(forget).toBeVisible();
  await forget.click();
  await expect(forget).toHaveCount(0);
  expect(await panel.evaluate(async () => "token" in await chrome.storage.session.get("token"))).toBe(false);
});

test("failed opt-out hides an existing private row and offers a safe retry", async ({ context, extensionId }) => {
  const worker = context.serviceWorkers()[0];
  await worker.evaluate(() => {
    globalThis.fetch = async () => Response.json({ login: "synthetic" });
  });
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  const send = (msg: object) => panel.evaluate((m) => chrome.runtime.sendMessage(m), msg);
  const auth = await send({ type: "auth/set", token: "fixture-account" });
  expect((await send({ type: "settings/persistentCache", enabled: true })).ok).toBe(true);
  const identity = { owner: "sample", repo: "private", revision: "abc", scope: "repository", contentHash: "stub" };
  const bundle = { repository: "sample/private", revision: "abc", private: true, visibleOnly: false,
    sourceGeneration: auth.data.status.sourceGeneration, files: [{ path: "a.py", source: "value = 1" }] };
  expect(await send({ type: "cache/put", identity, value: { bundle }, visibility: "private" }))
    .toMatchObject({ data: { stored: true } });
  await panel.locator(".info").click();
  await panel.getByRole("button", { name: "English" }).click();
  await expect(panel.locator(".cache")).toContainText("sample/private");
  await worker.evaluate(() => {
    const local = chrome.storage.local;
    const save = local.set, remove = local.remove, del = IDBObjectStore.prototype.delete;
    local.set = async () => { local.set = save; throw new Error("write unavailable"); };
    local.remove = async () => { local.remove = remove; throw new Error("remove unavailable"); };
    IDBObjectStore.prototype.delete = () => {
      IDBObjectStore.prototype.delete = del;
      throw new Error("delete unavailable");
    };
  });
  const toggle = panel.locator(".toggle input");
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(panel.getByRole("alert").filter({ hasText: "Cache change unconfirmed" })).toBeVisible();
  await expect(panel.locator(".cache")).toHaveCount(0);
  expect(await send({ type: "cache/get", identity, visibility: "private" })).toMatchObject({ data: { value: null } });
  await panel.getByRole("button", { name: "Retry disabling private cache" }).click();
  await expect(panel.getByRole("button", { name: "Retry disabling private cache" })).toHaveCount(0);
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  expect(await send({ type: "cache/get", identity, visibility: "private" })).toMatchObject({ data: { value: null } });
});
