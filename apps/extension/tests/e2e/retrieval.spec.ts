// SPDX-License-Identifier: MPL-2.0
import { writeFile } from "node:fs/promises";
import { expect, test } from "./fixtures";

test("measures a fresh public GitHub source read and streaming decode", async ({ context, extensionId }, info) => {
  test.skip(process.env.GLYPHIBE_NETWORK_PERF !== "1", "Requires GitHub public API quota");
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  const reading = await panel.evaluate(async () => {
    const path = "crates/glyphibe-learning/src/lib.rs";
    const commit = "a1b29906eb982469aece24e00ffbfce087b1758b";
    const started = performance.now();
    const result = await chrome.runtime.sendMessage({ type: "source/fetch", scope: "file", context: {
      kind: "file", owner: "styayur", repo: "glyphibe", path, commit, ref: null, source: null, language: "rust",
      url: `https://github.com/styayur/glyphibe/blob/${commit}/${path}`, privateView: false, signedIn: null,
      startLine: null, endLine: null, discoveredAt: Date.now(),
    } });
    if (!result.ok) throw new Error(result.error.message);
    return { path, commit, retrievalMs: performance.now() - started, sourceBytes: result.data.coverage.sourceBytes,
      decodeMs: result.data.coverage.decodeMs, visibleOnly: result.data.visibleOnly };
  });
  expect(reading.visibleOnly).toBe(false);
  expect(reading.sourceBytes).toBeGreaterThan(0);
  expect(reading.decodeMs).toBeGreaterThanOrEqual(0);
  await writeFile(info.outputPath("network.json"), JSON.stringify(reading, null, 2));
});
