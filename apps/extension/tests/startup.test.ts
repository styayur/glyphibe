// SPDX-License-Identifier: MPL-2.0
import { afterEach, expect, it, vi } from "vitest";
import type { AuthStatus, PanelRequest } from "../src/shared/protocol";

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

// Only an empty getAll is needed for the private cache purge on account change.
function successfulRequest<T>(result: T) {
  const request = { result, onsuccess: () => {} };
  queueMicrotask(() => request.onsuccess());
  return request;
}

async function coldWorker(pendingWrite?: { started: () => void; resume: Promise<void> }) {
  const readingSession = deferred();
  const releaseSession = deferred();
  const id = "fixture";
  const sender = { id, url: `chrome-extension://${id}/sidepanel.html` };
  type ResponseMessage = { ok: boolean; data: { status: AuthStatus } };
  type Listener = (request: PanelRequest, source: typeof sender, respond: (reply: ResponseMessage) => void) => boolean;
  let receive!: Listener;
  function send(request: PanelRequest) {
    return new Promise<ResponseMessage>((resolve) => { receive(request, sender, resolve); });
  }

  const events: string[] = [];
  const local: Record<string, unknown> = { settings: { persistentCache: true } };
  const session: Record<string, unknown> = { token: "fixture-restored" };
  const save = vi.fn(async (value: object) => { Object.assign(local, value); });
  const remove = vi.fn(async (key: string) => {
    expect(key).toBe("token");
    delete session[key];
    events.push("cleared");
  });
  const removeLocal = vi.fn(async (key: string) => { delete local[key]; });
  const scan = vi.fn(() => successfulRequest([]));
  vi.stubGlobal("chrome", {
    runtime: { id, onMessage: { addListener: (listener: Listener) => { receive = listener; } }, onConnect: { addListener: vi.fn() } },
    tabs: { onRemoved: { addListener: vi.fn() } },
    sidePanel: { setPanelBehavior: async () => {} },
    storage: {
      local: { set: save, get: async () => ({ ...local }), remove: removeLocal },
      session: {
        setAccessLevel: async () => {},
        get: async () => {
          readingSession.release();
          await releaseSession.promise;
          return { ...session };
        },
        remove,
        set: async (value: object) => {
          Object.assign(session, value);
          if (!("token" in value)) return;
          pendingWrite?.started();
          await pendingWrite?.resume;
          events.push("saved");
        },
      },
    },
  });
  vi.stubGlobal("indexedDB", { open: () => successfulRequest({ close: vi.fn(), transaction: () => {
    const tx = { oncomplete: () => {}, abort: vi.fn(), objectStore: () => ({ getAll: scan }) };
    queueMicrotask(() => queueMicrotask(() => tx.oncomplete()));
    return tx;
  } }) });
  vi.stubGlobal("fetch", async (_url: string, options: RequestInit) => {
    const restored = new Headers(options.headers).get("Authorization") === "Bearer fixture-restored";
    events.push(restored ? "restore" : "replace");
    return Response.json({ login: "fixture" }, { headers: { "x-oauth-scopes": restored ? "old" : "new" } });
  });

  await import("../src/background/background");
  await readingSession.promise;
  async function restart() {
    vi.resetModules();
    await import("../src/background/background");
    return send({ type: "auth/status" });
  }
  return { send, releaseSession, events, save, scan, restart, remove, session, local, removeLocal };
}

it("restores a cold worker's session before applying an incoming credential change", async () => {
  const { send, releaseSession, events } = await coldWorker();
  // The listener must already be registered while Chrome storage is pending.
  const initial = send({ type: "auth/status" });
  const change = send({ type: "auth/set", token: "fixture-new" });
  releaseSession.release();
  const [restored, reply] = await Promise.all([initial, change]);
  expect(restored).toMatchObject({ ok: true, data: { status: { tokenSession: true, scopes: ["old"] } } });
  expect(reply).toMatchObject({ ok: true, data: { status: { tokenSession: true, scopes: ["new"] } } });
  expect(reply.data.status.sourceGeneration).not.toBe(restored.data.status.sourceGeneration);
  const current = await send({ type: "auth/status" });
  expect(current.data.status.sourceGeneration).toBe(reply.data.status.sourceGeneration);
  expect(events).toEqual(["restore", "replace", "cleared", "saved"]);
});

it("forget supersedes a replacement already waiting for durable storage", async () => {
  const writing = deferred();
  const resume = deferred();
  const { send, releaseSession } = await coldWorker({ started: writing.release, resume: resume.promise });
  releaseSession.release();
  const replacing = send({ type: "auth/set", token: "fixture-replacement" });
  await writing.promise;
  const clearing = send({ type: "auth/clear" });
  // Wait for the listener to observe the newer intent while set() is pending.
  await send({ type: "auth/status" });
  resume.release();
  expect(await replacing).toMatchObject({ ok: false });
  expect(await clearing).toMatchObject({ ok: true, data: { status: { tokenSession: false } } });
  expect(await send({ type: "auth/status" })).toMatchObject({ data: { status: { tokenSession: false } } });
});

it("keeps persistence off when saving consent fails and purges even on failed revocation", async () => {
  const { send, releaseSession, save, scan } = await coldWorker();
  releaseSession.release();
  save.mockRejectedValue(new Error("storage unavailable"));
  const toggle = (enabled: boolean) => send({ type: "settings/persistentCache", enabled });
  expect(await toggle(false)).toMatchObject({ ok: false });
  expect(scan).toHaveBeenCalledTimes(1);
  expect(await toggle(true)).toMatchObject({ ok: false });
  expect((await send({ type: "auth/status" })).data.status.persistentCache).toBe(false);
});

it("queues revocation behind a pending opt-in without exposing uncommitted consent", async () => {
  const { send, releaseSession, save, scan } = await coldWorker();
  releaseSession.release();
  const toggle = (enabled: boolean) => send({ type: "settings/persistentCache", enabled });
  await toggle(false);
  const started = deferred();
  const finish = deferred();
  save.mockImplementationOnce(async () => { started.release(); await finish.promise; });
  const enabling = toggle(true);
  await started.promise;
  expect((await send({ type: "auth/status" })).data.status.persistentCache).toBe(false);
  const disabling = toggle(false);
  finish.release();
  const [superseded, revoked] = await Promise.all([enabling, disabling]);
  expect(superseded.ok).toBe(false);
  expect(revoked.ok).toBe(true);
  expect((await send({ type: "auth/status" })).data.status.persistentCache).toBe(false);
  expect(scan).toHaveBeenCalledTimes(3); // disable, pre-enable cleanup, disable
});

it("refuses renewed consent or a new session while private cleanup keeps failing", async () => {
  const { send, releaseSession, scan } = await coldWorker();
  releaseSession.release();
  await send({ type: "auth/status" });
  scan.mockImplementation(() => { throw new Error("database unavailable"); });
  const toggle = (enabled: boolean) => send({ type: "settings/persistentCache", enabled });
  expect(await toggle(false)).toMatchObject({ ok: false });
  expect(await toggle(true)).toMatchObject({ ok: false });
  expect(await send({ type: "auth/clear" })).toMatchObject({ ok: false });
  expect(await send({ type: "auth/set", token: "fixture-new" })).toMatchObject({ ok: false });
  expect((await send({ type: "auth/status" })).data.status).toMatchObject({ persistentCache: false, tokenSession: false });
  scan.mockImplementation(() => successfulRequest([]));
  expect(await toggle(true)).toMatchObject({ ok: true });
  expect(await send({ type: "auth/set", token: "fixture-new" })).toMatchObject({ ok: true });
});

it("reports transaction abort even after the delete request succeeds", async () => {
  const { send, releaseSession } = await coldWorker();
  releaseSession.release();
  const tx = {
    error: new Error("aborted"), onabort: () => {},
    objectStore: () => ({ delete: () => {
      const request = successfulRequest(undefined);
      queueMicrotask(() => tx.onabort());
      return request;
    } }),
  };
  vi.stubGlobal("indexedDB", { open: () => successfulRequest({ close: vi.fn(), transaction: () => tx }) });
  expect(await send({ type: "cache/delete", key: "synthetic" })).toMatchObject({ ok: false });
});

it("never validates a retained token after Forget and database deletion both fail across worker restart", async () => {
  const { send, releaseSession, remove, scan, restart, events, session } = await coldWorker();
  releaseSession.release();
  await send({ type: "auth/status" });
  remove.mockRejectedValue(new Error("session read-only"));
  scan.mockImplementation(() => { throw new Error("database unavailable"); });
  expect(await send({ type: "auth/clear" })).toMatchObject({ ok: false });
  expect(session.token).toBe("fixture-restored");
  expect(await restart()).toMatchObject({ ok: true, data: { status: { tokenSession: false, retryForget: true } } });
  expect(events).toEqual(["restore"]);
  expect(await send({ type: "auth/set", token: "fixture-new" })).toMatchObject({ ok: false });
  scan.mockImplementation(() => successfulRequest([]));
  remove.mockImplementation(async () => { delete session.token; });
  expect(await send({ type: "auth/clear" })).toMatchObject({ ok: true });
  expect(session.token).toBeUndefined();
  expect(await restart()).toMatchObject({ data: { status: { tokenSession: false } } });
  expect(await send({ type: "auth/set", token: "fixture-new" })).toMatchObject({ ok: true });
  expect(await restart()).toMatchObject({ data: { status: { tokenSession: true, scopes: ["new"] } } });
});

it("overrides a stale enabled preference after local storage and database failures across worker restart", async () => {
  const { send, releaseSession, save, removeLocal, local, scan, restart } = await coldWorker();
  releaseSession.release();
  await send({ type: "auth/status" });
  save.mockRejectedValue(new Error("local read-only"));
  removeLocal.mockRejectedValue(new Error("local read-only"));
  scan.mockImplementation(() => { throw new Error("database unavailable"); });
  const toggle = (enabled: boolean) => send({ type: "settings/persistentCache", enabled });
  expect(await toggle(false)).toMatchObject({ ok: false });
  expect(local.settings).toEqual({ persistentCache: true });
  expect(await restart()).toMatchObject({ ok: true, data: { status: {
    tokenSession: true, persistentCache: false, retryDisable: true,
  } } });
  expect(await toggle(true)).toMatchObject({ ok: false });
  save.mockImplementation(async (value) => { Object.assign(local, value); });
  scan.mockImplementation(() => successfulRequest([]));
  expect(await toggle(false)).toMatchObject({ ok: true });
  expect(await restart()).toMatchObject({ data: { status: { persistentCache: false } } });
  expect(await toggle(true)).toMatchObject({ ok: true });
  expect(await restart()).toMatchObject({ data: { status: { persistentCache: true } } });
});

it("overwrites a retained credential if the local denial and session removal both fail", async () => {
  const { send, releaseSession, save, remove, restart, session, events } = await coldWorker();
  releaseSession.release();
  await send({ type: "auth/status" });
  save.mockRejectedValue(new Error("local read-only"));
  remove.mockRejectedValue(new Error("cannot remove"));
  expect(await send({ type: "auth/clear" })).toMatchObject({ ok: false });
  expect(session.token).toBeNull();
  expect(await restart()).toMatchObject({ data: { status: { tokenSession: false } } });
  expect(events.filter(event => event === "restore")).toHaveLength(1);
});

// Characterize the residual risk. A fresh worker cannot distinguish a
// completely unwritable profile from one where Forget was never requested.
it("reports uncertainty when no store can record revocation", async () => {
  const { send, releaseSession, save, remove, restart, scan, events } = await coldWorker();
  releaseSession.release();
  await send({ type: "auth/status" });
  save.mockRejectedValue(new Error("local read-only"));
  remove.mockRejectedValue(new Error("session read-only"));
  const failedWrites = vi.spyOn(chrome.storage.session, "set").mockRejectedValue(new Error("session read-only"));
  scan.mockImplementation(() => { throw new Error("database unavailable"); });
  expect(await send({ type: "auth/clear" })).toMatchObject({ ok: false });
  expect(await send({ type: "auth/status" })).toMatchObject({ data: { status: { tokenSession: false, retryForget: true } } });
  expect(await restart()).toMatchObject({ data: { status: { tokenSession: false, retryForget: true } } });
  expect(events).toEqual(["restore"]);
  // After storage recovers the historical all-stores-denied risk still exists.
  failedWrites.mockRestore();
  // This observation is a release risk, never evidence of successful cleanup.
  expect(await restart()).toMatchObject({ data: { status: { tokenSession: true, scopes: ["old"] } } });
  expect(events).toEqual(["restore", "restore"]);
});

it.each([true, false])("keeps a partial opt-in closed across restart and reauthorization (prior denial %s)", async (blocked) => {
  const { send, releaseSession, local, session, restart } = await coldWorker();
  releaseSession.release();
  const status = async () => (await send({ type: "auth/status" })).data.status;
  const toggle = (enabled: boolean) => send({ type: "settings/persistentCache", enabled });
  const identity = { owner: "sample", repo: "private", revision: "abc", scope: "repo" as const, path: null, contentHash: "stub" };
  const put = (sourceGeneration: string) => send({ type: "cache/put", identity, visibility: "private",
    value: { bundle: { private: true, visibleOnly: false, sourceGeneration, files: [{ path: "a.py", source: "a = 1" }] } } });
  const get = () => send({ type: "cache/get", identity, visibility: "private" });
  const rows = new Map<string, { key: string }>();
  const bodies = new Map<string, { key: string }>();
  let failDelete = false;
  function transaction() {
    const tx = {
      oncomplete: () => {},
      abort: vi.fn(),
      objectStore: (name: string) => {
        const table = name === "entries" ? rows : bodies;
        return {
        getAll: () => successfulRequest([...table.values()]),
        get: (key: string) => successfulRequest(table.get(key)),
        put: (row: { key: string }) => { table.set(row.key, row); },
        delete: (key: string) => {
          if (failDelete) throw new Error("cleanup unavailable");
          table.delete(key);
        },
      }; },
    };
    queueMicrotask(() => queueMicrotask(() => tx.oncomplete()));
    return tx;
  }
  vi.stubGlobal("indexedDB", { open: () => successfulRequest({ close: vi.fn(), transaction }) });
  const original = (await status()).sourceGeneration;
  expect(await put(original)).toMatchObject({ data: { stored: true } });
  expect(await get()).toMatchObject({ data: { value: { bundle: { private: true } } } });
  const stale = [...rows.entries()][0];
  const staleBody = [...bodies.entries()][0];
  expect(stale[1]).not.toHaveProperty("value");
  const clear = vi.spyOn(chrome.storage.session, "set");
  if (!blocked) clear.mockRejectedValueOnce(new Error("denial unavailable"));
  expect(await toggle(false)).toMatchObject({ ok: true });
  expect(session.cacheBlocked).toBe(blocked ? true : undefined);
  let committed: unknown;
  clear.mockImplementationOnce(async () => {
    committed = local.settings;
    throw new Error("session write failed");
  });
  expect(await toggle(true)).toMatchObject({ ok: false });
  expect(clear).toHaveBeenCalledWith({ cacheBlocked: false });
  expect(committed).toEqual({ persistentCache: true });
  expect((await status()).persistentCache).toBe(false);
  expect(await put((await status()).sourceGeneration)).toMatchObject({ ok: false });

  // Replay a valid same-account row and keep cleanup unavailable through restart.
  rows.set(...stale);
  bodies.set(...staleBody);
  failDelete = true;
  const hidden = async () => {
    expect(await get()).toMatchObject({ ok: true, data: { value: null } });
    expect(await send({ type: "cache/list" })).toMatchObject({ data: { entries: [] } });
  };
  await hidden();
  expect(await restart()).toMatchObject({ data: { status: { tokenSession: true, persistentCache: false } } });
  await hidden();
  expect(await toggle(true)).toMatchObject({ ok: false });
  expect(await send({ type: "auth/set", token: "fixture-restored" })).toMatchObject({ ok: true });
  await hidden();
  failDelete = false;
  expect(await toggle(true)).toMatchObject({ ok: true });
  expect(rows.size).toBe(0);
  expect(bodies.size).toBe(0);
  await hidden();
  expect(await put(original)).toMatchObject({ ok: false });
  expect(await put((await status()).sourceGeneration)).toMatchObject({ data: { stored: true } });
  expect(await restart()).toMatchObject({ data: { status: { persistentCache: true } } });
  expect(await get()).toMatchObject({ data: { value: { bundle: { private: true } } } });
});

it("denies a session write interrupted before the authorization commit", async () => {
  const writing = deferred();
  const resume = deferred();
  const { send, releaseSession, restart, local, session } = await coldWorker({ started: writing.release, resume: resume.promise });
  releaseSession.release();
  const replacement = send({ type: "auth/set", token: "fixture-new" });
  await writing.promise;
  expect(local.tokenBlocked).toBe(true);
  expect(session.token).toBe("fixture-new");
  expect(await restart()).toMatchObject({ data: { status: { tokenSession: false, retryForget: true } } });
  resume.release();
  await replacement;
});

it("requires a completed consent commit after a worker restart", async () => {
  const { send, local, restart, releaseSession } = await coldWorker();
  releaseSession.release();
  await send({ type: "auth/status" });
  local.consentPending = true;
  expect(await restart()).toMatchObject({ data: { status: { persistentCache: false, retryDisable: true } } });
  expect(await send({ type: "settings/persistentCache", enabled: true })).toMatchObject({ ok: true });
  expect(local.consentPending).toBe(false);
});
