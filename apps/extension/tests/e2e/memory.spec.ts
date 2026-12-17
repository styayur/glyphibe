// SPDX-License-Identifier: MPL-2.0
import { writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { openRange, explore, expect, test } from "./fixtures";
import { installProbe } from "./probe";

test("samples retained learning state across 20,000-line range changes and cancellation", async ({ context, extensionId }, info) => {
  test.skip(process.env.GLYPHIBE_MEMORY_E2E !== "1", "Set GLYPHIBE_MEMORY_E2E=1 for the large-file residency run");
  test.setTimeout(600_000);
  const path = "https://github.com/example/focus/blob/main/src/large.py";
  const rows = Array.from({ length: 20000 }, (_, i) => i % 4 === 0 ? `def fn_${i}(x):` :
    i % 4 === 1 ? "    value = x + 1" : i % 4 === 2 ? "    return value" : "");
  const body = '<div class="react-code-lines">' + rows.map((row, i) =>
    `<div class="react-file-line" data-line-number="${i + 1}">${row}</div>`).join("") + "</div>";
  const page = await context.newPage();
  await page.route(path, (route) => route.fulfill({ contentType: "text/html", body }));
  await page.goto(path + "#L10001-L10020");
  const panel = await context.newPage();
  await installProbe(panel);
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await expect(panel.locator(".lead").first()).toBeVisible();
  const read = () => panel.evaluate(async () => ({
    cache: await window.readLearningStats(),
    live: window.focusProbe.activeWorkers,
    peakWorkers: window.focusProbe.peakWorkers,
    sampledPeakBytes: Math.max(...window.focusProbe.events.map((event) => event.linearBytes ?? 0)),
  }));
  const browser = context.browser();
  const cdp = process.platform === "win32" && browser ? await browser.newBrowserCDPSession() : null;
  async function residentBytes() {
    if (!cdp) return null;
    const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
    const ids = processInfo.map((process) => process.id).filter((id) => Number.isSafeInteger(id) && id > 0);
    if (!ids.length) return null;
    const cmd = `$p = Get-Process -Id ${ids.join(",")} -ErrorAction SilentlyContinue
      [pscustomobject]@{ sampledWorkingSet = ($p | Measure-Object WorkingSet64 -Sum).Sum; largestProcessPeakWorkingSet = ($p | Measure-Object PeakWorkingSet64 -Maximum).Maximum; observedProcesses = $p.Count } | ConvertTo-Json -Compress`;
    const { stdout } = await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", cmd], { windowsHide: true });
    return JSON.parse(stdout) as { sampledWorkingSet: number; largestProcessPeakWorkingSet: number; observedProcesses: number };
  }
  const samples = [{ requests: 1, ...await read(), resident: await residentBytes() }];
  const start = panel.getByRole("spinbutton", { name: "Start line" });
  const end = panel.getByRole("spinbutton", { name: "End line" });
  const changes = process.env.GLYPHIBE_MEMORY_EXTENDED === "1" ? 1024 : 128;
  for (let i = 0; i < changes; i++) {
    const line = 1 + (i % 80) * 121;
    await openRange(panel);
    await start.fill(String(line)); await end.fill(String(line + 1));
    await panel.getByRole("button", { name: "Analyze range" }).click();
    await expect(panel.locator(".meta-row")).toContainText(`large.py:${line}–`);
    await panel.locator(".evidence summary").click();
    await panel.locator(".source-peek").waitFor();
    await panel.locator(".evidence summary").click();
    await panel.evaluate(() => window.readLearningStats());
    if ((i + 1) % 32 === 0) samples.push({ requests: i + 2, ...await read(), resident: await residentBytes() });
  }
  await openRange(panel);
  await panel.getByRole("combobox", { name: "Analysis scope" }).selectOption("file");
  await panel.getByRole("button", { name: "Analyze range" }).click();
  await expect(panel.locator(".learning-view[data-scale=file]")).toBeVisible();
  await explore(panel, "graph");
  const cancelGraph = panel.locator(".status").getByRole("button", { name: "Cancel" });
  await cancelGraph.click();
  await expect.poll(() => panel.evaluate(() => window.focusProbe.activeWorkers)).toBeLessThan(2);
  const afterCancel = await panel.evaluate(() => window.focusProbe.activeWorkers);
  expect(samples.every((sample) => sample.cache.ranges <= 64 && sample.live === 1)).toBe(true);
  await cdp?.detach();
  await writeFile(info.outputPath("residency.json"), JSON.stringify({ lines: rows.length, samples, afterGraphCancellationWorkers: afterCancel }, null, 2));
});
