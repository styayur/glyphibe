// SPDX-License-Identifier: MPL-2.0
import { useEffect, useRef, useState } from "react";
import type { GitHubContext, SourceBundle } from "../shared/protocol";
import type { LearningAnchor, LearningExplanation } from "../shared/learning";
import type { Language } from "../shared/i18n";
import { checkHunks, pullLocation, type Review, type ReviewFile } from "../shared/review";
import { request } from "./api";
import { buildGraph, type GraphFrame } from "./graph-analysis";
import { KernelClient } from "./kernel-client";
import { openLearning } from "./learning-source";
import { Spectrum } from "./Spectrum";

interface Props { context: GitHubContext; language: Language; generation: string }
interface Reading { line: number; summary: string; path: string; commit: string }
interface Definition { name: string; span: { path: string; start_line: number } }
interface DefinitionChange {
  before: Definition | null;
  after: Definition | null;
  relation: string;
  changed: string[];
}
const changes: Record<string, [string, string]> = {
  header: ["function header", "函数头"], calls: ["calls", "调用"], name: ["name", "名称"],
  assignments: ["assignments", "赋值"], returns: ["return statements", "返回语句"],
  conditions: ["conditions", "条件"], location: ["location", "位置"], body: ["body", "函数体"],
};
interface Comparison {
  definitions: DefinitionChange[] | null;
  readings: (Reading | null)[];
  review: { base: string; head: string; patch: string };
  path: string;
}

export function PullReview({ context, language, generation }: Props) {
  const zh = language === "zh";
  const pull = pullLocation(context.url)!;
  const [review, setReview] = useState<Review | null>(null);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [index, setIndex] = useState<GraphFrame | null>(null);
  const [failure, setFailure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [kernel] = useState(() => new KernelClient());
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => { job.current?.abort(); kernel.cancel(); }, [kernel]);
  const cancel = () => {
    job.current?.abort();
    kernel.cancel();
    setBusy(false);
  };
  async function run(task: (signal: AbortSignal) => Promise<void>) {
    cancel();
    const controller = new AbortController();
    job.current = controller;
    setFailure(false);
    setBusy(true);
    const timer = setTimeout(() => {
      controller.abort();
      kernel.cancel();
      setBusy(false);
      setFailure(true);
    }, 60000);
    controller.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    try { await task(controller.signal); }
    catch { if (!controller.signal.aborted) { kernel.cancel(); setFailure(true); } }
    finally {
      clearTimeout(timer);
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const fileContext = (path: string, commit: string): GitHubContext => ({
    ...context, owner: pull.owner, repo: pull.repo, kind: "file", path, commit, privateView: null, ref: null,
    language: path.split(".").pop() ?? null, source: null, startLine: null, endLine: null,
  });
  function open(path: string, commit: string, line: number) {
    const url = "https://github.com/" + pull.owner + "/" + pull.repo + "/blob/" + commit + "/" +
      path.split("/").map(encodeURIComponent).join("/") + "#L" + line;
    void chrome.tabs.create({ url });
  }
  function refresh() {
    setIndex(null);
    setComparison(null);
    setReview(null);
    void run(async signal => {
      const result = await request<Review>({ type: "review/read", url: context.url, generation });
      signal.throwIfAborted();
      if (result.generation !== generation) throw Error();
      setReview(result);
    });
  }
  function select(file: ReviewFile, { base, head }: Review) {
    setComparison(null);
    setIndex(null);
    void run(async signal => {
      if (!file.patch) throw Error();
      const bundles: (SourceBundle | null)[] = [];
      for (const [path, revision] of [[file.before, base], [file.after, head]] as const) {
        if (!path) { bundles.push(null); continue; }
        const requestId = crypto.randomUUID();
        signal.addEventListener("abort", () => {
          void request({ type: "source/cancel", requestId }).catch(() => {});
        }, { once: true });
        const bundle = await request<SourceBundle>({ type: "source/fetch", scope: "file", requestId,
          context: fileContext(path, revision) });
        signal.throwIfAborted();
        if (bundle.revision !== revision || bundle.sourceGeneration !== generation || !bundle.coverage.complete ||
            bundle.files.length !== 1 || bundle.files[0].path !== path) throw Error();
        bundles.push(bundle);
      }
      const lines = checkHunks(file.patch, bundles[0]?.files[0].source ?? "", bundles[1]?.files[0].source ?? "");
      if (!lines) throw Error();
      const documents: { source: string; snapshot: unknown }[] = [];
      const readings: (Reading | null)[] = [];
      for (const [i, bundle] of bundles.entries()) {
        const line = lines[i];
        if (!bundle) { readings.push(null); continue; }
        const path = bundle.files[0].path;
        const snapshot = await openLearning(kernel, bundle);
        signal.throwIfAborted();
        documents.push({ snapshot, source: bundle.files[0].source });
        if (!line) { readings.push(null); continue; }
        const anchor = await kernel.call<LearningAnchor>("learning/inspect", { path, scale: "line", line });
        signal.throwIfAborted();
        const explanation = await kernel.call<LearningExplanation>("learning/explain", { anchor, depth: 1, language });
        signal.throwIfAborted();
        readings.push({ path, line, commit: bundle.revision, summary: explanation.summary });
      }
      let definitions: DefinitionChange[] | null = null;
      if (documents.length === 2 && documents.every(d => d.source.length <= 128 * 1024)) {
        const diff = await kernel.call<{ schema_version: number; changes: DefinitionChange[] }>(
          "learning/semantic_diff", { before: documents[0], after: documents[1] }).catch(() => null);
        signal.throwIfAborted();
        if (diff?.schema_version === 1) definitions = diff.changes;
      }
      kernel.cancel();
      const patch = "--- " + (file.before ? "a/" + file.before : "/dev/null") + "\n+++ " +
        (file.after ? "b/" + file.after : "/dev/null") + "\n" + file.patch + "\n";
      setComparison({ definitions, readings, path: file.after ?? file.before!, review: { base, head, patch } });
    });
  }
  function impact(change: Comparison) {
    setIndex(null);
    void run(async signal => {
      let complete = false;
      await buildGraph(kernel, fileContext(change.path, change.review.head), "repo", null, false, signal, frame => {
        if (!signal.aborted && frame.done && frame.bundle.revision === change.review.head &&
            frame.bundle.sourceGeneration === generation) {
          complete = true;
          setIndex(frame);
        }
      });
      if (!complete) throw Error();
    });
  }

  return <main className="landing pull-review">
    <h2>{zh ? "检查改动" : "Review changes"} · #{pull.number}</h2>
    <p className="note">{zh ? "只读。按需获取 GitHub 的文件差异和源码。私有项目还需拉取请求读取权限。" :
      "Read only. Fetch differences and source from GitHub on demand. Private reviews also need read access to pull requests."}</p>
    <button className="primary" disabled={busy} onClick={refresh}>
      {review ? zh ? "刷新版本" : "Refresh revisions" : zh ? "读取改动列表" : "Read changed files"}</button>
    {busy && <button onClick={cancel}>{zh ? "取消" : "Cancel"}</button>}
    {failure && <p role="alert">{zh ? "无法核实版本或源码。检查权限、配额、文件大小和补丁后刷新。" :
      "Unable to verify the snapshots. Check access, quota, file size and patch availability, then refresh."}</p>}
    {review && <>
      <p>{review.base.slice(0, 10)} → {review.head.slice(0, 10)}</p>
      <p className="note">{zh ? "只列出可获得的改动，可能有遗漏。" : "Only supplied changes are available. Others may be missing."}</p>
      {review.omitted && <p className="warning">{zh ? "文件列表不完整。" : "File list incomplete."}</p>}
      <label>{zh ? "选择修改的文件" : "Choose a changed file"}
        <select disabled={busy} value="" onChange={e => select(review.files[Number(e.target.value)], review)}>
          <option value="" disabled>{zh ? "文件" : "File"} ({review.files.length})</option>
          {review.files.map((file, i) => <option value={i} key={i} disabled={!file.patch}>
            {file.after ?? file.before}{!file.patch ? (zh ? " · 无补丁" : " · no patch") : ""}</option>)}
        </select>
      </label>
    </>}
    {comparison && <>
      <h3>{comparison.path}</h3>
      <p className="note">{zh ? "两侧分别解释第一处改动，行与行可能不对应。" :
        "First changed line on each side. These lines may describe different operations."}</p>
      {comparison.readings.map((item, i) => <section key={i}>
        <h4>{i ? zh ? "修改后" : "After" : zh ? "修改前" : "Before"}</h4>
        {item ? <p>{item.summary} <button className="link" onClick={() => open(item.path, item.commit, item.line)}>
          {item.path} · L{item.line}</button></p> : <p>{zh ? "这侧没有改动行。" : "No changed line on this side."}</p>}
      </section>)}
      {comparison.definitions?.length ? <details className="definition-changes">
        <summary>{zh ? "哪些函数有变化？" : "Which functions changed?"} ({comparison.definitions.length})</summary>
        <p className="note">{zh ? "仅比较具名函数。排版也可能导致差异，不能据此断定运行结果。" :
          "Named functions only. Formatting can count as a change. Check behavior with tests."}</p>
        {comparison.definitions.map((change, n) => <section key={n}>
          {([change.before, change.after] as const).map((def, side) => def &&
            <button key={side} className="link" onClick={() => open(def.span.path,
              side ? comparison.review.head : comparison.review.base, def.span.start_line)}>
              {side ? zh ? "新" : "New" : zh ? "旧" : "Old"} {def.name} · L{def.span.start_line}
            </button>)}
          <p>{change.relation === "possible_rename_same_body" && (zh ? "可能重命名 · " : "Possible rename · ")}
            {change.changed.length ? change.changed.map(key => changes[key]?.[zh ? 1 : 0] ?? key).join(zh ? "、" : ", ") :
              change.before ? zh ? "已删除或无法匹配" : "Removed or unmatched" : zh ? "新增或无法匹配" : "Added or unmatched"}</p>
        </section>)}
      </details> : <p className="note">{comparison.definitions
        ? zh ? "未发现支持范围内的函数变化。" : "No changes found in supported functions."
        : zh ? "当前无法比较函数。" : "Function comparison unavailable."}</p>}
      {!index && <button className="primary" disabled={busy} onClick={() => impact(comparison)}>
        {zh ? "读取新版本仓库并检查影响" : "Index the new revision and check impact"}</button>}
      {index && <Spectrum kernel={kernel} path={comparison.path} review={comparison.review} language={language}
        coverage={index.bundle.coverage} reveal={span => open(span.path, comparison.review.head, span.start_line)} />}
    </>}
  </main>;
}
