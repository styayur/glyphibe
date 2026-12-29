// SPDX-License-Identifier: MPL-2.0
// Open the shipped static files with JavaScript disabled. Never visit remote links.
import assert from "node:assert/strict";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { chromium } = createRequire(resolve("apps/desktop/package.json"))("playwright");
const product = JSON.parse(await readFile("apps/desktop/package.json", "utf8")).version;
// Keep the approved download usable while a new source version is in review.
// Stage into a fresh directory. Never write to the checked-in site or publish.
const [output, assetsDirectory, stage] = process.argv.slice(2);
const version = stage ? product : "1.4.1";
const site = resolve(stage ?? "website");
if (stage) {
  assert.match(version, /^\d{4}\.(?:[1-9]|1[0-2])\.(?:0|[1-9]\d*)$/);
  await mkdir(site);
  await copyFile("website/site.css", resolve(site, "site.css"));
  for (const file of ["index.html", "zh.html"]) {
    const source = await readFile(resolve("website", file), "utf8");
    const page = source.replaceAll("1.4.1", version).replaceAll("Assurance II", "Renaissance")
      .replace(/\/blob\/[0-9a-f]{40}\/ROADMAP\.md/g, "/blob/v" + version + "/ROADMAP.md");
    assert.ok(page.includes(version + " · Renaissance"));
    assert.ok(!page.includes("1.4.1") && !page.includes("Assurance II"));
    await writeFile(resolve(site, file), page, { flag: "wx" });
  }
}
const assets = ["SHA256SUMS", "asset-manifest.json", "dependencies.spdx.json", "build-provenance.json",
  `Glyphibe-${version}-licenses.zip`, `Glyphibe-${version}-chrome-extension.zip`,
  `Glyphibe_${version}_x64-setup.exe`, `Glyphibe-${version}-windows-x64-portable.zip`, `Glyphibe-${version}-windows-x64-cli.zip`];
const browser = await chromium.launch({ headless: true });
if (output && output !== "-") await mkdir(output, { recursive: true });
try {
  let reference;
  for (const [file, lang] of [["index", "en"], ["zh", "zh-CN"]]) {
    for (const width of [320, 1200]) {
      for (const colorScheme of ["light", "dark"]) {
        const page = await browser.newPage({ javaScriptEnabled: false, colorScheme, viewport: { width, height: 840 } });
        const external = [];
        page.on("request", request => { if (request.url().startsWith("http")) external.push(request.url()); });
        await page.goto(pathToFileURL(resolve(site, file + ".html")).href);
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
          if (assetsDirectory && assetsDirectory !== "-") await readFile(resolve(assetsDirectory, url.split("/").at(-1)));
        }
        assert.deepEqual(external, []);
        if (output && output !== "-") await page.screenshot({ fullPage: true, path: resolve(output, file + "-" + width + "-" + colorScheme + ".png") });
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
