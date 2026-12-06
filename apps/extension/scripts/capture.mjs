// Captures the packaged side panel for documentation. Not part of CI: it uses
// the real github.com page and writes docs/images.
import { chromium } from "@playwright/test";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const profile = await mkdtemp(join(tmpdir(), "glyphibe-capture-"));
const context = await chromium.launchPersistentContext(profile, {
  headless: false,
  viewport: { width: 1280, height: 900 },
  locale: "en-US",
  args: [
    `--disable-extensions-except=${join(root, "dist")}`,
    `--load-extension=${join(root, "dist")}`,
    "--no-first-run",
  ],
});
try {
  let [worker] = context.serviceWorkers();
  worker ??= await context.waitForEvent("serviceworker", { timeout: 30_000 });
  const extensionId = new URL(worker.url()).host;

  const page = await context.newPage();
  await page.goto("https://github.com/styayur/glyphibe/blob/main/tests/fixtures/python/main.py", {
    waitUntil: "domcontentloaded",
  });
  await page.waitForSelector(".react-code-lines .react-file-line", { timeout: 60_000 });
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll(".react-code-lines .react-file-line")];
    const range = document.createRange();
    range.setStart(rows[3], 0);
    range.setEnd(rows[6], rows[6].childNodes.length);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
  });

  const panel = await context.newPage();
  await panel.setViewportSize({ width: 430, height: 900 });
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await panel.getByText("calculate", { exact: true }).first().waitFor({ timeout: 60_000 });
  await mkdir(join(root, "../../docs/images"), { recursive: true });
  await panel.screenshot({ path: join(root, "../../docs/images/extension-explain.png") });
  await panel.getByRole("tab", { name: "Structure" }).click();
  await panel.screenshot({ path: join(root, "../../docs/images/extension-structure.png") });
  await page.screenshot({ path: join(root, "../../docs/images/extension-github.png") });
  console.log("captured docs/images/extension-*.png");
} finally {
  await context.close();
  await rm(profile, { recursive: true, force: true }).catch(() => undefined);
}
