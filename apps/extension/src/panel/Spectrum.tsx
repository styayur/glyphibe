// SPDX-License-Identifier: MPL-2.0
import { useEffect, useState } from "react";
import type { SourceSpan } from "../shared/graph";
import type { Language } from "../shared/i18n";
import type { CoverageReport } from "../shared/protocol";
import type { KernelClient } from "./kernel-client";

interface Point { name: string; span: SourceSpan }
interface Link {
  relation: "calls" | "imports" | "references" | "implements";
  from: Point; to: Point; distance: number;
  sites: { span: SourceSpan; spelling: string; use: string }[];
}
interface Operation { en: string; zh: string; site: SourceSpan; definition: SourceSpan }
interface Report {
  revision: string;
  summaries: { file: Point; definitions: Point[]; operation?: Operation; anotherOperation?: Operation }[];
  upstream: Link[];
  relations: Link[];
  routes: { chain: Point[]; sites: SourceSpan[] }[];
  changes: { old: string | null; new: string | null; added: number; removed: number }[];
  suggestions: { caller: Point; callee: Point; site: SourceSpan }[];
  coverage: { admitted: number; omitted: number; reasons: Record<string, number>; limits: string[]; unmapped: string[] };
}
interface Props {
  review?: { base: string; head: string; patch: string };
  kernel: KernelClient; path: string; line?: number; coverage: CoverageReport;
  language: Language; reveal: (span: SourceSpan) => void;
}

export function Spectrum({ review, kernel, path, line, coverage, language, reveal }: Props) {
  const zh = language === "zh";
  const [draft, setDraft] = useState("");
  const [diff, setDiff] = useState(review?.patch ?? "");
  const [report, setReport] = useState<Report | null>(null);
  const [failed, setFailed] = useState(false);
  const [preview, setPreview] = useState(false);
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => {
    let stale = false;
    setFailed(false);
    setCopied(null);
    setPreview(false);
    setReport(null);
    void kernel.call<Report>("graph/spectrum", diff ? { diff } : { path, line }).then(
      (value) => {
        if (stale) return;
        if (review && value.revision !== review.head) setFailed(true);
        else setReport(value);
      },
      () => { if (!stale) setFailed(true); },
    );
    return () => { stale = true; };
  }, [kernel, path, line, coverage, diff, review]);
  const citation = (span: SourceSpan, label?: string) =>
    <button className="link" title={span.path + " · L" + span.start_line} onClick={() => reveal(span)}>
      {label ?? span.path.split("/").pop() + " · L" + span.start_line}
    </button>;
  const verbs = zh ? { calls: " 调用 ", references: " 引用 ", imports: " 导入 ", implements: " 实现 " }
    : { calls: " calls ", references: " refers to ", imports: " imports ", implements: " implements " };
  const relation = (edge: Link, i: number) => {
    const site = edge.sites[0];
    return <li key={i}>
      {edge.distance > 0 && <span className="note">{edge.distance === 1 ? (zh ? "直接" : "Direct")
        : (zh ? "间接" : "Indirect") + " · " + edge.distance} · </span>}
      {citation(site.span, edge.from.name)}{verbs[edge.relation]}{citation(edge.to.span, edge.to.name)}
      {site.spelling && site.spelling !== edge.to.name && <span className="note"> ({site.spelling})</span>}
      {edge.sites.length > 1 && <details>
        <summary>{zh ? "所有位置" : "All sites"} ({edge.sites.length})</summary>
        {edge.sites.map(({ span }, j) => <span key={j}>{citation(span)}</span>)}
      </details>}
    </li>;
  };
  const submit = () => { if (draft) { setDiff(draft); setDraft(""); } };
  const summary = report?.summaries[0];
  const route = report?.routes[0];
  const examples = [summary?.operation, summary?.anotherOperation].filter((op): op is Operation => !!op);
  const uses = report?.relations.filter((edge) => edge.relation !== "references" &&
    !examples.some(op => edge.sites.some(({ span }) => span.path === op.site.path &&
      span.start_byte === op.site.start_byte))).slice(0, 3 - examples.length) ?? [];
  const handoff = () => JSON.stringify({ ...report, comparison: review && { base: review.base, head: review.head,
    scope: "Supplied hunk lines checked against pinned files. Omitted changes unknown." }, retrieval: {
    complete: coverage.complete, requested: coverage.requestedFiles, skipped: coverage.skippedFiles,
    truncatedTree: coverage.truncatedTree, limits: [...new Set(coverage.diagnostics.map((d) => d.code))],
  } }, null, 2);
  return <section className="spectrum">
    {failed && <p role="alert" className="warning">{diff
      ? zh ? "无法读取补丁。请检查统一格式、路径和大小。" : "Check the unified diff format, paths and size."
      : zh ? "索引中没有可用的对应位置。" : "This position is unavailable in the index."}</p>}
    {report && <>
      <h3>{diff ? zh ? "这次改动涉及哪里？" : "What changed?" : zh ? "它怎样与其他代码协作？" : "How does this fit together?"}</h3>
      {review && <p className="note">{zh ? "已核对所列补丁行，其他改动未知。" :
        "Supplied hunk lines checked. Other changes remain unknown."}</p>}
      {diff && <>
        {report.changes.map((c, i) => <p key={i}>{c.old && c.new && c.old !== c.new && c.old + " → "}
          {c.new ?? c.old} · +{c.added} −{c.removed}</p>)}
        {!review && <p className="note">{zh ? "按修改后的行号推断，未核对补丁内容。删除行无法定位到新定义。" :
          "Based on new line numbers. Patch contents are unverified. Deleted lines have no new definition."}</p>}
      </>}
      {examples.map((op, i) => <p key={i}>{zh && !i && "从源码看，"}{op[language]}{" "}
        {citation(op.site)} → {citation(op.definition)}</p>)}
      {!summary?.operation && !!summary?.definitions.length && <p>{zh ? "这里定义了 " : "This file defines "}
        {summary.definitions.map((d, i) => <span key={i}>{i > 0 && " · "}{citation(d.span, d.name)}</span>)}</p>}
      {!!uses.length && <ul>{uses.map(relation)}</ul>}
      {!!report.summaries.length && <details>
        <summary>{zh ? "文件与定义" : "Files and definitions"} ({report.summaries.length})</summary>
        {report.summaries.map((item, i) => <section key={i}>
          <h4>{citation(item.file.span, item.file.span.path)}</h4>
          {item.definitions.map((d, j) => <span key={j}>{citation(d.span, d.name)}</span>)}
          {i > 0 && [item.operation, item.anotherOperation].map((op, j) =>
            op && <p key={j}>{op[language]} {citation(op.site)} → {citation(op.definition)}</p>)}
        </section>)}
      </details>}
      {report.relations.length > uses.length && <details>
        <summary>{zh ? "所有已返回的关系" : "All reported relationships"} ({report.relations.length})</summary>
        <ul>{report.relations.map(relation)}</ul>
      </details>}
      {route && <div>
        <h3>{zh ? "一条可能的调用路径" : "One possible call path"}</h3>
        {route.chain.map((n, i) => <span key={i}>{i > 0 && " → "}{citation(route.sites[i] ?? n.span, n.name)}</span>)}
      </div>}
      {report.routes.length > 1 && <details>
        <summary>{zh ? "其他可能的路径" : "Other possible paths"} ({report.routes.length - 1})</summary>
        {report.routes.slice(1).map((path, j) => <p key={j}>
          {path.chain.map((n, i) => <span key={i}>{i > 0 && " → "}{citation(path.sites[i] ?? n.span, n.name)}</span>)}
        </p>)}
      </details>}
      <details>
        <summary>{zh ? "修改可能影响谁？" : "Who might be affected?"}</summary>
        <p className="note">{zh ? "上游指调用或引用这里的代码。越远的关系越需要核实。" :
          "Upstream means code that calls or refers to this code. Check indirect links individually."}</p>
        <ul>{report.upstream.map(relation)}</ul>
        {!report.upstream.length && <p>{zh ? "尚未找到上游，仍可能有其他使用者。" : "No upstream link found. Other users may exist."}</p>}
      </details>
      {report.suggestions.map((s, i) => <p key={i}>
        {zh ? "建议测试 " : "Suggested check for "}{citation(s.site, s.caller.name)}
        {zh ? "：用常规值和边界值检查它如何处理 " : " — use normal and boundary inputs to check how it handles "}
        {citation(s.callee.span, s.callee.name)}{zh ? " 的返回值或失败。" : " results or failures."}</p>)}
      {!!report.coverage.unmapped.length && <p className="warning">
        {zh ? "无法映射的文件" : "Files outside this mapping"} · {report.coverage.unmapped.join(" · ")}
      </p>}
      <p className="note">{zh ? "静态推断无法确认运行路径、业务目的或完整影响。" :
        "Static analysis cannot establish runtime paths, business purpose or full impact."}
        {" "}{report.coverage.admitted}{zh ? " 个文件已分析。" : " files indexed. "}
        {coverage.truncatedTree ? (zh ? "文件树被截断，缺失总数未知。" : "Tree truncated. Total missing unknown.") :
          (zh ? "已知未纳入 " : "Known omissions ") +
          Math.max(coverage.skippedFiles, coverage.requestedFiles - report.coverage.admitted, report.coverage.omitted) + (zh ? "。" : ".")}
        {(!coverage.complete || report.coverage.limits.length > 0 || report.coverage.unmapped.length > 0) &&
          (zh ? " 仅显示部分结果。" : " Partial results.")}
        {!!report.coverage.reasons.unresolved_call && (zh ? " 部分调用无法定位。" : " Some calls could not be resolved.")}</p>
      <details onToggle={(event) => setPreview(event.currentTarget.open)}>
        <summary>{zh ? "给外部 AI 的上下文" : "Context for an external AI"}</summary>
        <p>{zh ? "含路径、符号和位置。请先检查隐私信息。仅复制，不会发送。" :
          "Includes paths, symbols and locations. Review for private details. Copying sends nothing."}</p>
        <textarea readOnly spellCheck={false} aria-label={zh ? "上下文预览" : "Context preview"} value={preview ? handoff() : ""} />
        <button disabled={!preview} onClick={() => void navigator.clipboard.writeText(handoff()).then(() => setCopied(true), () => setCopied(false))}>
          {zh ? "复制 JSON" : "Copy JSON"}</button>
        {copied !== null && <span role="status">{copied ? zh ? "已复制" : "Copied" : zh ? "请手动复制预览内容" : "Copy the preview manually"}</span>}
      </details>
    </>}
    {!review && <>
    {diff && <button className="link" onClick={() => setDiff("")}>{zh ? "返回文件" : "Back to file"}</button>}
    <details key={diff ? "review" : "input"}>
      <summary>{zh ? "阅读 Git Diff" : "Read a Git diff"}</summary>
      <label>{zh ? "粘贴统一格式补丁，最多 256 KiB" : "Paste a unified patch up to 256 KiB"}
        <textarea spellCheck={false} maxLength={262145} value={draft} onChange={(e) => setDraft(e.target.value)} />
      </label>
      <button disabled={!draft || new TextEncoder().encode(draft).length > 262144} onClick={submit}>
        {zh ? "检查可能的影响" : "Check possible impact"}</button>
    </details>
    </>}
  </section>;
}
