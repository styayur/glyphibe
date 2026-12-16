// SPDX-License-Identifier: MPL-2.0
// Local public fixture. Measure only the panel renderer. Never log source.
import { chromium } from "playwright";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const url = "https://github.com/example/fixture/blob/main/main.py";
const source = await readFile(fileURLToPath(new URL("../../../tests/fixtures/python/main.py", import.meta.url)), "utf8");
const body = '<div class="react-code-lines">' + source.trimEnd().split(/\r?\n/).map((row, i) =>
  '<div class="react-file-line" data-line-number="' + (i + 1) + '">' +
  row.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;") + "</div>").join("") + "</div>";

async function profile(directory) {
  const root = resolve(directory);
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true, viewport: { width: 360, height: 855 },
    args: ["--disable-extensions-except=" + root, "--load-extension=" + root, "--enable-precise-memory-info"],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
    const page = await context.newPage();
    await page.route(url, (route) => route.fulfill({ contentType: "text/html", body }));
    await page.goto(url + "#L4");
    const samples = [];
    for (let iteration = 0; iteration < 6; iteration++) {
      await worker.evaluate(() => chrome.storage.local.set({ language: "en", depth: 1 }));
      const panel = await context.newPage();
      const cdp = await context.newCDPSession(panel);
      const sample = {};
      const measure = async (label) => {
        await panel.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        sample[label] = (await cdp.send("Runtime.getHeapUsage")).usedSize;
      };
      await panel.goto("chrome-extension://" + new URL(worker.url()).host + "/sidepanel.html");
      await panel.locator(".lead").waitFor();
      await measure("first");
      for (const [index, name] of [[2, "block"], [3, "file"], [4, "architecture"]]) {
        await panel.locator(".scale-strip button").nth(index).click();
        await panel.locator('[data-scale="' + name + '"] .lead').waitFor();
        await measure(name);
      }
      await cdp.send("HeapProfiler.collectGarbage");
      await measure("retained");
      samples.push(sample);
      await cdp.detach();
      await panel.close();
    }
    return { browser: context.browser()?.version(), wasmSHA256: createHash("sha256").update(await readFile(resolve(root, "kernel.wasm"))).digest("hex"), samples };
  } finally { await context.close(); }
}
if (process.argv.length !== 4) throw Error("Pass unpacked Lucidity and Spectrum directories");
console.log(JSON.stringify({ lucidity: await profile(process.argv[2]), spectrum: await profile(process.argv[3]) }, null, 2));

