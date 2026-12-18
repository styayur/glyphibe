// SPDX-License-Identifier: MPL-2.0
// Only translate kernel vocabulary here. Source text, names and paths are data.
import type { GraphNode, IndexedGraph, SourceSpan } from "../shared/graph";
import { nodeAt } from "../shared/graph";
import type { Language } from "../shared/i18n";
import { messages } from "../shared/i18n";
import type { AnalysisProfile, AnalysisScopeKind, ExpansionReason, LearningAnchor, LearningTarget,
  PartKind, PanelRange, Scale, TokenRole } from "../shared/learning";
import type { GitHubContext } from "../shared/protocol";

export type Theme = "light" | "dark" | "system";
export type Intent = "explain" | "learn" | "structure" | "trace" | "impact";
export type Direction = "upstream" | "downstream" | "both";
type Terms<T extends string> = Record<T, [string, string]>;

export function term<T extends string>(labels: Terms<T>, key: T, language: Language) {
  return labels[key]?.[language === "zh" ? 1 : 0] ?? messages[language].statusUnknown;
}

export const partLabels: Terms<PartKind> = {
  read: ["Read", "读取"], write: ["Write", "写入"], read_write: ["Read & write", "读写"],
  call: ["Call", "调用"], operator: ["Operator", "运算符"], input: ["Input", "输入"],
  output: ["Output", "输出"], step: ["Step", "步骤"], branch: ["Branch", "分支"],
  loop: ["Loop", "循环"], definition: ["Definition", "定义"], import: ["Import", "导入"],
  export: ["Export", "导出"], table: ["Table", "配置表"], entry: ["Field", "字段"], context: ["Context", "上下文"],
};

export const roles: Terms<TokenRole> = {
  keyword: ["Keyword", "关键字"], identifier: ["Name", "名称"], type_identifier: ["Type", "类型"],
  function_name: ["Function", "函数"], method_name: ["Method", "方法"], parameter: ["Parameter", "参数"],
  local_variable: ["Local variable", "局部变量"], member: ["Member", "成员"], import_name: ["Imported name", "导入名称"],
  operator: ["Operator", "运算符"], number_literal: ["Number", "数字"], string_literal: ["String", "字符串"],
  boolean_literal: ["Boolean", "布尔值"], null_literal: ["Null", "空值"], comment: ["Comment", "注释"],
  punctuation: ["Punctuation", "标点"], config_key: ["Field", "配置字段"], config_value: ["Value", "配置值"],
  unknown: ["Token", "词"],
};

export const scopes: Terms<AnalysisScopeKind> = {
  selection: ["Selection", "选区"], line_range: ["Lines", "行范围"], enclosing_block: ["Enclosing block", "所在代码块"],
  file: ["File", "文件"], repository: ["Repository", "仓库"],
};

export const profiles: Terms<AnalysisProfile> = {
  focused: ["Focused", "局部分析"], full_file: ["Whole file", "整份文件"], repository_projection: ["Repository view", "仓库视图"],
};

export const expansions: Terms<ExpansionReason> = {
  enclosing_block: ["Enclosing block", "所在代码块"], declaration_context: ["Declaration", "相关声明"],
  import_context: ["Import", "相关导入"], referenced_symbol: ["Referenced definition", "引用的定义"],
  control_flow_context: ["Control flow", "控制流"], configuration_table: ["Table", "配置表"],
  other_explicit_reason: ["Requested source", "指定的源码"],
};

export function preferredDepth(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 4 ? value : 1;
}

export function selectedTarget(context: GitHubContext, range: PanelRange): LearningTarget {
  const { start_line: line, end_line, start_column: column, end_column, unit } = range.requested;
  const path = range.snapshot.path;
  if (range.scope === "enclosing_block") return { path, scale: "block", line };
  if (range.scope === "selection" && line === end_line && context.startColumn != null &&
    range.anchors.some((anchor) => anchor.scale === "token")) {
    return { path, line, end_line, scale: "token", column, end_column, unit };
  }
  return { path, scale: "line", line, end_line };
}

// Keep the user's original point when zooming back in from a wider view.
export function scaleTarget(anchor: LearningAnchor, origin: LearningTarget | null, scale: Scale, range?: PanelRange | null): LearningTarget {
  const span = anchor.primary;
  const point = origin?.path === span.path ? origin : null;
  const path = span.path;
  const line = point?.line ?? span.start_line;
  if (scale === "line") return { path, scale, line, end_line: point?.end_line ?? line };
  if (scale === "token" && point?.column == null && range?.snapshot.content_hash === anchor.snapshot.content_hash &&
    range.snapshot.path === path) {
    const first = range.tokens.find((token) => token.span.start_line === line);
    if (first) return spanTarget(first.span, "token");
  }
  if (scale === "token" || scale === "block") {
    return { path, scale, line, column: point?.column ?? 0, unit: point?.unit ?? "utf8_byte" };
  }
  return { path, scale, line };
}

export function spanTarget(span: SourceSpan, scale: Scale): LearningTarget {
  return { path: span.path, scale, line: span.start_line, column: Math.max(0, span.start_column - 1),
    unit: "utf8_byte", ...(scale === "line" ? { end_line: span.end_line } : {}) };
}

export function graphLabel(node: Pick<GraphNode, "label" | "kind" | "tags">, language: Language): string {
  const { label, kind } = node;
  if (language !== "zh" || !node.tags?.includes("glyphibe:derived-structure")) return label;
  if (kind === "domain" && label === "Repository") return "仓库";
  if (kind === "component" && label.startsWith("Directory ")) return "目录 " + label.slice("Directory ".length);
  if (kind === "cluster") return label.replace(/^Unnamed cluster (\d+)$/, "未命名聚类 $1");
  return label;
}

export function resolvedCallable(anchor: LearningAnchor) {
  const symbol = anchor.symbol;
  return !!(symbol?.resolved && symbol.span && (symbol.kind === "function" || symbol.kind === "method"));
}

// A call site's enclosing function is the caller, never a fallback for a
// missing callee. A paginated search result must pass the same checks.
export function graphFocus(graph: IndexedGraph, anchor: LearningAnchor, extra?: GraphNode | null): GraphNode | null {
  const candidates = extra?.source && !graph.summary.nodes[extra.id] ? [...graph.bySource, extra] : graph.bySource;
  const span = anchor.primary;
  if (anchor.scale === "file" || anchor.scale === "architecture") {
    return candidates.find((node) => node.kind === "file" && node.source?.path === span.path && node.change !== "removed") ?? null;
  }
  if (anchor.scale === "token") {
    const symbol = anchor.symbol;
    if (!symbol?.resolved || !symbol.span || !(resolvedCallable(anchor) || symbol.kind === "class")) return null;
    const target = symbol.span;
    const matches = candidates.filter((node) => node.change !== "removed" &&
      node.kind === (symbol.kind === "class" ? "class" : "function") && node.label === symbol.name &&
      node.source?.path === target.path && node.source.start_byte <= target.start_byte && node.source.end_byte >= target.end_byte);
    return matches.length === 1 ? matches[0] : null;
  }
  if (anchor.scale === "block") {
    const matches = candidates.filter((node) => node.change !== "removed" &&
      (node.kind === "function" || node.kind === "class" || node.kind === "block") && node.source?.path === span.path &&
      node.source.start_byte === span.start_byte && node.source.end_byte === span.end_byte);
    return matches.length === 1 ? matches[0] : null;
  }
  const container = candidates.filter((node) => node.change !== "removed" &&
    (node.kind === "function" || node.kind === "class") && node.source?.path === span.path &&
    node.source.start_line <= span.start_line && node.source.end_line >= span.end_line,
  ).sort((a, b) => (a.source!.end_byte - a.source!.start_byte) - (b.source!.end_byte - b.source!.start_byte));
  return container[0] ?? nodeAt(graph, span.path, span.start_line, span.end_line);
}

// Localize known error categories, never rewrite user code embedded in an error.
export function readableError(error: string, language: Language) {
  const t = messages[language];
  if (/60 s graph|Graph time budget/i.test(error)) return t.graphBudget;
  if (/budget|queue is full/i.test(error)) return t.budget;
  if (/outside the observed|not observed|line range|column.*bound/i.test(error)) return t.rangeOutside;
  if (/snapshot changed|authorization changed|stale/i.test(error)) return t.staleDropped;
  if (error === "Cache update failed") return language === "zh"
    ? "无法确认缓存更改。请检查存储空间并重试。旧数据可能残留，重启后旧设置可能恢复。"
    : "Cache change unconfirmed. Check storage and retry. Older data may remain and previous settings may return after restart.";
  if (error === "Session cleanup failed") return language === "zh"
    ? "无法确认会话清理。重启后旧会话可能恢复。请重试并在 GitHub 撤销令牌。"
    : "Session cleanup unconfirmed. The session may return after restart. Retry and revoke the token on GitHub.";
  if (/rate limit/i.test(error)) return t.rateLimited;
  if (/expired|revoked|token verification|invalid token/i.test(error)) return t.tokenExpired;
  if (/not public|read-only token|private repository/i.test(error)) return t.authNeeded;
  if (/forbidden|permission|authorization|access denied/i.test(error)) return t.forbidden;
  if (/not found/i.test(error)) return t.notFound;
  if (/cancelled/i.test(error)) return t.cancelled;
  if (/unsupported|not analyzed|not supported/i.test(error)) return t.unsupported;
  if (/network|could not be reached|service worker|retrieval failed/i.test(error)) {
    return language === "en" ? error : t.networkError;
  }
  return language === "en" || /[\u4e00-\u9fff]/.test(error) ? error : t.unavailable;
}
