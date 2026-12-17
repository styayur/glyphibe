// SPDX-License-Identifier: MPL-2.0
import { useState } from "react";
import type { SourceSpan } from "../shared/graph";
import type { SnapshotId } from "../shared/learning";
import type { Language } from "../shared/i18n";

export interface LocalEvidence {
  schema_version: number;
  snapshot: SnapshotId;
  line: number;
  operations: { kind: string; accesses: { kind: string; symbol: { id: string; name: string } | null; span: SourceSpan;
    annotation?: { span: SourceSpan; spelling: string }; call_result?: "assigned" | "argument" | "returned" }[] }[];
  data_flow: { origin: SourceSpan; read: SourceSpan; symbol_id: string; confidence: string }[];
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

function ValueReading({ evidence, zh, reveal }: {
  evidence: LocalEvidence; zh: boolean; reveal: (span: SourceSpan) => void;
}) {
  const { line, operations, data_flow: links } = evidence;
  const here = (span: SourceSpan) => span.start_line <= line && line <= span.end_line;
  const reads = operations.flatMap(op => op.accesses.filter(a => a.kind === "read")
    .map(a => ({ ...a, operation: op.kind })));
  const incoming = links.filter(edge => here(edge.read));
  const outgoing = links.filter(edge => here(edge.origin) && !here(edge.read));
  const other = links.filter(edge => !here(edge.origin) && !here(edge.read));
  const missing = reads.some(a => here(a.span) && !incoming.some(edge =>
    edge.read.start_byte === a.span.start_byte && edge.symbol_id === a.symbol?.id));
  const link = (span: SourceSpan) => <button className="link" onClick={() => reveal(span)}
    aria-label={zh ? `查看 L${span.start_line}，字节列 ${span.start_column}` :
      `Show L${span.start_line}, byte column ${span.start_column}`}>L{span.start_line}</button>;
  const row = (edge: LocalEvidence["data_flow"][number], i: number) => {
    const { read, origin, symbol_id } = edge;
    const access = reads.find(a => a.symbol?.id === symbol_id && a.span.start_byte === read.start_byte);
    const name = <code>{access?.symbol?.name ?? "?"}</code>;
    const parameter = edge.confidence === "possible_parameter_input";
    const role = access?.operation === "return" ? (zh ? "返回语句" : "return statement")
      : access?.operation === "conditional" ? (zh ? "条件判断" : "condition") : null;
    return <p key={i}>{here(read) ? <>
      {link(read)} · {name}{zh ? " 可能来自 " : " may come from "}
      {parameter && (zh ? "参数 " : "the parameter at ")}{link(origin)}
    </> : <>
      {link(origin)} · {name} → {link(read)}{role && ` (${role})`}
      {zh ? " 可能读到这个值" : " may read this value"}
    </>}</p>;
  };
  return <>
    {incoming.length > 0 && <section>
      <h4>{zh ? `第 ${line} 行用到了什么？` : `What feeds line ${line}?`}</h4>
      {incoming.map(row)}
    </section>}
    {missing && <p className="note">{zh ? `第 ${line} 行读取的部分值还无法确定来源。`
      : `Some reads on line ${line} have no verified local origin.`}</p>}
    {outgoing.length > 0 && <section>
      <h4>{zh ? `改动第 ${line} 行的值后，检查这些位置` : `If the value on line ${line} changes, check these uses`}</h4>
      {outgoing.map(row)}
    </section>}
    {!incoming.length && !outgoing.length && !missing && <p>{zh
      ? `没有找到与第 ${line} 行直接相连的值。这一行仍可能影响其他代码。`
      : `No direct value link was found for line ${line}. Other code may still be affected.`}</p>}
    {other.length > 0 && <details>
      <summary>{zh ? "附近其他语句的值" : "Values on other lines"} ({other.length})</summary>
      {other.map(row)}
    </details>}
  </>;
}

export function LocalFlow({ language, load, reveal }: {
  language: Language; load: () => Promise<LocalEvidence>; reveal: (span: SourceSpan) => void;
}) {
  const zh = language === "zh";
  const [view, setView] = useState<LocalEvidence | "busy" | "unknown" | null>(null);
  const link = (span: SourceSpan) =>
    <button className="link" onClick={() => reveal(span)}>L{span.start_line}</button>;
  const evidence = typeof view === "object" ? view : null;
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
      {evidence.truncated && <p className="warning">{zh ? "分析已达上限，可能还有其他来源或用法。" :
        "Analysis reached its limit. Other origins or uses may be missing."}</p>}
      <ValueReading evidence={evidence} zh={zh} reveal={reveal} />
      {Array.from(typed, ([id, value]) => <p key={id}>
        <code>{value.name}</code>{zh ? " 标注类型为 " : " is annotated as "}<code>{value.spelling}</code> · {link(value.span)}
      </p>)}
      {accesses.map((a, i) => a.call_result && <p key={i}>{link(a.span)} · {consumers[a.call_result]}</p>)}
      {!!branches.length && <h4>{zh ? "附近的条件与出口" : "Nearby branches and exits"}</h4>}
      {branches.map((edge, i) => <p key={i}>
        {link(edge.from)}{" · "}{paths[edge.kind][zh ? 1 : 0]}{" → "}
        {edge.to ? link(edge.to) : edge.exits_scope ? zh ? "离开当前范围" : "leave scope" : "?"}
      </p>)}
    </>}
  </details>;
}
