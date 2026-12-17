// SPDX-License-Identifier: MPL-2.0
// Compare two local production builds with the same source-derived graph.
import { chromium } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { preview } from "vite";

const [before, after, graph] = process.argv.slice(2);
if (!before || !after || !graph) throw Error("Expected two dist directories and a graph JSON file");
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const servers = [];
try {
  for (const root of [before, after]) {
    servers.push(await preview({
      configFile: false, root: resolve(root), build: { outDir: "." },
      preview: { host: "127.0.0.1", port: 0 }, logLevel: "error",
    }));
  }
  const rows = [];
  for (let pair = 0; pair < 20; pair++) {
    for (const index of pair % 2 ? [1, 0] : [0, 1]) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.addInitScript(() => {
        const observer = new MutationObserver(() => {
          if (document.querySelector(".welcome .primary")) {
            window.welcome = performance.now();
            observer.disconnect();
          }
        });
        observer.observe(document, { childList: true, subtree: true });
        document.addEventListener("change", event => {
          if (event.target.type !== "file") return;
          const start = performance.now();
          const observer = new MutationObserver(() => {
            if (document.querySelector('[data-testid="sigma-canvas"] canvas')) {
              window.canvas = performance.now() - start;
              observer.disconnect();
            }
          });
          observer.observe(document, { childList: true, subtree: true });
        }, true);
      });
      await page.goto(servers[index].resolvedUrls.local[0]);
      await page.locator(".welcome .primary").waitFor();
      const jsBytes = await page.evaluate(() => performance.getEntriesByType("resource")
        .filter(resource => resource.name.endsWith(".js"))
        .reduce((total, resource) => total + resource.decodedBodySize, 0));
      await page.getByLabel("Import graph JSON").setInputFiles(graph);
      await page.waitForFunction(() => window.canvas > 0);
      const timing = await page.evaluate(() => ({ welcome: window.welcome, canvas: window.canvas }));
      if (errors.length || !jsBytes || !Number.isFinite(timing.welcome)) throw Error(JSON.stringify(errors));
      rows.push({ pair, build: index ? "after" : "before", jsBytes, ...timing });
      await page.close();
    }
  }
  console.log(JSON.stringify({
    browser: browser.version(), graphSha256: createHash("sha256").update(await readFile(graph)).digest("hex"),
    unit: "ms to DOM insertion", rows,
  }, null, 2));
} finally {
  await browser.close();
  for (const server of servers) await server.close();
}
