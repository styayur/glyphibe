// SPDX-License-Identifier: MPL-2.0
import { test as base, chromium, type BrowserContext } from "@playwright/test";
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

export { expect } from "@playwright/test";
