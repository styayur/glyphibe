// SPDX-License-Identifier: MPL-2.0
// Compare two *unpacked release archives*. No injected source analysis or remote credentials.
import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { installProbe } from "./probe";

const pythonUrl = "https://github.com/styayur/glyphibe/blob/1ddbf69e2f73876f7ef725ca269ffca5b43b0025/tests/fixtures/python/main.py";
const tomlUrl = "https://github.com/styayur/calligra/blob/583590dd6e3c2ca010de9d54a616dae46b917a55/.codeforge.toml";

function renderRows(source: string) {
  return '<div class="react-code-lines">' + source.trimEnd().split(/\r?\n/).map((row, i) =>
    '<div class="react-file-line" data-line-number="' + (i + 1) + '">' +
    row.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;") + "</div>").join("") + "</div>";
}

async function launch(directory: string) {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true, viewport: { width: 360, height: 855 },
    args: ["--disable-extensions-except=" + directory, "--load-extension=" + directory, "--enable-precise-memory-info"],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const version = await worker.evaluate(() => {
    const manifest = chrome.runtime.getManifest();
    return manifest.version_name ?? manifest.version;
  });
  const panelUrl = "chrome-extension://" + new URL(worker.url()).host + "/sidepanel.html";
  const wasm = await readFile(join(directory, "kernel.wasm"));
  const wasmSHA256 = createHash("sha256").update(wasm).digest("hex");
  return { context, version, panelUrl, wasmSHA256 };
}

async function select(page: Page, line: number, name: string) {
  return page.evaluate(({ line, name }) => {
    const node = document.querySelectorAll(".react-file-line")[line - 1].firstChild!;
    const i = node.textContent!.indexOf(name);
    const range = document.createRange();
    range.setStart(node, i);
    range.setEnd(node, i + name.length);
    const time = performance.timeOrigin + performance.now();
    const selection = getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    return time;
  }, { line, name });
}

async function open(context: BrowserContext, url: string, config = false) {
  const panel = await context.newPage();
  await installProbe(panel);
  await panel.addInitScript((config) => {
    let ready = false;
    const observer = new MutationObserver(() => {
      const lead = document.querySelector(".lead");
      // Focus never emits a TOML explanation. Its first rendered field is the baseline.
      const useful = config ? document.body?.innerText.includes("args") &&
        (lead || document.querySelector(".facts code")) : lead;
      if (!useful || ready) return;
      ready = true;
      observer.disconnect();
      requestAnimationFrame(() => requestAnimationFrame(() => {
        document.documentElement.dataset.paint = String(performance.now());
      }));
    });
    observer.observe(document, { childList: true, subtree: true });
  }, config);
  await panel.goto(url, { waitUntil: "domcontentloaded" });
  try {
    await panel.waitForFunction(() => document.documentElement.dataset.paint, undefined, { timeout: 6000 });
  } catch (error) {
    console.log(await panel.locator("body").innerText());
    throw error;
  }
  return panel;
}

// Start inside the renderer at the actual click. Wait for a new worker response,
// the matching DOM update and two animation frames. Do not time Playwright polling.
async function action(panel: Page, kind: "line" | "block" | "depth" | "graph" | "selection", since = 0) {
  return panel.evaluate(async ({ kind, since }) => {
    const events = window.focusProbe.events;
    // A selection originates in another renderer. Its response may already
    // have reached the panel before Playwright enters this evaluation.
    const count = kind === "selection" ? 0 : events.length;
    const selector = {
      line: ".scale-strip button:nth-child(2)", block: ".scale-strip button:nth-child(3)",
      depth: ".depth-picker button:nth-child(3)", graph: '[data-intent="graph"]', selection: "",
    }[kind];
    const button = selector && (document.querySelector<HTMLButtonElement>(selector) ??
      [...document.querySelectorAll("button")].find((item) => item.textContent === "Show graph"));
    const start = since ? since - performance.timeOrigin : performance.now();
    if (button) button.click();
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    while (true) {
      if (performance.now() - start > 6000) throw Error(kind + " never settled: " + document.body.innerText.slice(0, 550));
      const ready = kind === "graph" ? document.querySelector(".graph-view canvas") :
        events.slice(count).some((e) => e.method === "learning/explain" && e.start >= start) && document.querySelector(".lead") &&
        (kind !== "selection" || document.querySelector(".object-head h2")?.textContent === "factorial");
      if (ready) break;
      await frame();
    }
    await frame();
    await frame();
    const elapsed = performance.now() - start;
    if (kind === "line") {
      const responses = events.slice(count);
      const explain = responses.find((e) => e.method === "learning/explain");
      if (!explain) throw Error("Line explanation did not arrive");
      Object.assign(window.focusProbe, {
        lineResponseMs: explain.end - start,
        lineWorkerMs: responses.reduce((sum, event) => sum + (event.wasmMs ?? 0), 0),
        lineAfterResponseMs: elapsed - (explain.end - start),
      });
    }
    return elapsed;
  }, { kind, since });
}

async function sample(app: Awaited<ReturnType<typeof launch>>, python: string, toml: string) {
  const { context, panelUrl } = app;
  const page = await context.newPage();
  await page.route(pythonUrl, (route) => route.fulfill({ contentType: "text/html", body: renderRows(python) }));
  await page.route(tomlUrl, (route) => route.fulfill({ contentType: "text/html", body: renderRows(toml) }));
  await context.serviceWorkers()[0].evaluate(() => chrome.storage.local.set({ depth: 1, language: "en" }));
  await page.goto(pythonUrl);
  await select(page, 4, "calculate");
  await page.waitForTimeout(180);
  const panel = await open(context, panelUrl);
  await expect(panel.locator(".object-head h2")).toHaveText("calculate");
  await expect(panel.locator(".depth-picker button").first()).toHaveAttribute("aria-checked", "true");
  const initial = await panel.evaluate(() => {
    const lead = document.querySelector(".lead")!;
    const rect = lead.getBoundingClientRect();
    const controls = [...document.querySelectorAll("button, input, select, summary, a[href]")].filter((el) =>
      el.getClientRects().length && el.checkVisibility() && (el.tagName === "SUMMARY" || !el.closest("details:not([open])")));
    const above = controls.filter((el) => el.getBoundingClientRect().top >= 0 && el.getBoundingClientRect().bottom <= innerHeight);
    return { firstMs: Number(document.documentElement.dataset.paint), leadTop: rect.top,
      fits: rect.bottom <= innerHeight, chars: lead.textContent!.length, controls: controls.length, above: above.length,
      overflow: document.documentElement.scrollWidth - innerWidth };
  });
  const selected = await select(page, 26, "factorial");
  const selectionMs = await action(panel, "selection", selected);
  const lineMs = await action(panel, "line");
  const blockMs = await action(panel, "block");
  const depthMs = await action(panel, "depth");
  await expect(panel.locator(".depth-picker button").nth(2)).toHaveAttribute("aria-checked", "true");
  const probe = await panel.evaluate(() => window.focusProbe as typeof window.focusProbe & {
    lineResponseMs: number; lineWorkerMs: number; lineAfterResponseMs: number;
  });
  expect(probe.peakWorkers).toBe(1);
  expect(probe.events.some((e) => e.method === "session/new")).toBe(false);
  const wasmBytes = Math.max(...probe.events.map((e) => e.linearBytes ?? 0));
  expect(wasmBytes).toBeGreaterThan(0);
  const cdp = await context.newCDPSession(panel);
  const heapBytes = (await cdp.send("Runtime.getHeapUsage")).usedSize;
  await cdp.send("HeapProfiler.collectGarbage");
  const retainedHeapBytes = (await cdp.send("Runtime.getHeapUsage")).usedSize;
  await cdp.detach();
  const menu = panel.locator(".explore:not([open]) > summary");
  if (await menu.count()) await menu.click();
  const graphMs = await action(panel, "graph");
  const graphPaintMs = await panel.evaluate(() => {
    const finish = window.focusProbe.events.findLast((e) => e.method === "session/finish");
    return finish ? performance.now() - finish.end : null;
  });
  await panel.close();
  await context.serviceWorkers()[0].evaluate(() => chrome.storage.local.set({ depth: 1 }));
  await page.goto(tomlUrl + "#L3");
  await page.waitForTimeout(180);
  const config = await open(context, panelUrl, true);
  const configSample = await config.evaluate(() => {
    const events = window.focusProbe.events;
    const session = events.find((e) => e.method === "learning/session/open");
    const range = events.find((e) => e.method === "learning/range");
    const explanation = events.find((e) => e.method === "learning/explain");
    return {
      tomlMs: Number(document.documentElement.dataset.paint),
      tomlSessionStartMs: session?.start ?? null,
      tomlSessionReadyMs: session?.end ?? null,
      tomlStartupWorkerMs: session?.wasmMs ?? null,
      tomlRangeWorkerMs: range?.wasmMs ?? null,
      tomlRangeReadyMs: range?.end ?? null,
      tomlExplainReadyMs: explanation?.end ?? null,
    };
  });
  await config.close();
  await page.close();
  return { ...initial, selectionMs, lineMs, blockMs, scaleMs: lineMs + blockMs, depthMs, wasmBytes, heapBytes,
    retainedHeapBytes, graphMs, graphPaintMs, ...configSample,
    lineResponseMs: probe.lineResponseMs, lineWorkerMs: probe.lineWorkerMs, lineAfterResponseMs: probe.lineAfterResponseMs,
    sessionStartMs: probe.events.find((e) => e.method === "learning/session/open")?.start,
    sessionWorkerMs: probe.events.find((e) => e.method === "learning/session/open")?.wasmMs,
    sessionReadyMs: probe.events.find((e) => e.method === "learning/session/open")?.end,
    firstExplainMs: probe.events.find((e) => e.method === "learning/explain")?.end,
    rangeWorkerMs: probe.events.find((e) => e.method === "learning/range")?.wasmMs };
}

test("interleaves matched Focus and Lucidity reading tasks", async ({}, info) => {
  const { GLYPHIBE_FOCUS, GLYPHIBE_LUCIDITY, GLYPHIBE_CALLIGRA } = process.env;
  const renaissance = process.env.GLYPHIBE_RENAISSANCE;
  const assurance = process.env.GLYPHIBE_ASSURANCE;
  const spectrum = renaissance ?? assurance ?? process.env.GLYPHIBE_SPECTRUM;
  test.skip((!GLYPHIBE_FOCUS && !spectrum) || !GLYPHIBE_LUCIDITY || !GLYPHIBE_CALLIGRA, "Requires both archives and the pinned Calligra file");
  test.setTimeout(900_000);
  const python = await readFile("../../tests/fixtures/python/main.py", "utf8");
  const toml = await readFile(GLYPHIBE_CALLIGRA!, "utf8");
  expect(createHash("sha256").update(toml).digest("hex")).toBe("2d566a31582a1e166c676ac8808696a91b5eed5ebf9379ceaeb971e2e8175d4a");
  const focus = await launch(spectrum ?? GLYPHIBE_FOCUS!);
  const lucidity = await launch(GLYPHIBE_LUCIDITY!);
  try {
    const pairs = [];
    const meta = [focus, lucidity].map(({ context, version, wasmSHA256 }) => ({ version, wasmSHA256, browser: context.browser()?.version() }));
    console.log(meta);
    const lucidityFirst = process.env.GLYPHIBE_LUCIDITY_FIRST === "1";
    for (let i = 0; i < 30; i++) {
      const results: Record<string, unknown> = {};
      for (const app of ((i + Number(lucidityFirst)) % 2 ? [lucidity, focus] : [focus, lucidity])) {
        results[!renaissance && !assurance && spectrum && app === focus ? "spectrum" : app.version] = await sample(app, python, toml);
      }
      console.log(i + 1, JSON.stringify(results));
      pairs.push(results);
      await writeFile(info.outputPath("pairs.json"), JSON.stringify({ pythonUrl, tomlUrl, meta, lucidityFirst, pairs }, null, 2) + "\n");
    }
    if (renaissance) {
      const product = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8"));
      expect([focus.version, lucidity.version]).toEqual([product.version, "1.4.1"]);
      expect(focus.wasmSHA256).not.toBe(lucidity.wasmSHA256);
    } else if (assurance) {
      expect([focus.version, lucidity.version]).toEqual(["1.4.1", "1.4.0"]);
      expect(focus.wasmSHA256).not.toBe(lucidity.wasmSHA256);
    } else if (spectrum) {
      expect(lucidity.version).toBe("1.3.4");
      expect(focus.wasmSHA256).not.toBe(lucidity.wasmSHA256);
    } else {
      expect([focus.version, lucidity.version]).toEqual(["1.3.3", "1.3.4"]);
    }
  } finally {
    await focus.context.close();
    await lucidity.context.close();
  }
});
