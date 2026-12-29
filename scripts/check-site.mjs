// SPDX-License-Identifier: MPL-2.0
// Open the shipped static files with JavaScript disabled. Never visit remote links.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { chromium } = createRequire(resolve("apps/desktop/package.json"))("playwright");
const browser = await chromium.launch({ headless: true });
const output = process.argv[2];
if (output) await mkdir(output, { recursive: true });
try {
  let reference;
  for (const [file, lang] of [["index", "en"], ["zh", "zh-CN"]]) {
    for (const width of [320, 1200]) {
      for (const colorScheme of ["light", "dark"]) {
        const page = await browser.newPage({ javaScriptEnabled: false, colorScheme, viewport: { width, height: 840 } });
        const external = [];
        page.on("request", request => { if (request.url().startsWith("http")) external.push(request.url()); });
        await page.goto(pathToFileURL(resolve("website", file + ".html")).href);
        assert.equal(await page.locator("html").getAttribute("lang"), lang);
        assert.equal(await page.locator("h1").count(), 1);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.keyboard.press("Tab");
        assert.equal(await page.locator(":focus").getAttribute("href"), "#downloads");
        const urls = await page.locator("a[href*='/releases/download/']").evaluateAll(nodes => nodes.map(n => n.href));
        assert.equal(new Set(urls).size, 8);
        reference ??= urls;
        assert.deepEqual(urls, reference);
        for (const url of urls) {
          assert.ok(url.startsWith("https://github.com/styayur/glyphibe/releases/download/v1.4.1/"));
          if (process.argv[3]) await readFile(resolve(process.argv[3], url.split("/").at(-1)));
        }
        assert.deepEqual(external, []);
        if (output) await page.screenshot({ fullPage: true, path: resolve(output, file + "-" + width + "-" + colorScheme + ".png") });
        console.log(lang, width, colorScheme, urls.length);
        await page.close();
      }
    }
  }
} finally { await browser.close(); }
