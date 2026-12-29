// SPDX-License-Identifier: MPL-2.0
import { expect, test } from "@playwright/test";
import path from "node:path";

test("workspace commands locate a symbol, resize with the keyboard and persist appearance", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Import graph JSON").setInputFiles(
    process.env.GLYPHIBE_TEST_GRAPH ?? path.resolve("tests/data/fixture-graph.json"),
  );
  await expect(page.getByLabel("Graph mode", { exact: true })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.keyboard.press("Control+k");
  const menu = page.getByRole("dialog");
  await menu.getByRole("combobox").fill("floor");
  await menu.getByRole("combobox").press("Enter");
  await expect(menu).toHaveCount(0);
  await expect(page.locator(".detail h2")).toHaveText("floor");
  const grip = page.getByRole("separator", { name: "Resize explorer" });
  await grip.press("ArrowRight");
  await expect(grip).toHaveAttribute("aria-valuenow", "260");
  await page.keyboard.press("Control+k");
  await menu.getByRole("combobox").fill("compact");
  await menu.getByRole("combobox").press("Enter");
  await expect(page.locator("main")).toHaveClass(/compact/);
  await page.getByText("Appearance & language").click();
  await page.getByLabel("Theme", { exact: true }).selectOption("system");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-system-dark", "true");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "system");
});
