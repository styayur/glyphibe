// SPDX-License-Identifier: MPL-2.0
import { expect, test as base, chromium, type BrowserContext } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const extensionPath = process.env.GLYPHIBE_EXTENSION ?? resolve(here, "../../dist");

export const test = base.extend<{ context: BrowserContext; extensionId: string }>({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const profile = await mkdtemp(join(tmpdir(), "glyphibe-profile-"));
    // Branded Chrome 137+ ignores --load-extension. The bundled Chromium build
    // keeps it, so extension automation runs there; Chrome manual install is
    // documented separately.
    const context = await chromium.launchPersistentContext(profile, {
      channel: process.env.GLYPHIBE_BROWSER_CHANNEL || undefined,
      headless: process.env.GLYPHIBE_E2E_HEADLESS === "1",
      viewport: { width: 1280, height: 900 },
      args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`, "--no-first-run"],
    });
    await use(context);
    await context.close();
    await rm(profile, { recursive: true, force: true }).catch(() => undefined);
  },
  extensionId: async ({ context }, use) => {
    let [worker] = context.serviceWorkers();
    worker ??= await context.waitForEvent("serviceworker", { timeout: 30_000 });
    await use(new URL(worker.url()).host);
  },
});

export { expect };

export async function selectLines(
  page: import("@playwright/test").Page,
  start: number,
  end: number,
  expected = "calculate",
): Promise<void> {
  await page.bringToFront();
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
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
      await expect
        .poll(async () => page.evaluate(() => document.getSelection()?.getRangeAt(0)?.toString() ?? ""), { timeout: 6_000 })
        .toContain(expected);
      // Let the content script publish the selection before the panel opens.
      await page.waitForTimeout(500);
      return;
    } catch {
      // GitHub may be replacing nodes while hydrating; reselect.
    }
  }
  throw new Error("could not keep a code selection on the GitHub page");
}
