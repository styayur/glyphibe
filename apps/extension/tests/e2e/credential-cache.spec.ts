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
