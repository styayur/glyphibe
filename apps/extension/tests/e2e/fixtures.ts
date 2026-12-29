// SPDX-License-Identifier: MPL-2.0
import { expect, test as base, chromium, type BrowserContext } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const extensionPath = process.env.GLYPHIBE_EXTENSION ?? resolve(here, "../../dist");

export function launchExtension(profile: string, syntheticOnly = false) {
  // Automation uses bundled Chromium with an isolated unpacked extension.
  return chromium.launchPersistentContext(profile, {
    channel: process.env.GLYPHIBE_BROWSER_CHANNEL || undefined,
    headless: process.env.GLYPHIBE_E2E_HEADLESS === "1",
    viewport: { width: 1280, height: 900 },
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`, "--no-first-run",
      ...(syntheticOnly ? ["--host-resolver-rules=MAP api.github.com ~NOTFOUND"] : [])],
  });
}

export const test = base.extend<{ context: BrowserContext; extensionId: string }>({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const profile = await mkdtemp(join(tmpdir(), "glyphibe-profile-"));
    // Branded Chrome 137+ ignores --load-extension. The bundled Chromium build
    // keeps it, so extension automation runs there; Chrome manual install is
    // documented separately.
    const context = await launchExtension(profile);
    try { await use(context); }
    finally {
      await context.close();
      await rm(profile, { recursive: true, force: true }).catch(() => undefined);
    }
  },
  extensionId: async ({ context }, use) => {
    let [worker] = context.serviceWorkers();
    worker ??= await context.waitForEvent("serviceworker", { timeout: 30_000 });
    await use(new URL(worker.url()).host);
  },
});

export { expect };

export async function selectToken(
  page: import("@playwright/test").Page,
  line: number,
  token: string,
): Promise<void> {
  await page.bringToFront();
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await page.evaluate(
        ({ line, token }) => {
          const rows = [...document.querySelectorAll<HTMLElement>(".react-code-lines .react-file-line")];
          const row = rows[line - 1];
          if (!row) throw new Error("code row not rendered");
          const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const index = node.textContent?.indexOf(token) ?? -1;
            if (index < 0) continue;
            const range = document.createRange();
            range.setStart(node, index);
            range.setEnd(node, index + token.length);
            const selection = window.getSelection();
            selection?.removeAllRanges();
            selection?.addRange(range);
            document.dispatchEvent(new Event("selectionchange"));
            return;
          }
          throw new Error("token not found in row");
        },
        { line, token },
      );
      await expect
        .poll(async () => page.evaluate(() => document.getSelection()?.getRangeAt(0)?.toString() ?? ""), {
          timeout: 6_000,
        })
        .toBe(token);
      await page.waitForTimeout(500);
      if (await page.evaluate(() => { const selection = window.getSelection(); return selection?.rangeCount ? selection.getRangeAt(0).toString() : ""; }) !== token) continue;
      return;
    } catch {
      // GitHub may be replacing nodes while hydrating; reselect.
    }
  }
  throw new Error(`could not select ${token} on line ${line}`);
}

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
      if (!(await page.evaluate(() => { const selection = window.getSelection(); return selection?.rangeCount ? selection.getRangeAt(0).toString() : ""; }))?.includes(expected)) continue;
      return;
    } catch {
      // GitHub may be replacing nodes while hydrating; reselect.
    }
  }
  throw new Error("could not keep a code selection on the GitHub page");
}

export async function openRange(panel: import("@playwright/test").Page) {
  const entry = panel.locator(".range-entry");
  await expect(entry).toBeVisible();
  if (!(await entry.evaluate((el) => el.hasAttribute("open")))) await entry.locator("summary").click();
}

export async function explore(panel: import("@playwright/test").Page, intent: "structure" | "trace" | "impact" | "learn" | "graph" | "repository") {
  const entry = panel.locator(".explore");
  await expect(entry).toBeVisible();
  if (!(await entry.evaluate((el) => el.hasAttribute("open")))) await entry.locator("summary").click();
  await entry.locator(`[data-intent="${intent}"]`).click();
}

export async function information(panel: import("@playwright/test").Page) {
  await panel.getByRole("button", { name: "Information and settings" }).click();
}
