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
  const save = vi.fn(async (_value: unknown) => {});
  const scan = vi.fn(() => successfulRequest([]));
  vi.stubGlobal("chrome", {
    runtime: { id, onMessage: { addListener: (listener: Listener) => { receive = listener; } }, onConnect: { addListener: vi.fn() } },
    tabs: { onRemoved: { addListener: vi.fn() } },
    sidePanel: { setPanelBehavior: async () => {} },
    storage: {
      local: { set: save, get: async () => ({ settings: { persistentCache: true } }) },
      session: {
        setAccessLevel: async () => {},
        get: async () => {
          readingSession.release();
          await releaseSession.promise;
          return { token: "fixture-restored" };
        },
        remove: async (key: string) => { expect(key).toBe("token"); events.push("cleared"); },
        set: async () => {
          pendingWrite?.started();
          await pendingWrite?.resume;
          events.push("saved");
        },
      },
    },
  });
  const store = { getAll: scan };
  vi.stubGlobal("indexedDB", { open: () => successfulRequest({ transaction: () => ({ objectStore: () => store }) }) });
  vi.stubGlobal("fetch", async (_url: string, options: RequestInit) => {
    const restored = new Headers(options.headers).get("Authorization") === "Bearer fixture-restored";
    events.push(restored ? "restore" : "replace");
    return Response.json({ login: "fixture" }, { headers: { "x-oauth-scopes": restored ? "old" : "new" } });
  });

  await import("../src/background/background");
  await readingSession.promise;
  return { send, releaseSession, events, save, scan };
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
  await Promise.all([enabling, disabling]);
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
  vi.stubGlobal("indexedDB", { open: () => successfulRequest({ transaction: () => tx }) });
  expect(await send({ type: "cache/delete", key: "synthetic" })).toMatchObject({ ok: false });
});
