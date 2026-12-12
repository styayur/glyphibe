// SPDX-License-Identifier: MPL-2.0
import { writeFile } from "node:fs/promises";
import { openRange, information, expect, selectLines, test } from "./fixtures";
import { installProbe } from "./probe";

const url = process.env.GLYPHIBE_E2E_FILE ??
  "https://github.com/styayur/glyphibe/blob/a1b29906eb982469aece24e00ffbfce087b1758b/tests/fixtures/python/main.py";

function distribution(values: number[]) {
  const sorted = values.slice().sort((a, b) => a - b);
  return { p50: sorted[Math.ceil(sorted.length * 0.50) - 1], p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
    max: sorted.at(-1), samples: values };
}

test("records source, range, explanation, linear memory and rendered result timings", async ({ context, extensionId }, testInfo) => {
  test.skip(process.env.GLYPHIBE_PERF_E2E !== "1", "Set GLYPHIBE_PERF_E2E=1 for browser sampling");
  test.setTimeout(600_000);
  const baseline = process.env.GLYPHIBE_COMPARE_V132 === "1";
  const page = await context.newPage();
  const navigation = Date.now();
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".react-code-lines .react-file-line", { timeout: 60_000 });
  const networkAndRenderMs = Date.now() - navigation;
  await selectLines(page, 4, 7);
  const samples: Record<string, number[]> = {};
  const add = (key: string, ms: number) => (samples[key] ??= []).push(ms);
  let latestCounts: { active: number; peak: number } | null = null;
  for (let run = 0; run < 30; run++) {
    const panel = await context.newPage();
    await installProbe(panel);
    await panel.addInitScript(() => {
      const observer = new MutationObserver(() => {
        if (!document.querySelector(".lead") || document.documentElement.dataset.firstUseful) return;
        requestAnimationFrame(() => requestAnimationFrame(() => {
          document.documentElement.dataset.firstUseful ??= String(performance.now());
        }));
      });
      observer.observe(document, { childList: true, subtree: true });
    });
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`, { waitUntil: "domcontentloaded" });
    await expect(panel.locator(baseline ? ".object-head h2" : ".learning-view[data-scale=line]")).toContainText("calculate");
    await panel.waitForFunction(() => !!document.documentElement.dataset.firstUseful);
    const evidence = await panel.evaluate(() => ({
      ...window.focusProbe, firstUsefulMs: Number(document.documentElement.dataset.firstUseful),
    }));
    expect(evidence.events.some((event) => event.method === "session/new")).toBe(baseline);
    const coldRange = evidence.events.find((e) => e.method === "learning/range")!;
    const explain = evidence.events.find((e) => e.method === "learning/explain")!;
    const fetched = evidence.events.filter((e) => ["source/fetch", "cache/get"].includes(e.method)).at(-1);
    if (fetched) add("source_ready_to_first_learning_paint_ms", evidence.firstUsefulMs - fetched.end);
    const opened = evidence.events.find((e) => e.method === "learning/session/open");
    if (opened) add("lightweight_session_ready_to_first_learning_paint_ms", evidence.firstUsefulMs - opened.end);
    add("panel_open_to_first_learning_paint_ms", evidence.firstUsefulMs);
    add("explanation_return_to_first_learning_paint_ms", evidence.firstUsefulMs - explain.end);
    for (const event of evidence.events) {
      if (["context/request", "source/fetch", "cache/get", "learning/session/open", "learning/inspect", "learning/explain", "learning/range"].includes(event.method))
        add(event.method + "_round_trip_ms", event.end - event.start);
    }
    if (coldRange) add("cold_range_worker_ms", coldRange.wasmMs!);
    const memory = evidence.events.flatMap((e) => e.linearBytes ? [e.linearBytes] : []);
    if (memory.length) add("peak_sampled_wasm_bytes", Math.max(...memory));
    latestCounts = { active: evidence.activeWorkers, peak: evidence.peakWorkers };
    const button = panel.getByRole("button", { name: "Analyze range" });
    if (!baseline) await openRange(panel);
    await button.click();
    if (baseline) await panel.waitForFunction(() => window.focusProbe.events.filter((e) => e.method === "learning/range").length >= 2);
    else {
      await panel.waitForFunction(() => window.focusProbe.events.filter((e) => e.method === "learning/range").length >= 2);
      await information(panel);
      await expect(panel.getByText("Range cache hit", { exact: true })).toBeVisible();
    }
    const warm = await panel.evaluate(() => window.focusProbe.events.filter((e) => e.method === "learning/range").at(-1)!);
    add("hot_range_worker_ms", warm.wasmMs!);
    await panel.close();
  }
  const record = { url, baseline, runs: 30, browser: context.browser()?.version(), page_navigation_to_visible_source_ms: networkAndRenderMs,
    description: "One GitHub page navigation. Fresh panel, worker and syntax tree per sample; IndexedDB may be warm. Source arrives as rendered DOM text. Range worker timings include ABI and serialization.",
    worker_count_per_panel: latestCounts, measurements: Object.fromEntries(Object.entries(samples).map(([key, values]) => [key, distribution(values)])) };
  await writeFile(testInfo.outputPath("performance.json"), JSON.stringify(record, null, 2) + "\n");
  console.log(JSON.stringify({ runs: 30, firstUseful: record.measurements.panel_open_to_first_learning_paint_ms.p95, memoryBytes: record.measurements.peak_sampled_wasm_bytes?.max }));
});
