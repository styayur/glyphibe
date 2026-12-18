// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LearningView, type LearningViewProps } from "../src/panel/LearningView";
import { expansions, graphFocus, graphLabel, preferredDepth, readableError, scaleTarget, selectedTarget, term } from "../src/panel/reader";
import { indexGraph, type GraphNode } from "../src/shared/graph";
import type { LearningAnchor, LearningExplanation, RangeAnalysis, SymbolRef } from "../src/shared/learning";
import type { GitHubContext } from "../src/shared/protocol";

const span = { path: "src/账本.py", start_line: 2, end_line: 2, start_column: 5, end_column: 10,
  start_byte: 20, end_byte: 25 };
const anchor: LearningAnchor = {
  id: "hidden-anchor", scale: "token", status: "complete",
  snapshot: { repository: "demo", revision: "initial", path: span.path, content_hash: "hidden-hash" },
  primary: span, spans: [span], token_id: "identifier", symbol: null, statement_ids: [],
  block_ids: ["scope-id"], file_id: null, architecture_id: null, candidates: [], notes: ["technical-note"],
};
const callable: SymbolRef = { id: "target", kind: "function", key: null, name: "calculate",
  scope: "", path: span.path, span, resolved: true, note: "" };
function indexed(nodes: Record<string, GraphNode>) {
  return indexGraph({ schema_version: 1, repository: "demo", revision: "initial", nodes, edges: [], diagnostics: [], stats: {} });
}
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
    const html = render({ title: "<script>name</script>", anchor: { ...anchor, symbol: callable },
      presentation: { ...explanation.presentation!, role: "function_name" } });
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("谁调用了它");
    expect(html).not.toContain("阅读所在代码块");
  });

  it("keeps unresolved call sites out of caller and callee tracing", () => {
    const caller = { id: "caller", kind: "function", label: "pipeline", source: span } as GraphNode;
    const graph = indexed({ caller });
    for (const symbol of [null, { ...callable, resolved: false }, { ...callable, span: null }]) {
      const target = { ...anchor, symbol };
      const html = render({ anchor: target, presentation: { ...explanation.presentation!, role: "function_name" } });
      expect(html).not.toContain("谁调用了它");
      expect(html).toContain("阅读所在代码块");
      expect(graphFocus(graph, target)).toBeNull();
    }
  });

  it("uses the resolved definition bytes, including paginated results, and never guesses a missing or ambiguous target", () => {
    const left = { id: "left", kind: "function", label: "calculate", source: { ...span, start_byte: 4, end_byte: 14 } } as GraphNode;
    const right = { ...left, id: "right", source: { ...span, start_byte: 16, end_byte: 48 } };
    const reference = { ...anchor, primary: { ...span, start_byte: 80, end_byte: 89 }, symbol: callable };
    const graph = indexed({ left });
    expect(graphFocus(graph, reference)).toBeNull();
    expect(graphFocus(graph, reference, right)?.id).toBe("right");
    graph.bySource.push(right);
    expect(graphFocus(graph, reference)?.id).toBe("right");
    expect(graphFocus(graph, { ...anchor, scale: "block", primary: right.source })?.id).toBe("right");
    graph.bySource.push({ ...right, id: "duplicate" });
    expect(graphFocus(graph, reference)).toBeNull();
  });

  it("translates only generated graph labels without rewriting symbols or directory names", () => {
    const tags = ["glyphibe:derived-structure"];
    expect(graphLabel({ tags, kind: "domain", label: "Repository" }, "zh")).toBe("仓库");
    expect(graphLabel({ tags, kind: "component", label: "Directory Repository/数据" }, "zh")).toBe("目录 Repository/数据");
    expect(graphLabel({ tags, kind: "cluster", label: "Unnamed cluster 12" }, "zh")).toBe("未命名聚类 12");
    expect(graphLabel({ tags, kind: "domain", label: "Repository" }, "en")).toBe("Repository");
    expect(graphLabel({ tags: [], kind: "domain", label: "Repository" }, "zh")).toBe("Repository");
    expect(graphLabel({ tags, kind: "function", label: "Repository" }, "zh")).toBe("Repository");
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
    expect(readableError("Cache update failed", "zh")).toContain("旧数据");
    expect(readableError("Session cleanup failed", "en")).toContain("revoke");
    expect(readableError("GitHub API rate limit reached", "zh")).toContain("速率限制");
  });
});
