// SPDX-License-Identifier: MPL-2.0
import { expect, explore, test } from "./fixtures";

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
  // Extension resources are omitted from Resource Timing in Chromium.
  // Debugger.enable enumerates the scripts already parsed and reports future parses.
  const cdp = await context.newCDPSession(panel);
  const parsed: string[] = [];
  cdp.on("Debugger.scriptParsed", ({ url }) => parsed.push(url));
  await cdp.send("Debugger.enable");
  const count = (name: string) => parsed.filter(url => url.endsWith("/" + name)).length;
  expect(count("sidepanel.js")).toBe(1);
  expect(count("chunks/GraphView.js")).toBe(0);
  await explore(panel, "graph");
  await expect(panel.locator(".graph-view canvas").first()).toBeVisible();
  expect(count("chunks/GraphView.js")).toBe(1);
  await cdp.detach();
});
