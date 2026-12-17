// SPDX-License-Identifier: MPL-2.0
import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("inspect a local line before opening a graph and follow system appearance", async ({ page }, info) => {
  const range = process.env.GLYPHIBE_TEST_RANGE
    ? JSON.parse(await readFile(process.env.GLYPHIBE_TEST_RANGE, "utf8"))
    : {
      snapshot: { path: "main.py" },
      requested: { start_line: 23, end_line: 23 },
      effective: [
        { start_line: 1, end_line: 1, reasons: ["import_context"] },
        { start_line: 2, end_line: 2, reasons: ["import_context"] },
        { start_line: 22, end_line: 22, reasons: ["enclosing_block"] },
        { start_line: 23, end_line: 23, reasons: ["other_explicit_reason"] },
      ],
      coverage: { complete: true, analyzed_statements: 2, notes: [] },
      statements: [
        { id: "context", span: { start_line: 1, end_line: 1 }, text: "import helpers", reads: [], writes: [], calls: [] },
        { id: "chosen", span: { start_line: 23, end_line: 23 }, text: "base = calculate(value)",
          reads: [{ name: "calculate" }, { name: "value" }], calls: [{ name: "calculate" }], writes: [] },
      ],
      tokens: [{ text: "base", is_declaration: true, statement_ids: ["chosen"] }],
      limitations: [],
    };
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(result => {
    Object.assign(window, {
      isTauri: true,
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
      __TAURI_INTERNALS__: {
        transformCallback: () => 1,
        invoke: async (cmd: string, args: { startLine: number; endLine: number }) => {
          if (cmd === "startup_repository") return null;
          if (cmd.startsWith("plugin:event|")) return 1;
          if (cmd === "open_learning_range" && args.startLine === 23 && args.endLine === 23) return result;
          throw new Error("Unexpected request " + cmd);
        },
      },
    });
  }, range);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Appearance & language" }).click();
  await page.getByLabel("Theme", { exact: true }).selectOption("system");
  await expect(root).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveAttribute("data-theme", "light");
  await page.getByLabel("Language", { exact: true }).selectOption("zh");
  await page.keyboard.press("Escape");
  await expect(page.locator("#preferences")).toBeHidden();
  await page.getByText("读取文件行范围").click();
  await page.getByLabel("起始行").fill("23");
  await page.getByLabel("结束行").fill("23");
  await page.getByRole("button", { name: "选择源码文件" }).click();
  const statement = page.getByRole("article");
  await expect(statement).toHaveCount(1);
  await expect(statement).toContainText("L23 · base = calculate(value)");
  await expect(statement.locator("dd")).toHaveText(["calculate, value", "calculate", "base"]);
  await expect(page.getByText(/运行时的值/)).toBeVisible();
  await page.screenshot({ path: info.outputPath("desktop-line.png") });
  await page.getByText("分析范围与限制").click();
  await expect(page.getByText(/有效范围/)).toContainText("1–2");
  await expect(page.getByText(/有效范围/)).toHaveText("有效范围 1–2, 22, 23");
  expect(errors).toEqual([]);
});
