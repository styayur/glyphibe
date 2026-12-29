// SPDX-License-Identifier: MPL-2.0
import type { BrowserContext, Page, Worker } from "@playwright/test";
import { expect, test } from "./fixtures";

async function stopWorker(context: BrowserContext, panel: Page, worker: Worker) {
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
  await devtools.send("ServiceWorker.stopWorker", { versionId });
  await expect.poll(() => stopped, { timeout: 10000 }).toBe(true);
  await devtools.detach();
}

test("total storage refusal then recovery never revives a legacy credential", async ({ context, extensionId }) => {
  const worker = context.serviceWorkers()[0];
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  const send = (message: object) => panel.evaluate(m => chrome.runtime.sendMessage(m), message);
  let checks = 0;
  await context.route("https://api.github.com/**", route => {
    if (new URL(route.request().url()).pathname === "/user") checks++;
    return route.fulfill({ json: { login: "synthetic" } });
  });
  const auth = await send({ type: "auth/set", token: "synthetic-account" });
  expect(auth.ok).toBe(true);
  expect(checks).toBe(1);
  await worker.evaluate(async () => {
    // Recreate a legacy session, including the old consent preference.
    await chrome.storage.session.set({ token: "synthetic-account" });
    await chrome.storage.local.set({ settings: { persistentCache: true }, tokenBlocked: false });
    const deny = async () => { throw new Error("read-only"); };
    for (const area of [chrome.storage.local, chrome.storage.session]) {
      area.set = area.remove = area.clear = deny;
    }
    IDBDatabase.prototype.transaction = () => { throw new Error("read-only"); };
  });
  expect(await send({ type: "auth/clear" })).toMatchObject({ ok: false });
  expect((await send({ type: "auth/status" })).data.status).toMatchObject({ mode: "anonymous", retryForget: true });
  expect(await panel.evaluate(async () => Boolean((await chrome.storage.session.get("token")).token))).toBe(true);
  await stopWorker(context, panel, worker);
  const after = (await send({ type: "auth/status" })).data.status;
  expect(after.sourceGeneration).not.toBe(auth.data.status.sourceGeneration);
  expect({ checks, mode: after.mode, consent: after.persistentCache }).toEqual({ checks: 1, mode: "anonymous", consent: false });
  await expect.poll(() => panel.evaluate(async () => "token" in await chrome.storage.session.get("token"))).toBe(false);
});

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
  await worker.evaluate(async () => {
    await chrome.storage.session.set({ token: "legacy" });
    chrome.storage.session.remove = async () => { throw new Error("session unavailable"); };
    IDBObjectStore.prototype.delete = () => { throw new Error("delete unavailable"); };
  });
  const forget = panel.getByRole("button", { name: "Forget token" });
  await forget.click();
  await expect(panel.getByRole("alert").filter({ hasText: "Session cleanup unconfirmed" })).toBeVisible();
  await expect(forget).toBeVisible();
  expect(await get()).toMatchObject({ data: { value: null } });
  expect(await panel.evaluate(async () => Boolean((await chrome.storage.session.get("token")).token))).toBe(true);

  const before = (await send({ type: "auth/status" })).data.status.sourceGeneration;
  await stopWorker(context, panel, worker);
  expect((await send({ type: "auth/status" })).data.status.sourceGeneration).not.toBe(before);
  await expect.poll(async () => (await send({ type: "auth/status" })).data.status).toMatchObject({ tokenSession: false, retryForget: false, cleanup: { legacyToken: "complete", privateCache: "complete" } });
  expect(await get()).toMatchObject({ data: { value: null } });
  await panel.reload();
  await panel.locator(".info").click();
  await expect(forget).toHaveCount(0);
  await expect.poll(() => panel.evaluate(async () => "token" in await chrome.storage.session.get("token"))).toBe(false);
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

test("an interrupted first credential cannot authorize a replacement worker", async ({ context, extensionId }) => {
  const worker = context.serviceWorkers()[0];
  const panel = await context.newPage();
  await panel.goto("chrome-extension://" + extensionId + "/sidepanel.html");
  const send = (message: object) => panel.evaluate(m => chrome.runtime.sendMessage(m), message);
  const original = (await send({ type: "auth/status" })).data.status;
  await worker.evaluate(() => {
    globalThis.fetch = async () => {
      Object.assign(globalThis, { validating: true });
      await new Promise<void>(() => {});
      return Response.json({ login: "synthetic" });
    };
  });
  const pending = send({ type: "auth/set", token: "fixture-interrupted" }).catch(() => undefined);
  await expect.poll(() => worker.evaluate(() => "validating" in globalThis)).toBe(true);
  expect(await panel.evaluate(async () => "token" in await chrome.storage.session.get("token"))).toBe(false);
  await stopWorker(context, panel, worker);
  await pending;
  const status = (await send({ type: "auth/status" })).data.status;
  expect(status.sourceGeneration).not.toBe(original.sourceGeneration);
  expect(status).toMatchObject({ tokenSession: false, retryForget: false, mode: "anonymous" });
  expect(await send({ type: "auth/clear" })).toMatchObject({ ok: true });
  expect(await panel.evaluate(() => chrome.storage.session.get("token"))).toEqual({});
});

test("private pages need a session before any remote lookup while visible text stays local", async ({ context, extensionId }) => {
  const worker = context.serviceWorkers()[0];
  await worker.evaluate(() => {
    let count = 0;
    globalThis.fetch = async () => {
      count++;
      return new Response(null, { status: 404 });
    };
    Object.assign(globalThis, { remoteCount: () => count });
  });
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  const result = await page.evaluate(async () => {
    const context = { kind: "file", owner: "sample", repo: "private", path: "hello.py",
      ref: "main", language: "python", source: null, privateView: true };
    const read = (scope: string, source: string | null = null) =>
      chrome.runtime.sendMessage({ type: "source/fetch", scope, context: { ...context, source } });
    const local = await read("file", "value = 42");
    const file = await read("file");
    const repo = await read("repo");
    const stream = await new Promise<string>((resolve) => {
      const port = chrome.runtime.connect({ name: "repository" });
      port.onMessage.addListener(response => { port.disconnect(); resolve(response.error); });
      port.postMessage({ context });
    });
    return { local, file, repo, stream };
  });
  expect(result.local).toMatchObject({ ok: true, data: { private: true, visibleOnly: true, files: [{ source: "value = 42" }] } });
  expect(await worker.evaluate(() => (globalThis as typeof globalThis & { remoteCount(): number }).remoteCount())).toBe(0);
  for (const response of [result.file, result.repo]) {
    expect(response).toMatchObject({ ok: false, error: { code: "auth_required" } });
  }
  expect(result.stream).toMatch(/authorization/);
});

test("concurrent public metadata reads share one rate limit and leave local reading available", async ({ context, extensionId }) => {
  const worker = context.serviceWorkers()[0];
  await worker.evaluate(() => {
    let count = 0;
    globalThis.fetch = async () => {
      count++;
      await new Promise(resolve => setTimeout(resolve, 150));
      return new Response(null, { status: 429, headers: { "retry-after": "60" } });
    };
    Object.assign(globalThis, { remoteCount: () => count });
  });
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  const result = await page.evaluate(async () => {
    const context = { kind: "file", owner: "sample", repo: "public", path: "test.py",
      ref: "main", language: "python", source: null, privateView: false };
    const fetchRepo = (requestId: string) => chrome.runtime.sendMessage({ type: "source/fetch", scope: "repo", requestId, context });
    const remote = await Promise.all([fetchRepo("first"), fetchRepo("second")]);
    remote.push(await fetchRepo("during-cooldown"));
    const local = await chrome.runtime.sendMessage({ type: "source/fetch", scope: "file", context: { ...context, source: "value = 42" } });
    return { remote, local };
  });
  for (const response of result.remote) {
    expect(response).toMatchObject({ ok: false, error: { code: "rate_limited" } });
    expect(response.error.retryAfter).toBeGreaterThan(0);
  }
  expect(await worker.evaluate(() => (globalThis as typeof globalThis & { remoteCount(): number }).remoteCount())).toBe(1);
  expect(result.local).toMatchObject({ ok: true, data: { visibleOnly: true } });
});
