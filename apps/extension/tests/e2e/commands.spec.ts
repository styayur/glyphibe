// SPDX-License-Identifier: MPL-2.0
import { expect, test } from "./fixtures";

test("commands search the current file on demand and return to reading", async ({ context, extensionId }) => {
  const page = await context.newPage();
  const url = "https://github.com/example/reader/blob/main/a.py";
  await page.route(url, route => route.fulfill({ contentType: "text/html",
    body: '<div class="react-code-lines"><div class="react-file-line" data-line-number="1">def calculate(): return 42</div></div>' }));
  await page.goto(url + "#L1");
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 280, height: 720 });
  await panel.goto("chrome-extension://" + extensionId + "/sidepanel.html");
  await expect(panel.locator(".lead")).toBeVisible();
  await expect(panel.locator("html")).toHaveAttribute("data-theme", "light");
  await panel.keyboard.press("Control+k");
  const input = panel.getByRole("dialog").getByRole("combobox");
  const dismiss = panel.getByRole("dialog").getByRole("button");
  expect(await dismiss.evaluate(button => getComputedStyle(button).whiteSpace)).toBe("nowrap");
  await input.fill("calculate");
  await input.press("Enter");
  await expect(panel.locator(".search")).toHaveValue("calculate");
  await panel.keyboard.press("Escape");
  await expect(panel.locator(".lead")).toBeVisible();
});
