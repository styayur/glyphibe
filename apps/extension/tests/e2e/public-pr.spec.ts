// SPDX-License-Identifier: MPL-2.0
import { expect, test } from "./fixtures";

test("reads a public merged PR without a token or write actions", async ({ context, extensionId }, info) => {
  test.skip(process.env.GLYPHIBE_PUBLIC_PR !== "1", "Requires anonymous GitHub API quota");
  const page = await context.newPage();
  await page.goto("https://github.com/styayur/glyphibe/pull/49/files", { waitUntil: "domcontentloaded" });
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 360, height: 840 });
  await panel.goto("chrome-extension://" + extensionId + "/sidepanel.html");
  await panel.getByRole("button", { name: "Read changed files" }).click();
  const files = panel.getByRole("combobox", { name: "Choose a changed file" });
  await expect(files).toBeVisible({ timeout: 30000 });
  await expect(panel.locator("main")).toContainText("6c3edd5ced → 3aa7a1a5b7");
  const path = "crates/glyphibe-learning/src/lib.rs";
  await files.selectOption({ label: path });
  await expect(panel.getByRole("heading", { name: path })).toBeVisible({ timeout: 30000 });
  await expect(panel.getByRole("button", { name: path + " · L221", exact: true })).toBeVisible();
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await panel.screenshot({ path: info.outputPath("public-pr.png"), fullPage: true });
});
