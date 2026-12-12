// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LearningView, type LearningViewProps } from "../src/panel/LearningView";
import { expansions, preferredDepth, readableError, scaleTarget, selectedTarget, term } from "../src/panel/reader";
import type { LearningAnchor, LearningExplanation, RangeAnalysis } from "../src/shared/learning";
import type { GitHubContext } from "../src/shared/protocol";

const span = { path: "src/账本.py", start_line: 2, end_line: 2, start_column: 5, end_column: 10,
  start_byte: 20, end_byte: 25 };
const anchor: LearningAnchor = {
  id: "hidden-anchor", scale: "token", status: "complete",
  snapshot: { repository: "demo", revision: "initial", path: span.path, content_hash: "hidden-hash" },
  primary: span, spans: [span], token_id: "identifier", symbol: null, statement_ids: [],
  block_ids: ["scope-id"], file_id: null, architecture_id: null, candidates: [], notes: ["technical-note"],
};
const explanation: LearningExplanation = {
  scale: "token", anchor, depth: 1, language: "zh", title: "total",
  summary: "这里引用当前函数中的值。",
  evidence: { kind: "observed", method: "technical-method", sources: [span], note: "", limitations: [] },
  presentation: {
    version: 1, kind: null, role: "local_variable", example: null, truncated: false,
    uncertainties: ["暂时无法确认定义。"],
    parts: [{ kind: "context", text: "return total", detail: "把 total 返回给调用方。", span }],
  },
  knowledge: [{ id: "term-id", label: "作用域", description: "可以访问一个名称的范围。", evidence: "", prerequisites: [] }],
  navigation: [], limitations: ["technical-note"], sections: [],
};
const noop = () => {};
function render(changes: Partial<LearningExplanation> = {}) {
  const result = { ...explanation, ...changes };
  const props: LearningViewProps = {
    anchor: result.anchor, explanation: result, range: null, depth: result.depth, language: "zh", loading: false,
    error: null, notice: null, source: "DO_NOT_RENDER_BEFORE_EVIDENCE", onDepth: noop, onScale: noop,
    onOpen: noop, onReveal: noop, onIntent: noop, onConcept: noop,
  };
  return renderToStaticMarkup(createElement(LearningView, props));
}

describe("Lucidity reading surface", () => {
  it("shows the meaning, contextual usage, knowledge term and warning without technical fields", () => {
    const html = render();
    expect(html).toContain("这里引用当前函数中的值。");
    expect(html).toContain("把 total 返回给调用方。");
    expect(html).toContain("暂时无法确认定义。");
    expect(html).toContain("作用域");
    expect(html).not.toMatch(/DO_NOT_RENDER|hidden-|technical-|term-id|local_variable|scope-id/);
    expect(html.indexOf("这里引用")).toBeLessThan(html.indexOf("作用域"));
    expect(html).toContain("阅读所在代码块");
    expect(html).not.toContain("谁调用了它");
  });

  it("escapes hostile names and uses role-specific actions for a callable", () => {
    const html = render({ title: "<script>name</script>", presentation: { ...explanation.presentation!, role: "function_name" } });
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("谁调用了它");
    expect(html).not.toContain("阅读所在代码块");
  });

  it("retains the previous protocol and does not treat examples as source evidence", () => {
    const html = render({ presentation: undefined, sections: [{ id: "old", title: "语法", body: "旧版语法说明", evidence: [] }] });
    expect(html).toContain("旧版语法说明");
    const withExample = render({ presentation: { ...explanation.presentation!, role: "keyword", example: "return 42" } });
    expect(withExample).toContain("示例（非实际源码）");
    expect(withExample).toContain("return 42");
    expect(withExample).not.toContain("source-peek");
  });

  it("preserves only explicit valid depths", () => {
    expect([undefined, null, 0, 1, 1.5, 2, 3, 4, 5, "3"].map(preferredDepth)).toEqual([1, 1, 1, 1, 1, 2, 3, 4, 1, 1]);
  });

  it("retains UTF-16 origin and full line ranges across scales", () => {
    const range = { snapshot: anchor.snapshot, scope: "selection", anchors: [anchor],
      requested: { start_line: 2, start_column: 9, end_line: 2, end_column: 14, unit: "utf16_code_unit" } } as RangeAnalysis;
    const context = { startColumn: 9 } as GitHubContext;
    const token = selectedTarget(context, range);
    expect(token).toMatchObject({ scale: "token", line: 2, column: 9, unit: "utf16_code_unit", end_column: 14 });
    const file = { ...anchor, scale: "file" as const, primary: { ...span, start_line: 1, end_line: 50 } };
    expect(scaleTarget(file, token, "block")).toMatchObject({ line: 2, column: 9, unit: "utf16_code_unit" });
    range.requested.end_line = 11;
    const lines = selectedTarget(context, range);
    expect(lines).toEqual({ path: span.path, scale: "line", line: 2, end_line: 11 });
    expect(scaleTarget(file, lines, "line")).toEqual(lines);
  });

  it("maps internal terms and keeps budget, authentication, and rate errors distinct", () => {
    expect(term(expansions, "import_context", "zh")).toBe("相关导入");
    expect(readableError("Graph time budget reached", "zh")).toContain("60 秒");
    expect(readableError("Repository analysis requires read-only authorization", "zh")).toContain("授权");
    expect(readableError("GitHub API rate limit reached", "zh")).toContain("速率限制");
  });
});
