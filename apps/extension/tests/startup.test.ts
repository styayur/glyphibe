// SPDX-License-Identifier: MPL-2.0
import { afterEach, expect, it, vi } from "vitest";
import type { AuthStatus, PanelRequest } from "../src/shared/protocol";

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

function request<T>(result: T) {
  const op = { result, onsuccess: () => {} };
  queueMicrotask(() => op.onsuccess());
  return op;
}

async function coldWorker() {
  const id = "fixture";
  const sender = { id, url: `chrome-extension://${id}/sidepanel.html` };
  type Reply = { ok: boolean; data: { status: AuthStatus } };
  type Listener = (request: PanelRequest, source: typeof sender, respond: (reply: Reply) => void) => boolean;
  let receive!: Listener;
  function send(message: PanelRequest) {
    return new Promise<Reply>((resolve) => { receive(message, sender, resolve); });
  }
  function area(initial: Record<string, unknown>) {
    return {
      initial, setAccessLevel: vi.fn(async () => {}),
      get: vi.fn(async () => ({ ...initial })), set: vi.fn(async (_value: object) => {}),
      remove: vi.fn(async (keys: string[]) => { for (const key of keys) delete initial[key]; }),
    };
  }
  const session = area({ token: "legacy" });
  const local = area({ settings: { persistentCache: true } });
  vi.stubGlobal("chrome", {
    runtime: { id, onMessage: { addListener: (listener: Listener) => { receive = listener; } }, onConnect: { addListener: vi.fn() } },
    tabs: { onRemoved: { addListener: vi.fn() } },
    sidePanel: { setPanelBehavior: async () => {} },
    storage: { session, local },
  });
  const rows = new Map<string, { key: string }>();
  const bodies = new Map<string, { key: string }>();
  const scan = vi.fn(() => request([...rows.values()]));
  const del = vi.fn((table: typeof rows, key: string) => { table.delete(key); });
  let abortCommit = false;
  function transaction() {
    let aborted = false;
    const tx = {
      oncomplete: () => {}, onabort: () => {}, abort: () => { aborted = true; },
      objectStore(name: string) {
        const table = name === "entries" ? rows : bodies;
        return {
          getAll: scan, getAllKeys: () => request([...table.keys()]),
          get: (key: string) => request(table.get(key)),
          put: (row: { key: string }) => table.set(row.key, row),
          delete: (key: string) => del(table, key),
        };
      },
    };
    queueMicrotask(() => queueMicrotask(() => aborted || abortCommit ? tx.onabort() : tx.oncomplete()));
    return tx;
  }
  vi.stubGlobal("indexedDB", { open: () => request({ close: vi.fn(), transaction }) });
  const fetch = vi.fn(async (_url: string, _options: RequestInit) => Response.json({ login: "fixture" }));
  vi.stubGlobal("fetch", fetch);
  const status = async () => (await send({ type: "auth/status" })).data.status;
  async function restart() {
    vi.resetModules();
    await import("../src/background/background");
    await vi.waitFor(async () => expect(Object.values((await status()).cleanup)).not.toContain("pending"), { interval: 1 });
    return status();
  }
  const grant = (token = "synthetic") => send({ type: "auth/set", token });
  const forget = () => send({ type: "auth/clear" });
  const toggle = (enabled: boolean) => send({ type: "settings/persistentCache", enabled });
  const identity = { owner: "sample", repo: "private", revision: "abc", scope: "repo" as const, path: null, contentHash: "stub" };
  const put = (sourceGeneration: string) => send({ type: "cache/put", identity, visibility: "private",
    value: { bundle: { repository: "sample/private", revision: "abc", private: true, visibleOnly: false,
      sourceGeneration, files: [{ path: "a.py", source: "a = 1" }] } } });
  const get = () => send({ type: "cache/get", identity, visibility: "private" });
  await restart();
  return { send, grant, forget, toggle, status, session, local, restart, fetch, scan, put, get, rows, bodies, del,
    abort: () => { abortCommit = true; }, untrusted: (url: string) => receive({ type: "auth/clear" }, { id, url }, vi.fn()) };
}

it("starts anonymous, never reads legacy grants and never stores a replacement", async () => {
  const w = await coldWorker();
  expect(w.fetch).not.toHaveBeenCalled();
  expect(w.session.initial).toEqual({});
  expect(w.local.initial).toEqual({});
  const auth = (await w.grant()).data.status;
  expect(auth.tokenSession).toBe(true);
  expect((await w.toggle(true)).ok).toBe(true);
  const reset = await w.restart();
  expect(reset).toMatchObject({ tokenSession: false, persistentCache: false });
  expect(reset.sourceGeneration).not.toBe(auth.sourceGeneration);
  expect(w.fetch).toHaveBeenCalledTimes(1);
  for (const area of [w.local, w.session]) {
    expect(area.get).not.toHaveBeenCalled();
    expect(area.set).not.toHaveBeenCalled();
  }
});

it("Forget supersedes validation even if the transport ignores cancellation", async () => {
  const w = await coldWorker();
  const started = deferred(), resume = deferred();
  w.fetch.mockImplementationOnce(async () => {
    started.release();
    await resume.promise;
    return Response.json({ login: "synthetic" });
  });
  const pending = w.grant();
  await started.promise;
  expect((await w.forget()).ok).toBe(true);
  expect(w.fetch.mock.calls[0][1].signal?.aborted).toBe(true);
  resume.release();
  expect((await pending).ok).toBe(false);
  expect((await w.status()).tokenSession).toBe(false);
});

it("denies immediately during cleanup and never commits a superseded replacement", async () => {
  const w = await coldWorker();
  await w.grant();
  const started = deferred(), resume = deferred();
  w.session.remove.mockImplementationOnce(async () => { started.release(); await resume.promise; });
  const replacement = w.grant("other");
  await started.promise;
  const clear = w.forget();
  expect(await w.status()).toMatchObject({ mode: "anonymous", cleanup: { legacyToken: "pending" } });
  resume.release();
  expect((await replacement).ok).toBe(false);
  expect((await clear).ok).toBe(true);
  expect(w.fetch).toHaveBeenCalledTimes(1);
});

it.each(["session", "local"] as const)("keeps working without writing %s and reports deletion failures", async name => {
  const w = await coldWorker();
  const area = w[name];
  area.set.mockRejectedValue(new Error("no writes"));
  expect((await w.grant()).ok).toBe(true);
  expect((await w.toggle(true)).ok).toBe(true);
  expect(area.set).not.toHaveBeenCalled();
  area.remove.mockRejectedValueOnce(new Error("no deletes"));
  expect((await w.forget()).ok).toBe(false);
  expect(await w.status()).toMatchObject({ tokenSession: false, persistentCache: false, cleanup: {
    legacyToken: name === "session" ? "failed" : "complete",
    legacyPreference: name === "local" ? "failed" : "complete", privateCache: "complete",
  } });
  expect((await w.forget()).ok).toBe(true);
  expect((await w.restart()).tokenSession).toBe(false);
});

it("never restores after total storage refusal, restart while broken and restart after recovery", async () => {
  const w = await coldWorker();
  await w.grant();
  await w.toggle(true);
  w.session.initial.token = "legacy";
  w.local.initial.settings = { persistentCache: true };
  const error = new Error("read only");
  for (const area of [w.session, w.local]) {
    area.set.mockRejectedValue(error);
    area.remove.mockRejectedValue(error);
  }
  w.scan.mockImplementation(() => { throw error; });
  expect((await w.forget()).ok).toBe(false);
  expect(w.session.initial.token).toBe("legacy");
  expect(await w.restart()).toMatchObject({ tokenSession: false, retryForget: true, persistentCache: false, retryDisable: true,
    cleanup: { legacyToken: "failed", legacyPreference: "failed", privateCache: "failed" } });
  expect((await w.grant()).ok).toBe(false);
  for (const area of [w.session, w.local]) { area.set.mockReset(); area.remove.mockReset(); }
  w.scan.mockReset();
  expect(await w.restart()).toMatchObject({ tokenSession: false, retryForget: false, persistentCache: false, retryDisable: false });
  expect(w.fetch).toHaveBeenCalledTimes(1);
  expect(w.session.initial).not.toHaveProperty("token");
  expect(w.local.initial).not.toHaveProperty("settings");
});

it.each(["forget", "disable", "switch"] as const)("rejects pending opt-in on %s", async change => {
  const w = await coldWorker();
  await w.grant();
  const started = deferred(), finish = deferred();
  w.local.remove.mockImplementationOnce(async () => { started.release(); await finish.promise; });
  const enabling = w.toggle(true);
  await started.promise;
  expect((await w.status()).persistentCache).toBe(false);
  const revoke = change === "forget" ? w.forget() : change === "switch" ? w.grant("other") : w.toggle(false);
  finish.release();
  expect((await enabling).ok).toBe(false);
  expect((await revoke).ok).toBe(true);
  expect((await w.status()).persistentCache).toBe(false);
});

it.each([true, false])("hides replayed rows through failed cleanup, fresh consent and restart (legacy denial %s)", async blocked => {
  const w = await coldWorker();
  w.session.initial.cacheBlocked = blocked;
  const first = (await w.grant()).data.status.sourceGeneration;
  await w.toggle(true);
  expect(await w.put(first)).toMatchObject({ data: { stored: true } });
  expect(await w.get()).toMatchObject({ data: { value: { bundle: { private: true } } } });
  const [row] = w.rows.entries(), [body] = w.bodies.entries();
  expect(row[1]).not.toHaveProperty("value");
  w.del.mockImplementation(() => { throw new Error("no delete"); });
  expect((await w.toggle(false)).ok).toBe(false);
  expect((await w.toggle(true)).ok).toBe(false);
  expect((await w.forget()).ok).toBe(false);
  expect((await w.grant()).ok).toBe(false);
  expect(await w.restart()).toMatchObject({ tokenSession: false, retryForget: true, retryDisable: true });
  const hidden = async () => {
    expect(await w.get()).toMatchObject({ data: { value: null } });
    expect(await w.send({ type: "cache/list" })).toMatchObject({ data: { entries: [] } });
  };
  await hidden();
  w.del.mockReset();
  expect((await w.grant()).ok).toBe(true);
  expect((await w.toggle(true)).ok).toBe(true);
  expect(w.rows.size + w.bodies.size).toBe(0);
  w.rows.set(...row);
  w.bodies.set(...body);
  await hidden();
  expect((await w.put(first)).ok).toBe(false);
  expect((await w.put((await w.status()).sourceGeneration)).ok).toBe(true);
  expect((await w.restart()).persistentCache).toBe(false);
  await hidden();
});

it("reports transaction abort after a successful request and blocks a new grant", async () => {
  const w = await coldWorker();
  w.abort();
  expect((await w.send({ type: "cache/delete", key: "synthetic" })).ok).toBe(false);
  expect((await w.grant()).ok).toBe(false);
  expect((await w.status()).cleanup.privateCache).toBe("failed");
});

it("does not leak validation errors and rejects non-panel senders", async () => {
  const w = await coldWorker();
  w.fetch.mockRejectedValueOnce(new Error("private-input"));
  expect(JSON.stringify(await w.grant("private-input"))).not.toContain("private-input");
  await w.grant();
  for (const url of ["https://github.com/a/b", "chrome-extension://fixture/other.html", "https://other.invalid"]) {
    expect(w.untrusted(url)).toBe(false);
  }
  expect((await w.status()).tokenSession).toBe(true);
});

it.each([401, 403, 404, 429])("does not serve a cached private body after HTTP %i", async code => {
  const w = await coldWorker();
  const generation = (await w.grant()).data.status.sourceGeneration;
  await w.toggle(true);
  await w.put(generation);
  w.fetch.mockResolvedValueOnce(new Response(null, { status: code }));
  expect((await w.get()).ok).toBe(false);
  if (code === 401) {
    expect((await w.status()).tokenSession).toBe(false);
    expect(w.rows.size + w.bodies.size).toBe(0);
  }
});
