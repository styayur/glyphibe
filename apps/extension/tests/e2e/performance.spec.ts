// SPDX-License-Identifier: MPL-2.0
// Records browser timings for the packaged extension. Numbers are written to
// the Playwright output directory and are environment-bound, not targets.
import { writeFile } from "node:fs/promises";
import { expect, test } from "./fixtures";

const BLOB_URL =
  process.env.GLYPHIBE_E2E_FILE ??
  "https://github.com/styayur/glyphibe/blob/main/tests/fixtures/python/main.py";
const RUNS = 5;

function percentile(values: number[], fraction: number): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1))];
}

async function selectRows(page: import("@playwright/test").Page, start: number, end: number) {
  await page.evaluate(
    ({ start, end }) => {
      const rows = [...document.querySelectorAll<HTMLElement>(".react-code-lines .react-file-line")];
      const first = rows[start - 1];
      const last = rows[end - 1];
      if (!first || !last) throw new Error("code rows not rendered");
      const range = document.createRange();
      range.setStart(first, 0);
      range.setEnd(last, last.childNodes.length);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
    },
    { start, end },
  );
}

test("records panel, analysis and retarget timings", async ({ context, extensionId }, testInfo) => {
  test.skip(process.env.GLYPHIBE_PERF_E2E !== "1", "Performance sampling is a local run (GLYPHIBE_PERF_E2E=1)");
  const page = await context.newPage();
  await page.goto(BLOB_URL, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".react-code-lines .react-file-line", { timeout: 60_000 });
  await selectRows(page, 4, 7);
  // GitHub hydrates and replaces code nodes after load; keep selecting until the
  // DOM selection survives long enough for the content script to report it.
  await expect
    .poll(async () => page.evaluate(() => window.getSelection()?.toString() ?? ""), { timeout: 30_000 })
    .toContain("calculate");
  await page.waitForTimeout(500);

  const shell: number[] = [];
  const analysis: number[] = [];
  const retarget: number[] = [];

  for (let run = 0; run < RUNS; run += 1) {
    const panel = await context.newPage();
    const opened = Date.now();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`, { waitUntil: "domcontentloaded" });
    await panel.locator(".topbar").waitFor({ state: "visible" });
    shell.push(Date.now() - opened);

    await expect(panel.locator(".object-head h2")).toHaveText("calculate", { timeout: 120_000 });
    const timing = await panel.locator(".status .timing").innerText();
    const match = /(\d+)\s*ms/.exec(timing);
    if (!match) throw new Error(`unexpected timing text: ${timing}`);
    analysis.push(Number(match[1]));

    const started = Date.now();
    await panel.getByRole("tab", { name: "Structure" }).click();
    await panel.getByPlaceholder("Search nodes…").fill("factorial");
    const row = panel.locator(".row-button", { hasText: "factorial" }).first();
    await expect(row).toBeVisible({ timeout: 15_000 });
    await row.click();
    await panel.getByRole("tab", { name: "Explain" }).click();
    await expect(panel.locator(".object-head h2")).toHaveText("factorial", { timeout: 15_000 });
    retarget.push(Date.now() - started);

    await panel.close();
  }

  const p50 = (values: number[]) => percentile(values, 0.5);
  const p95 = (values: number[]) => percentile(values, 0.95);
  const record = {
    url: BLOB_URL,
    runs: RUNS,
    environment: process.env.GLYPHIBE_BROWSER_CHANNEL ?? "playwright-bundled-chromium",
    shell_ms: { p50: p50(shell), p95: p95(shell), samples: shell },
    file_analysis_ms: { p50: p50(analysis), p95: p95(analysis), samples: analysis },
    structure_to_explanation_ms: { p50: p50(retarget), p95: p95(retarget), samples: retarget },
  };
  await writeFile(testInfo.outputPath("performance.json"), `${JSON.stringify(record, null, 2)}\n`);
  console.log(JSON.stringify(record));
});
