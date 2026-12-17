// SPDX-License-Identifier: MPL-2.0
import { useState } from "react";
import type { SourceSpan } from "../shared/graph";
import type { SnapshotId } from "../shared/learning";
import type { Language } from "../shared/i18n";

export interface LocalEvidence {
  schema_version: number;
  snapshot: SnapshotId;
  line: number;
  operations: { accesses: { symbol: { id: string; name: string } | null; span: SourceSpan;
    annotation?: { span: SourceSpan; spelling: string }; call_result?: "assigned" | "argument" | "returned" }[] }[];
  data_flow: { origin: SourceSpan; read: SourceSpan; symbol_id: string }[];
  control_flow: { from: SourceSpan; to: SourceSpan | null; kind: string; exits_scope: boolean }[];
  truncated: boolean;
}

const paths: Record<string, [string, string]> = {
  true: ["If true", "条件成立"], false: ["If false", "条件不成立"],
  loop_body: ["Enter loop", "进入循环"], loop_exit: ["Leave loop", "退出循环"],
  loop_back: ["Repeat", "再次循环"], return: ["Return", "返回"],
  break: ["Break", "跳出循环"], continue: ["Continue", "继续循环"],
  throw: ["Throw", "抛出异常"], catch: ["Catch", "捕获异常"],
};

export function LocalFlow({ language, load, reveal }: {
  language: Language; load: () => Promise<LocalEvidence>; reveal: (span: SourceSpan) => void;
}) {
  const zh = language === "zh";
  const [view, setView] = useState<LocalEvidence | "busy" | "unknown" | null>(null);
  const link = (span: SourceSpan) =>
    <button className="link" onClick={() => reveal(span)}>L{span.start_line}</button>;
  const evidence = typeof view === "object" ? view : null;
  const symbols = new Map(evidence?.operations.flatMap(op => op.accesses.flatMap(a =>
    a.symbol ? [[a.symbol.id, a.symbol.name] as const] : [])));
  const accesses = evidence?.operations.flatMap(o => o.accesses) ?? [];
  const typed = new Map(accesses.flatMap(a => a.annotation && a.symbol
    ? [[a.symbol.id, { name: a.symbol.name, ...a.annotation }] as const] : []));
  const consumers = {
    assigned: zh ? "调用结果被赋值" : "The call result is assigned",
    argument: zh ? "结果传入另一次调用" : "The result goes into another call",
    returned: zh ? "调用结果直接返回" : "The result is returned directly",
  };
  const branches = evidence?.control_flow.filter(edge => paths[edge.kind]) ?? [];
  return <details className="local-flow" onToggle={e => {
    if (!e.currentTarget.open || view) return;
    setView("busy");
    void load().then(setView, () => setView("unknown"));
  }}>
    <summary>{zh ? "值从哪里来？接下来会走哪条路？" : "Where do values come from and what paths can follow?"}</summary>
    {view === "busy" && <p role="status">{zh ? "正在检查附近的语句…" : "Checking nearby statements…"}</p>}
    {view === "unknown" && <p>{zh ? "无法核实完整源码，请刷新后再试。" : "Could not verify a complete source. Refresh to try again."}</p>}
    {evidence && <>
      <p className="note">{zh ? "根据附近代码推断。实际值和执行路径取决于运行环境。" :
        "Possible paths in the surrounding code. Actual values and paths depend on the run."}</p>
      {Array.from(typed, ([id, value]) => <p key={id}>
        <code>{value.name}</code>{zh ? " 标注类型为 " : " is annotated as "}<code>{value.spelling}</code> · {link(value.span)}
      </p>)}
      {accesses.map((a, i) => a.call_result && <p key={i}>{link(a.span)} · {consumers[a.call_result]}</p>)}
      {evidence.data_flow.map(({ origin, read, symbol_id }, i) => <p key={i}>
        <code>{symbols.get(symbol_id)}</code>{" · "}{link(origin)}{" → "}{link(read)}
        {zh ? " 可能读到这个值" : " may read this value"}</p>)}
      {!evidence.data_flow.length && <p>{zh ? "未能确定局部值的来源。" : "Local value origins are unknown."}</p>}
      {branches.map((edge, i) => <p key={i}>
        {link(edge.from)}{" · "}{paths[edge.kind][zh ? 1 : 0]}{" → "}
        {edge.to ? link(edge.to) : edge.exits_scope ? zh ? "离开当前范围" : "leave scope" : "?"}
      </p>)}
      {evidence.truncated && <p className="warning">{zh ? "达到显示上限，部分关系未列出。" :
        "Some relationships are missing because the analysis reached its limit."}</p>}
    </>}
  </details>;
}
