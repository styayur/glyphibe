// SPDX-License-Identifier: MPL-2.0
import type { BrowserContext, Page, Worker } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, launchExtension, test } from "./fixtures";

test("closing Chromium cancels an opt-in even with the same profile and extension ID", async () => {
  const profile = await mkdtemp(join(tmpdir(), "glyphibe-restart-"));
  let id: string | undefined, generation: string | undefined;
  try {
    for (const first of [true, false]) {
      const context = await launchExtension(profile, true);
      try {
        const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
        const current = new URL(worker.url()).host;
        id ??= current;
        expect(current).toBe(id);
        const panel = await context.newPage();
        await panel.goto(`chrome-extension://${id}/sidepanel.html`);
        const send = (message: object) => panel.evaluate(m => chrome.runtime.sendMessage(m), message);
        if (first) {
          await worker.evaluate(() => { globalThis.fetch = async () => Response.json({ login: "synthetic" }); });
          const auth = await send({ type: "auth/set", token: crypto.randomUUID() });
          expect(auth.ok).toBe(true);
          expect((await send({ type: "settings/persistentCache", enabled: true, sourceGeneration: auth.data.status.sourceGeneration })).ok).toBe(true);
          const { status } = (await send({ type: "auth/status" })).data;
          expect(status).toMatchObject({ mode: "token", persistentCache: true });
          generation = status.sourceGeneration;
          await panel.evaluate(() => chrome.storage.local.set({ depth: 4 }));
        } else {
          const { status } = (await send({ type: "auth/status" })).data;
          expect(status).toMatchObject({ mode: "anonymous", persistentCache: false, tokenSession: false });
          expect(status.sourceGeneration).not.toBe(generation);
          expect(await panel.evaluate(() => chrome.storage.local.get("depth"))).toEqual({ depth: 4 });
        }
      } finally { await context.close(); }
    }
  } finally { await rm(profile, { recursive: true, force: true }); }
});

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
    const { sourceGeneration } = (await send({ type: "auth/status" })).data.status;
    expect(await send({ type: "settings/persistentCache", enabled, sourceGeneration })).toMatchObject({ ok: true });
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
  expect((await send({ type: "settings/persistentCache", enabled: true, sourceGeneration: auth.data.status.sourceGeneration })).ok).toBe(true);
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
  expect((await send({ type: "settings/persistentCache", enabled: true, sourceGeneration: auth.data.status.sourceGeneration })).ok).toBe(true);
  const identity = { owner: "sample", repo: "private", revision: "abc", scope: "repository", contentHash: "stub" };
  const bundle = { repository: "sample/private", revision: "abc", private: true, visibleOnly: false,
    sourceGeneration: auth.data.status.sourceGeneration, files: [{ path: "a.py", source: "value = 1" }] };
  expect(await send({ type: "cache/put", identity, value: { bundle }, visibility: "private" }))
    .toMatchObject({ data: { stored: true } });
  await panel.locator(".info").click();
  await panel.getByRole("button", { name: "English" }).click();
  await expect(panel.locator(".cache")).toContainText("Private entry");
  await expect(panel.locator(".cache")).not.toContainText("sample/private");
  const listing = (await send({ type: "cache/list" })).data.entries;
  expect(listing).toEqual([{ key: expect.stringMatching(/^[a-f0-9]{64}$/), bytes: expect.any(Number), visibility: "private" }]);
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
  await expect(panel.getByText("Nothing stored.")).toHaveCount(0);
  await expect(panel.getByText(/Cached data may remain/)).toBeVisible();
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

test("a revoked network response and a cache transaction cannot publish after Forget", async ({ context, extensionId }) => {
  const worker = context.serviceWorkers()[0];
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  const send = (message: object) => panel.evaluate(m => chrome.runtime.sendMessage(m), message);
  type Probe = typeof globalThis & { resumeBody?: () => void; resumeCommit?: () => void; aborted?: boolean };
  await worker.evaluate(() => {
    globalThis.fetch = async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === "/user") return Response.json({ login: "synthetic" });
      if (!path.endsWith("/contents/a.py")) return Response.json({ private: true, default_branch: "main" });
      init?.signal?.addEventListener("abort", () => { (globalThis as Probe).aborted = true; });
      await new Promise<void>(resolve => { (globalThis as Probe).resumeBody = resolve; });
      return new Response("value = 1");
    };
  });
  const auth = await send({ type: "auth/set", token: crypto.randomUUID() });
  expect((await send({ type: "settings/persistentCache", enabled: true, sourceGeneration: auth.data.status.sourceGeneration })).ok).toBe(true);
  const identity = { owner: "sample", repo: "private", revision: "abc", scope: "file", path: "a.py", contentHash: "stub" };
  const reading = send({ type: "source/fetch", scope: "file", context: { ...identity, ref: "abc", privateView: true, language: "python" } });
  await expect.poll(() => worker.evaluate(() => !!(globalThis as Probe).resumeBody)).toBe(true);
  // Delay the completion notification of one real IndexedDB write. Its bytes
  // may already have committed, so the queued purge must also remove them.
  await worker.evaluate(() => {
    const descriptor = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, "oncomplete")!;
    Object.defineProperty(IDBTransaction.prototype, "oncomplete", { ...descriptor, set(this: IDBTransaction, done) {
      if (this.mode !== "readwrite") return descriptor.set!.call(this, done);
      Object.defineProperty(IDBTransaction.prototype, "oncomplete", descriptor);
      descriptor.set!.call(this, () => { (globalThis as Probe).resumeCommit = () => done(); });
    } });
  });
  const bundle = { repository: "sample/private", revision: "abc", private: true, visibleOnly: false,
    sourceGeneration: auth.data.status.sourceGeneration, files: [{ path: "a.py", source: "value = 1" }] };
  const writing = send({ type: "cache/put", identity, value: { bundle }, visibility: "private" });
  await expect.poll(() => worker.evaluate(() => !!(globalThis as Probe).resumeCommit)).toBe(true);
  expect((await send({ type: "auth/clear" })).ok).toBe(true);
  expect(await worker.evaluate(() => (globalThis as Probe).aborted)).toBe(true);
  await worker.evaluate(() => { (globalThis as Probe).resumeBody?.(); (globalThis as Probe).resumeCommit?.(); });
  expect((await reading).ok).toBe(false);
  expect((await writing).ok).toBe(false);
  expect(await send({ type: "cache/list" })).toMatchObject({ data: { entries: [] } });
  expect(await panel.evaluate(() => new Promise<number[]>((resolve, reject) => {
    const open = indexedDB.open("glyphibe");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(["entries", "bodies"]);
      const meta = tx.objectStore("entries").count();
      const bodies = tx.objectStore("bodies").count();
      tx.oncomplete = () => { db.close(); resolve([meta.result, bodies.result]); };
      tx.onabort = () => reject(tx.error);
    };
  }))).toEqual([0, 0]);
});

test("private cache reads require live Contents access for the exact revision", async ({ context, extensionId }) => {
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  const token = crypto.randomUUID();
  let result = 200;
  let probes = 0;
  const revision = "b".repeat(40);
  await context.route("https://api.github.com/**", async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.href.includes(token) || (await req.allHeaders()).authorization !== "Bearer " + token) return route.abort();
    if (url.pathname === "/user") return route.fulfill({ json: { login: "synthetic" } });
    if (url.pathname === "/repos/demo/fixture") return route.fulfill({ json: { private: true } });
    if (url.pathname.endsWith("/contents/a.py")) return route.fulfill({ body: "value = 1" });
    if (url.pathname !== "/repos/demo/fixture/git/trees/" + revision) return route.abort();
    probes++;
    return route.fulfill({ status: result, json: { tree: [] } });
  });
  const send = (message: object) => panel.evaluate(m => chrome.runtime.sendMessage(m), message);
  const auth = await send({ type: "auth/set", token });
  expect(auth.ok).toBe(true);
  expect((await send({ type: "settings/persistentCache", enabled: true, sourceGeneration: auth.data.status.sourceGeneration })).ok).toBe(true);
  const identity = { owner: "demo", repo: "fixture", path: "a.py", revision, scope: "file", contentHash: "test" };
  const fetched = await send({ type: "source/fetch", scope: "file", context: { ...identity, commit: revision, language: "python", privateView: true } });
  expect(fetched.ok).toBe(true);
  expect(await send({ type: "cache/put", identity, value: { bundle: fetched.data }, visibility: "private" })).toMatchObject({ data: { stored: true } });
  const get = () => send({ type: "cache/get", identity, visibility: "private" });
  expect((await get()).data.value.bundle.files[0].source).toBe("value = 1");
  for (const [status, code] of [[403, "forbidden"], [404, "not_found"], [429, "rate_limited"], [401, "auth_invalid"]] as const) {
    result = status;
    expect(await get()).toMatchObject({ ok: false, error: { code } });
  }
  expect(probes).toBe(5);
  expect((await send({ type: "auth/status" })).data.status.mode).toBe("anonymous");
  expect((await get()).data.value).toBeNull();
});
