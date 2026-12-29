// SPDX-License-Identifier: MPL-2.0
// Open the shipped static files with JavaScript disabled. Never visit remote links.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { chromium } = createRequire(resolve("apps/desktop/package.json"))("playwright");
const product = JSON.parse(await readFile("apps/desktop/package.json", "utf8")).version;
const version = product.includes("-") ? "1.4.1" : product;
const assets = ["SHA256SUMS", "asset-manifest.json", "dependencies.spdx.json", "build-provenance.json",
  `Glyphibe-${version}-licenses.zip`, `Glyphibe-${version}-chrome-extension.zip`,
  `Glyphibe_${version}_x64-setup.exe`, `Glyphibe-${version}-windows-x64-portable.zip`, `Glyphibe-${version}-windows-x64-cli.zip`];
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
        assert.deepEqual(urls.map(url => url.split("/").at(-1)).sort(), [...assets].sort());
        assert.equal(await page.locator("a[href$='/ROADMAP.md']").count(), 1);
        assert.ok(await page.locator(`a[href$='/releases/tag/v${version}']`).count());
        reference ??= urls;
        assert.deepEqual(urls, reference);
        for (const url of urls) {
          assert.ok(url.startsWith(`https://github.com/styayur/glyphibe/releases/download/v${version}/`));
          if (process.argv[3]) await readFile(resolve(process.argv[3], url.split("/").at(-1)));
        }
        assert.deepEqual(external, []);
        if (output) await page.screenshot({ fullPage: true, path: resolve(output, file + "-" + width + "-" + colorScheme + ".png") });
        console.log(lang, width, colorScheme, urls.length);
        const original = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
        await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
        assert.equal(await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize)), original * 2);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.locator("nav a[lang]").click();
        assert.equal(await page.locator("html").getAttribute("lang"), lang === "en" ? "zh-CN" : "en");
        assert.deepEqual(external, []);
        await page.close();
      }
    }
  }
} finally { await browser.close(); }
