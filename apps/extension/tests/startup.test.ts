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

it("restores a cold worker's session before applying an incoming credential change", async () => {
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
  vi.stubGlobal("chrome", {
    runtime: { id, onMessage: { addListener: (listener: Listener) => { receive = listener; } }, onConnect: { addListener: vi.fn() } },
    tabs: { onRemoved: { addListener: vi.fn() } },
    sidePanel: { setPanelBehavior: async () => {} },
    storage: {
      local: { get: async () => ({ settings: { persistentCache: true } }) },
      session: {
        setAccessLevel: async () => {},
        get: async () => {
          readingSession.release();
          await releaseSession.promise;
          return { token: "fixture-restored" };
        },
        remove: async (key: string) => { expect(key).toBe("token"); events.push("cleared"); },
        set: async () => { events.push("saved"); },
      },
    },
  });
  const store = { getAll: () => successfulRequest([]) };
  vi.stubGlobal("indexedDB", { open: () => successfulRequest({ transaction: () => ({ objectStore: () => store }) }) });
  vi.stubGlobal("fetch", async (_url: string, options: RequestInit) => {
    const restored = new Headers(options.headers).get("Authorization") === "Bearer fixture-restored";
    events.push(restored ? "restore" : "replace");
    return Response.json({ login: "fixture" }, { headers: { "x-oauth-scopes": restored ? "old" : "new" } });
  });

  await import("../src/background/background");
  await readingSession.promise;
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
