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
      blocks: [
        { kind: "module", name: "main.py", span: { start_line: 1, end_line: 36 } },
        { kind: "function", name: "pipeline", span: { start_line: 22, end_line: 24 } },
      ],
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
  const helpers = process.env.GLYPHIBE_TEST_FUNCTION
    ? JSON.parse(await readFile(process.env.GLYPHIBE_TEST_FUNCTION, "utf8"))
    : {
      snapshot: { path: "helpers.py" },
      requested: { start_line: 14, end_line: 15 },
      effective: [{ start_line: 14, end_line: 15 }],
      coverage: { complete: true, analyzed_statements: 1, notes: [] },
      blocks: [{ kind: "function", name: "floor", span: { start_line: 14, end_line: 15 } }],
      statements: [{ id: "body", span: { start_line: 15, end_line: 15 },
        text: "return value if value > 0 else 0", reads: [{ name: "value" }], calls: [], writes: [] }],
      tokens: [], limitations: [],
    };
  await page.addInitScript(({ range, helpers }) => {
    Object.assign(window, {
      isTauri: true,
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
      __TAURI_INTERNALS__: {
        transformCallback: () => 1,
        invoke: async (cmd: string, args: { startLine: number; endLine: number }) => {
          if (cmd === "startup_repository") return null;
          if (cmd.startsWith("plugin:event|")) return 1;
          if (cmd === "open_learning_range" && args.startLine === 23 && args.endLine === 23) return range;
          if (cmd === "open_learning_range" && args.startLine === 14 && args.endLine === 15) return helpers;
          throw new Error("Unexpected request " + cmd);
        },
      },
    });
  }, { range, helpers });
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
  await expect(page.getByText("所在函数 pipeline · L22")).toBeVisible();
  await expect(statement).toContainText("L23 · base = calculate(value)");
  await expect(statement.locator("dd")).toHaveText(["calculate, value", "calculate", "base"]);
  await expect(page.getByText(/运行时的值/)).toBeVisible();
  await page.screenshot({ path: info.outputPath("desktop-line.png") });
  await page.getByText("分析范围与限制").click();
  await expect(page.getByText(/有效范围/)).toContainText("1–2");
  await expect(page.getByText(/有效范围/)).toHaveText("有效范围 1–2, 22, 23");
  await page.getByLabel("起始行").fill("14");
  await page.getByLabel("结束行").fill("15");
  await page.getByRole("button", { name: "选择源码文件" }).click();
  await expect(page.getByText("helpers.py · L14–15")).toBeVisible();
  await expect(page.getByText("所在函数 floor · L14")).toBeVisible();
  await expect(page.getByText("所在函数 pipeline · L22")).toHaveCount(0);
  await expect(statement).toContainText("L15 · return value if value > 0 else 0");
  await expect(page.getByText(/有效范围/)).toBeHidden();
  expect(errors).toEqual([]);
});
