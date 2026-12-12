// SPDX-License-Identifier: MPL-2.0
import type { BrowserContext, Page } from "@playwright/test";
import { expect, selectToken, test } from "./fixtures";
import { installProbe } from "./probe";

async function read(context: BrowserContext, id: string, path: string, lines: string[], range: string,
  settings: Record<string, unknown> = {}, physicalLines?: number[]) {
  const url = "https://github.com/example/reading/blob/abcd/src/" + path;
  const page = await context.newPage();
  await page.route(url, (route) => route.fulfill({ contentType: "text/html", body:
    '<meta charset="utf-8"><div class="react-code-lines">' + lines.map((row, i) =>
      '<div class="react-file-line" data-line-number="' + (physicalLines?.[i] ?? i + 1) + '">' +
      row.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;") + "</div>").join("") + "</div>" }));
  await context.serviceWorkers()[0].evaluate((prefs) => chrome.storage.local.set(prefs), settings);
  await page.goto(url + range);
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 320, height: 720 });
  await installProbe(panel);
  await panel.goto("chrome-extension://" + id + "/sidepanel.html");
  return { page, panel };
}

async function noGraph(panel: Page) {
  const probe = await panel.evaluate(() => window.focusProbe);
  expect(probe.peakWorkers).toBe(1);
  expect(probe.events.map((e) => e.method)).not.toContain("session/new");
  expect(probe.events.map((e) => e.method)).not.toContain("session/finish");
}

async function visibleMeaning(panel: Page) {
  await expect(panel.locator(".lead")).toBeInViewport({ ratio: 1 });
  await expect(panel.locator(".range-controls")).toBeHidden();
  await expect(panel.locator(".source-peek")).toHaveCount(0);
  await expect(panel.locator("body")).not.toContainText(/enclosing_block|import_context|config_entry|repository_projection|utf16_code_unit|[0-9a-f]{64}/, { useInnerText: true });
  expect(await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test("D1 answers the operation, D2–D4 change the answer, and source evidence is one action away", async ({ context, extensionId }) => {
  const { page, panel } = await read(context, extensionId, "cart.py",
    ["def cart(total, price, quantity):", "    total += price * quantity", "    return total"], "#L2", { language: "zh" });
  await expect(panel.locator(".learning-view[data-depth='1'] .lead")).toContainText("total");
  await expect(panel.locator(".lead")).toContainText(/price.*quantity/);
  await expect(panel.locator(".lead")).toContainText(/乘|积/);
  await visibleMeaning(panel);
  await expect(panel.locator(".parts .read")).toContainText(["price", "quantity"]);
  await expect(panel.locator(".parts .read_write")).toContainText("total");
  const texts = new Set([await panel.locator(".lead").innerText()]);
  for (const level of [2, 3, 4]) {
    await panel.locator(".depth-picker [aria-checked=true]").press("ArrowRight");
    await expect(panel.locator(".learning-view")).toHaveAttribute("data-depth", String(level));
    texts.add(await panel.locator(".lead").innerText());
  }
  expect(texts.size).toBe(4);
  await panel.locator(".evidence summary").click();
  await expect(panel.locator(".source-peek")).toContainText("total += price * quantity");
  await panel.locator(".read .part").filter({ hasText: "price" }).click();
  await expect(panel.locator(".dictionary")).toBeVisible();
  await expect(panel.locator("h2").first()).toHaveText("price");
  await expect(page.locator(".glyphibe-flash")).not.toHaveCount(0);
  await noGraph(panel);
});

test("a verified local definition takes one click and preserves the selected depth", async ({ context, extensionId }) => {
  const { page, panel } = await read(context, extensionId, "score.py",
    ["def score(price):", "    total = price * 2", "    return total"], "", { depth: 3 });
  await selectToken(page, 3, "total");
  await expect(panel.locator(".learning-view[data-depth='3'] .object-head h2")).toHaveText("total");
  await panel.getByRole("button", { name: /Go to definition/ }).click();
  await expect(panel.locator(".meta-row")).toContainText("score.py:2");
  await expect(panel.locator(".learning-view")).toHaveAttribute("data-depth", "3");
  await selectToken(page, 3, "return");
  await expect(panel.locator(".object-head h2")).toHaveText("return");
  await expect(panel.locator(".example")).toContainText("return");
  await panel.locator(".terms button").first().click();
  await expect(panel.locator(".terms .concept")).toBeVisible();
  await noGraph(panel);
});

test("range, enclosing function, outline and map stay local until requested", async ({ context, extensionId }) => {
  const { panel } = await read(context, extensionId, "orders.py",
    ["import math", "def total(items):", "    result = 0", "    for price in items:", "        if price > 0:",
      "            result += math.floor(price)", "    return result"], "#L3-L7");
  const parts = panel.locator(".parts");
  await expect(panel.locator(".learning-view[data-scale=line] .meta-row")).toContainText("3–7");
  await expect(parts.first()).toContainText("result");
  await expect(parts.first()).toContainText("floor");
  await expect(parts.first().locator(".output")).toContainText(/Return result to the caller/i);
  await panel.getByRole("radio", { name: "Block", exact: true }).click();
  await expect(panel.locator(".learning-view[data-scale=block] .input").first()).toContainText("items");
  await expect(panel.locator(".output").first()).toContainText("result");
  await expect(panel.locator(".loop").first()).toContainText("items");
  await expect(panel.locator(".branch").first()).toContainText("price");
  await panel.getByRole("radio", { name: "File", exact: true }).click();
  await expect(panel.locator(".outline")).toContainText("total");
  await panel.getByRole("radio", { name: "Architecture", exact: true }).click();
  await expect(panel.locator(".map")).toContainText("math");
  await noGraph(panel);
});

test("Chinese TOML reading preserves strings, table membership, value type and uncertainty", async ({ context, extensionId }) => {
  const { panel } = await read(context, extensionId, ".codeforge.toml",
    ["[commands.syntax]", 'program = "python"', 'args = ["example.py", "typecheck"]', "timeout_secs = 9",
      "[commands.test]", 'program = "python"', 'args = ["-m", "pytest"]', "[commands.build]", 'program = "python"'],
    "#L3", { language: "zh" });
  await visibleMeaning(panel);
  await expect(panel.locator(".lead")).toContainText(/commands.syntax.*args.*字符串数组.*example.py.*typecheck.*可能.*Python/);
  await expect(panel.locator(".warning")).toContainText(/不执行.*路径/);
  await expect(panel.locator(".context")).toContainText('program = "python"');
  await panel.getByRole("radio", { name: "文件" }).click();
  await expect(panel.locator(".outline .table")).toHaveCount(3);
  await expect(panel.locator(".outline .entry")).toHaveCount(6);
  await expect(panel.locator(".outline [aria-current=location]")).toContainText("example.py");
  await expect(panel.locator(".outline")).toContainText("整数");
  await noGraph(panel);
});

test("partial pages keep the warning in view", async ({ context, extensionId }) => {
  const { panel } = await read(context, extensionId, "slice.ts", ["let value = 1;", "value += 2;", "value = 4;"], "#L2", {}, [1, 2, 4]);
  await expect(panel.locator(".meta-row")).toContainText("slice.ts:2");
  await expect(panel.locator(".warning").first()).toBeInViewport();
  await expect(panel.locator(".warning").first()).toContainText(/only part of (the|this) source|source is incomplete|not fully covered/i);
  await noGraph(panel);
});

test("Unicode, long names and paths fit narrow panels in both themes", async ({ context, extensionId }) => {
  const name = "金额" + "detail".repeat(25);
  const { panel } = await read(context, extensionId, "folder/".repeat(23) + "records.ts",
    ['const label = "📚";', "const " + name + " = label + suffix;"], "#L2", { language: "zh" });
  for (const colorScheme of ["light", "dark"] as const) {
    await panel.emulateMedia({ colorScheme });
    for (const width of [320, 360, 480, 600]) {
      await panel.setViewportSize({ width, height: 855 });
      await visibleMeaning(panel);
      await expect(panel.locator(".learning-view")).toContainText("金额");
    }
  }
  await noGraph(panel);
});

test("callers and possible impact keep the selected function distinct from its caller", async ({ context, extensionId }) => {
  const { page, panel } = await read(context, extensionId, "pipeline.py",
    ["def calculate(n):", "    return n * 2", "", "def pipeline(n):", "    return calculate(n)"], "");
  await selectToken(page, 1, "calculate");
  await expect(panel.locator(".object-head h2")).toHaveText("calculate");
  await noGraph(panel);
  await panel.getByRole("button", { name: "Who calls this function?" }).click();
  await expect(panel.locator(".trace h2")).toContainText("calculate");
  await expect(panel.locator(".trace .row-button").filter({ hasText: "Called by" })).toContainText("pipeline");
  await panel.locator(".back").click();
  await panel.getByRole("radio", { name: "Block", exact: true }).click();
  await panel.locator(".next").getByRole("button", { name: "What could a change affect?" }).click();
  await expect(panel.locator(".trace .counts")).toBeVisible();
  await expect(panel.locator(".trace")).toContainText("cannot predict what will break");
  await expect(panel.locator(".trace .row-label").filter({ hasText: "pipeline" }).first()).toBeVisible();
});

test("opt-in TS parameter references distinguish a read from an update without a graph", async ({ context, extensionId }) => {
  const { page, panel } = await read(context, extensionId, "inc.ts",
    ["function inc(n: number) {", "  n += 1;", "  return n;", "}"], "");
  await selectToken(page, 2, "n");
  await expect(panel.locator(".object-head h2")).toHaveText("n");
  await panel.locator(".references summary").click();
  await expect(panel.locator(".references")).toContainText(/Read & write .*L2/);
  await expect(panel.locator(".references")).toContainText(/Read .*L3/);
  await noGraph(panel);
});

test("a soft file visit cannot inherit the last blob's identity or visibility", async ({ context, extensionId }) => {
  const { page, panel } = await read(context, extensionId, "old.py", ["count = 1"], "#L1");
  await expect(panel.locator(".lead")).toContainText("count");
  const commit = "b".repeat(40);
  await page.evaluate((revision) => {
    const script = document.createElement("script");
    script.type = "application/json";
    script.dataset.target = "react-app.embeddedData";
    script.textContent = JSON.stringify({ payload: {
      codeViewLayoutRoute: { repo: { name: "reading", ownerLogin: "example", private: false },
        refInfo: { name: "abcd", currentOid: "a".repeat(40) } },
      codeViewBlobLayoutRoute: { path: "src/old.py", blob: { language: "python", truncated: true } },
    } });
    document.body.append(script);
    history.pushState({}, "", "/example/reading/blob/" + revision + "/src/new.ts#L1");
    document.querySelector(".react-file-line")!.textContent = "const total = 2;";
  }, commit);
  await expect(panel.locator(".breadcrumb")).toContainText("new.ts");
  await expect(panel.locator(".lead")).toContainText("total");
  const current = await context.serviceWorkers()[0].evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: "https://github.com/*" });
    return (await chrome.tabs.sendMessage(tab.id!, { type: "context/request" })).context;
  });
  expect(current).toMatchObject({ path: "src/new.ts", commit, ref: commit, language: "typescript",
    sourcePartial: false, privateView: null });
  await noGraph(panel);
});
