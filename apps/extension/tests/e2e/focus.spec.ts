// SPDX-License-Identifier: MPL-2.0
import { openRange, explore, information, expect, selectToken, test } from "./fixtures";
import { installProbe } from "./probe";

const url = "https://github.com/example/focus/blob/abcd/src/main.py";
const lines = ["def triple(value):", "    return value * 3", "", "result = triple(5)"];

test("opens only a learning session, invalidates stale text and keeps learning after graph failure", async ({ context, extensionId }) => {
  // A fixed offline GitHub layout drives the real installed content script, service worker and WASM.
  const page = await context.newPage();
  await page.route(url, (route) => route.fulfill({ contentType: "text/html", body:
    '<div class="react-code-lines">' + lines.map((text, i) =>
      `<div class="react-file-line" data-line-number="${i + 1}">${text}</div>`).join("") + "</div>" }));
  await page.goto(url);
  const panel = await context.newPage();
  await installProbe(panel);
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  const scope = panel.getByRole("combobox", { name: "Analysis scope" });
  await expect(scope).toHaveValue("line_range");
  const methods = () => panel.evaluate(() => window.focusProbe.events.map((entry) => entry.method));
  expect(await methods()).toContain("learning/session/open");
  expect(await methods()).not.toContain("session/new");
  expect(await methods()).not.toContain("learning/range");
  expect(await methods()).not.toContain("cache/list");
  expect(await panel.locator(".object-head h2").count()).toBe(0);
  const start = panel.getByRole("spinbutton", { name: "Start line" });
  const end = panel.getByRole("spinbutton", { name: "End line" });
  await start.fill("2"); await end.fill("2");
  const analyze = panel.getByRole("button", { name: "Analyze range" });
  await analyze.click();
  await expect(panel.locator(".lead").first()).toBeVisible();
  await expect(panel.locator(".meta-row")).toContainText("main.py:2");
  expect(await methods()).not.toContain("session/new");
  await openRange(panel);
  await analyze.click();
  await expect.poll(async () => (await methods()).filter((m) => m === "learning/range").length).toBe(2);
  await information(panel);
  await expect.poll(methods).toContain("cache/list");
  await expect(panel.getByText("Range cache hit", { exact: true })).toBeVisible();
  await information(panel);
  await page.locator(".react-file-line").nth(1).evaluate((row) => { row.textContent = "    return value + 4"; });
  await expect(panel.locator(".object-head")).toHaveCount(0);
  await openRange(panel);
  await analyze.click();
  await expect(panel.locator(".lead")).toBeVisible();
  await information(panel);
  await expect(panel.getByText("New range analysis", { exact: true })).toBeVisible();
  await information(panel);
  await context.setOffline(true);
  await explore(panel, "repository");
  await expect(panel.locator(".error-panel")).toContainText("could not be reached");
  await openRange(panel);
  await start.fill("4"); await end.fill("4"); await analyze.click();
  await expect(panel.locator(".meta-row")).toContainText("main.py:4");
  await page.goto("about:blank");
});

test("new anchors supersede the previous selection while preserving native page behavior", async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.route(url, (route) => route.fulfill({ contentType: "text/html", body:
    '<div class="react-code-lines">' + lines.map((text, i) =>
      `<div class="react-file-line" data-line-number="${i + 1}">${text}</div>`).join("") + "</div>" }));
  await page.goto(url + "#L2");
  const panel = await context.newPage();
  await installProbe(panel);
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await expect(panel.locator(".meta-row")).toContainText("main.py:2");
  await page.evaluate(() => { location.hash = "L1"; location.hash = "L4"; });
  await expect(panel.locator(".meta-row")).toContainText("main.py:4");
  await openRange(panel);
  await expect(panel.getByRole("spinbutton", { name: "Start line" })).toHaveValue("4");
  expect(await panel.evaluate(() => window.focusProbe.events.map((e) => e.method))).not.toContain("session/finish");
});

test("private API results stay with the credential generation that fetched them", async ({ context, extensionId }) => {
  const worker = context.serviceWorkers()[0];
  await worker.evaluate(() => {
    const original = fetch;
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (path.origin !== "https://api.github.com") return original(input, init);
      if (path.pathname === "/user") return Response.json({ login: "synthetic-account" });
      if (path.pathname === "/repos/sample/private") return Response.json({ private: true, default_branch: "main" });
      if (path.pathname.startsWith("/repos/sample/private/git/trees/")) return Response.json({ tree: [] });
      if (path.pathname.endsWith("/contents/a.py")) return new Response("value = 1");
      return new Response(null, { status: 404 });
    };
  });
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  const result = await panel.evaluate(async () => {
    const send = (msg: object) => chrome.runtime.sendMessage(msg);
    const revision = "a".repeat(40);
    const target = { kind: "file", owner: "sample", repo: "private", commit: revision, path: "a.py", language: "python",
      url: "https://github.com/sample/private/blob/main/a.py", source: null, privateView: true };
    const auth = await send({ type: "auth/set", token: "fixture-account-A" });
    const enabled = await send({ type: "settings/persistentCache", enabled: true, sourceGeneration: auth.data.status.sourceGeneration });
    const fetched = await send({ type: "source/fetch", scope: "file", context: target });
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("value = 1"));
    const identity = { owner: "sample", repo: "private", revision, scope: "file", path: "a.py",
      contentHash: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("") };
    const save = { type: "cache/put", identity, visibility: "private", value: { bundle: fetched.data } };
    const put = await send(save);
    const hit = await send({ type: "cache/get", identity });
    const next = await send({ type: "auth/set", token: "fixture-account-B" });
    const stale = await send(save);
    const isolated = await send({ type: "cache/get", identity });
    const cleared = await send({ type: "auth/clear" });
    const generation = auth.data?.status?.sourceGeneration;
    return {
      auth: auth.ok, enabled: enabled.ok && enabled.data?.settings?.persistentCache, fetched: fetched.ok,
      sameGeneration: !!generation && fetched.data?.sourceGeneration === generation,
      put: put.ok, putError: put.error?.code ?? null, firstRead: hit.ok && !!hit.data?.value,
      rotated: next.ok && next.data?.status?.sourceGeneration !== generation,
      stale: stale.ok, staleError: stale.error?.message, isolated: isolated.ok,
      secondRead: !!isolated.data?.value, cleared: cleared.ok && !cleared.data?.status?.tokenSession,
    };
  });
  expect(result).toEqual({
    auth: true, enabled: true, fetched: true, sameGeneration: true, put: true, putError: null,
    firstRead: true, rotated: true, stale: false, staleError: "Source authorization changed",
    isolated: true, secondRead: false, cleared: true,
  });
});

test("reads the declared relative source only after explicit expansion", async ({ context, extensionId }) => {
  const worker = context.serviceWorkers()[0];
  await worker.evaluate(() => {
    const previous = fetch;
    const state = globalThis as typeof globalThis & { requestedModules: string[] };
    state.requestedModules = [];
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.origin === "https://api.github.com" && url.pathname === "/repos/example/focus") return Response.json({ private: false, default_branch: "main" });
      if (url.origin === "https://raw.githubusercontent.com" && url.pathname.endsWith("/src/helper.ts")) {
        state.requestedModules.push(url.pathname);
        return new Response("export function helper() { return 42; }");
      }
      return previous(input, init);
    };
  });
  const revision = "a".repeat(40);
  const fileUrl = `https://github.com/example/focus/blob/${revision}/src/main.ts`;
  await context.route("https://github.com/example/focus/blob/**", (route) => route.fulfill({
    contentType: "text/html", body: '<div class="react-code-lines"><div data-line-number="1" class="react-file-line">' +
      (route.request().url().includes("helper.ts") ? "export function helper() { return 42; }" :
        'import { helper } from "./helper.ts";</div><div data-line-number="2" class="react-file-line">function run() { return helper(); }') +
      '</div></div>',
  }));
  const page = await context.newPage();
  await page.goto(fileUrl);
  await selectToken(page, 2, "run");
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await expect(panel.locator(".object-head h2")).toHaveText("run");
  await panel.getByRole("radio", { name: "Block", exact: true }).click();
  await expect(panel.locator(".learning-view[data-scale=block]")).toContainText("helper");
  await selectToken(page, 1, "helper");
  const open = panel.getByRole("button", { name: "Open imported source" });
  await expect(open).toBeVisible();
  const reads = () => worker.evaluate(() => (globalThis as typeof globalThis & { requestedModules: string[] }).requestedModules);
  expect(await reads()).toEqual([]);
  await open.click();
  await expect.poll(reads).toEqual([`/example/focus/${revision}/src/helper.ts`]);
  await expect.poll(() => context.pages().some((tab) => tab.url().includes("/src/helper.ts"))).toBe(true);
});

test("a failed local session is visible without starting analysis", async ({ context, extensionId }) => {
  await context.serviceWorkers()[0].evaluate(() => chrome.storage.local.set({ language: "zh" }));
  const panel = await context.newPage();
  await installProbe(panel);
  await panel.addInitScript(() => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = ((message: { type: string }) => message.type === "auth/status"
      ? Promise.resolve({ ok: false, error: { code: "internal", message: "Session initialization failed" } })
      : send(message)) as typeof chrome.runtime.sendMessage;
  });
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await expect(panel.getByRole("alert")).toContainText("无法启动本地会话");
  await expect(panel.getByRole("alert")).toBeInViewport();
  expect(await panel.evaluate(() => window.focusProbe.peakWorkers)).toBe(0);
});
