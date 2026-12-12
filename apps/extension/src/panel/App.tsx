// SPDX-License-Identifier: MPL-2.0
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AuthStatus,
  BackgroundEvent,
  CachedRepository,
  CoverageReport,
  GitHubContext,
  SourceBundle,
} from "../shared/protocol";
import { buildGraph, type Scope } from "./graph-analysis";
import { declarationContext, importCandidates } from "./import-source";
import { loadSource, openLearning } from "./learning-source";
import type { ConceptRecord, GraphNode, Impact, IndexedGraph } from "../shared/graph";
import { indexGraph, nodeAt } from "../shared/graph";
import type {
  AnalysisScopeKind,
  AnalysisScopeRequest,
  Capabilities,
  EffectiveRange,
  LearningAnchor,
  LearningExplanation,
  LearningTarget,
  RangeAnalysis,
  RelatedObject,
  Scale,
  ScaleProjection,
} from "../shared/learning";
import type { Language } from "../shared/i18n";
import { detectLanguage, messages } from "../shared/i18n";
import { KernelClient } from "./kernel-client";
import { RequestError, connectPanel, request } from "./api";
import { Chip, Empty, Section, Spinner } from "./bits";
import { LearningView } from "./LearningView";
import { RangeView } from "./RangeView";
import { StructureView } from "./StructureView";
import { TraceView } from "./TraceView";
import { LearnView } from "./LearnView";
import { GraphView } from "./GraphView";
import { Settings } from "./Settings";

type Tab = "explain" | "structure" | "trace" | "learn";


interface AnalysisState {
  status: "idle" | "loading" | "ready" | "error";
  key: string | null;
  graph: IndexedGraph | null;
  bundle: SourceBundle | null;
  coverage: CoverageReport | null;
  visibleOnly: boolean;
  error: string | null;
  elapsedMs: number | null;
}

interface LearningState {
  status: "idle" | "loading" | "ready" | "error";
  anchor: LearningAnchor | null;
  explanation: LearningExplanation | null;
  related: RelatedObject[];
  capabilities: Capabilities | null;
  error: string | null;
  notice: string | null;
}

const emptyAnalysis: AnalysisState = {
  status: "idle",
  key: null,
  graph: null,
  bundle: null,
  coverage: null,
  visibleOnly: true,
  error: null,
  elapsedMs: null,
};

const emptyLearning: LearningState = {
  status: "idle",
  anchor: null,
  explanation: null,
  related: [],
  capabilities: null,
  error: null,
  notice: null,
};

function contextKey(context: GitHubContext): string {
  return [context.owner, context.repo, context.commit ?? context.ref ?? "", context.path ?? "", scopeOf(context)].join("|");
}

function scopeOf(context: GitHubContext): string {
  return context.kind === "file" ? context.path ?? "" : context.url;
}

function selectionTarget(context: GitHubContext | null): LearningTarget | null {
  if (!context?.path) return null;
  if (context.startLine == null) return null;
  if (context.selectionKind === "anchor" && context.startColumn == null) return { path: context.path, scale: "line", line: context.startLine };
  if (context.endLine != null && context.endLine > context.startLine) {
    return { path: context.path, scale: "block", line: context.startLine };
  }
  return {
    path: context.path,
    scale: "token",
    line: context.startLine,
    column: context.startColumn ?? 0,
    end_line: context.endLine ?? context.startLine,
    end_column: context.endColumn ?? context.startColumn ?? 0,
    unit: "utf16_code_unit",
  };
}

function pickProjected(projection: ScaleProjection, current: LearningAnchor): LearningAnchor | null {
  if (projection.anchors.length === 0) return null;
  const offset = current.primary.start_byte;
  const containing = projection.anchors.filter(
    (anchor) =>
      anchor.primary.path === current.primary.path &&
      anchor.primary.start_byte <= offset &&
      offset <= anchor.primary.end_byte,
  );
  if (containing.length === 0) return projection.anchors[0];
  return containing.sort(
    (left, right) =>
      left.primary.end_byte - left.primary.start_byte - (right.primary.end_byte - right.primary.start_byte),
  )[0];
}

export function App() {
  const [language, setLanguage] = useState<Language>(() => detectLanguage());
  const [context, setContext] = useState<GitHubContext | null>(null);
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [cache, setCache] = useState<CachedRepository[]>([]);
  const [tab, setTab] = useState<Tab>("explain");
  const [scope, setScope] = useState<Scope | null>(null);
  const [includeExternal, setIncludeExternal] = useState(false);
  const [sourceStatus, setSourceStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [sourceAttempt, setSourceAttempt] = useState(0);
  const [repositoryIndexStatus, setRepositoryIndexStatus] = useState<"idle" | "indexing" | "partial" | "ready">("idle");
  const [analysis, setAnalysis] = useState<AnalysisState>(emptyAnalysis);
  const [pendingScale, setPendingScale] = useState<{ target: Scale; anchor: LearningAnchor } | null>(null);
  const [selectedExtra, setSelectedExtra] = useState<GraphNode | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [learning, setLearning] = useState<LearningState>(emptyLearning);
  const [depth, setDepth] = useState(2);
  const [showGraph, setShowGraph] = useState(false);
  const [impact, setImpact] = useState<Impact | null>(null);
  const [direction, setDirection] = useState<"upstream" | "downstream" | "both">("upstream");
  const [hops, setHops] = useState(2);
  const [traceLoading, setTraceLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<GraphNode[]>([]);
  const [searching, setSearching] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [conceptQuery, setConceptQuery] = useState("");
  const [conceptResults, setConceptResults] = useState<ConceptRecord[]>([]);
  const [conceptMatches, setConceptMatches] = useState<ConceptRecord[]>([]);
  const [learningPath, setLearningPath] = useState<{ path: string[]; concepts: ConceptRecord[] }>({ path: [], concepts: [] });
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [version, setVersion] = useState("1.2.0");
  const [notice, setNotice] = useState<string | null>(null);
  const [rangeScope, setRangeScope] = useState<AnalysisScopeKind>("selection");
  const [rangeStart, setRangeStart] = useState("");
  const [rangeEnd, setRangeEnd] = useState("");
  const [range, setRange] = useState<RangeAnalysis | null>(null);
  const [rangeStatus, setRangeStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [rangeElapsedMs, setRangeElapsedMs] = useState<number | null>(null);

  const kernel = useRef(new KernelClient()).current;
  const graphKernel = useRef(new KernelClient()).current;
  const selectedKernel = useRef(kernel);
  const sourceBundle = useRef<SourceBundle | null>(null);
  const graphJob = useRef<AbortController | null>(null);
  const declarationJob = useRef<AbortController | null>(null);
  const hasLearningSession = useRef(false);
  const account = auth?.sourceGeneration;
  const snapshotKey = context ? contextKey(context) : "";
  const pageSource = context?.source;
  const pagePartial = context?.sourcePartial;
  const privateView = context?.privateView;
  const generation = useRef(0);
  const depthRef = useRef(depth);
  const languageRef = useRef(language);
  const graphRef = useRef<IndexedGraph | null>(null);
  const analysisKeyRef = useRef<string | null>(null);
  const contextRef = useRef<GitHubContext | null>(null);
  const anchorRef = useRef<LearningAnchor | null>(null);
  const learnSequence = useRef(0);
  const rangeSequence = useRef(0);
  const rangePrefillKey = useRef<string | null>(null);
  const rangeAutoKey = useRef<string | null>(null);
  depthRef.current = depth;
  languageRef.current = language;
  graphRef.current = analysis.graph;
  contextRef.current = context;
  anchorRef.current = learning.anchor;

  const t = messages[language];

  const explainAnchor = useCallback(
    async (anchor: LearningAnchor, level: number, nextLanguage?: Language) => {
      const sequence = ++learnSequence.current;
      setLearning((state) => ({ ...state, status: "loading", anchor, explanation: null, error: null, notice: null }));
      try {
        const explanation = await selectedKernel.current.call<LearningExplanation>("learning/explain", {
          anchor,
          depth: level,
          language: nextLanguage ?? languageRef.current,
        });
        if (sequence !== learnSequence.current) return;
        setLearning({ status: "ready", anchor, explanation, related: [], capabilities: null, error: null, notice: null });
        const [related, capabilities] = await Promise.allSettled([
          selectedKernel.current.call<RelatedObject[]>("learning/related", { anchor }),
          selectedKernel.current.call<Capabilities>("learning/capabilities", { path: anchor.snapshot.path }),
        ]);
        if (sequence !== learnSequence.current) return;
        setLearning({
          status: "ready",
          anchor,
          explanation,
          related: related.status === "fulfilled" ? related.value : [],
          capabilities: capabilities.status === "fulfilled" ? capabilities.value : null,
          error: null,
          notice: null,
        });
      } catch (error) {
        if (sequence !== learnSequence.current) return;
        setLearning({
          status: "error",
          anchor,
          explanation: null,
          related: [],
          capabilities: null,
          error: error instanceof Error ? error.message : t.learningError,
          notice: null,
        });
      }
    },
    [t.learningError],
  );

  const inspectLearning = useCallback(
    async (target: LearningTarget, level: number, nextLanguage?: Language) => {
      const sequence = ++learnSequence.current;
      setLearning((state) => ({ ...state, status: "loading", explanation: null, error: null, notice: null }));
      try {
        const anchor = await selectedKernel.current.call<LearningAnchor>("learning/inspect", target);
        if (sequence !== learnSequence.current) return;
        anchorRef.current = anchor;
        setLearning({
          status: "loading",
          anchor,
          explanation: null,
          related: [],
          capabilities: null,
          error: null,
          notice: null,
        });
        await explainAnchor(anchor, level, nextLanguage);
      } catch (error) {
        if (sequence !== learnSequence.current) return;
        setLearning({
          status: "error",
          anchor: null,
          explanation: null,
          related: [],
          capabilities: null,
          error: error instanceof Error ? error.message : t.learningError,
          notice: null,
        });
      }
    },
    [explainAnchor, t.learningError],
  );

  const projectTo = useCallback(
    async (target: Scale, method: "learning/project" | "learning/zoomIn" | "learning/zoomOut") => {
      const current = anchorRef.current;
      if (!current || (method === "learning/project" && target === current.scale)) return;
      const sequence = ++learnSequence.current;
      setLearning((state) => ({ ...state, status: "loading", error: null, notice: null }));
      try {
        const projection = await selectedKernel.current.call<ScaleProjection>(method, {
          anchor: current,
          ...(method === "learning/project" ? { target, limit: 40 } : { limit: 40 }),
        });
        if (sequence !== learnSequence.current) return;
        const next = pickProjected(projection, current);
        if (!next) {
          setLearning((state) => ({ ...state, status: "ready", notice: projection.note, error: null }));
          return;
        }
        anchorRef.current = next;
        await explainAnchor(next, depthRef.current);
      } catch (error) {
        if (sequence !== learnSequence.current) return;
        setLearning((state) => ({
          ...state,
          status: "error",
          error: error instanceof Error ? error.message : t.learningError,
          notice: null,
        }));
      }
    },
    [explainAnchor, t.learningError],
  );

  const changeScale = useCallback(
    (target: Scale) => {
      const current = anchorRef.current;
      if (!current || target === current.scale) return;
      if (target === "token") {
        const selected = selectionTarget(contextRef.current);
        if (
          selected &&
          selected.path === current.primary.path &&
          current.primary.start_line <= (selected.line ?? 0) &&
          (selected.line ?? 0) <= current.primary.end_line
        ) {
          void inspectLearning(selected, depthRef.current);
          return;
        }
      }
      void projectTo(target, "learning/project");
    },
    [inspectLearning, projectTo],
  );

  const openRelated = useCallback(
    (object: RelatedObject) => {
      const span = object.span;
      if (!span) return;
      const target: LearningTarget = {
        path: span.path,
        scale: object.scale,
        line: span.start_line,
      };
      if (object.scale === "token") {
        target.column = Math.max(0, span.start_column - 1);
        target.end_line = span.end_line;
        target.end_column = Math.max(0, span.end_column - 1);
        target.unit = "utf8_byte";
      }
      void inspectLearning(target, depthRef.current);
    },
    [inspectLearning],
  );

  const selectNode = useCallback(
    (id: string | null, extra?: GraphNode) => {
      setSelectedExtra(extra ?? null);
      setSelectedId(id);
      if (!id) return;
      const node = extra ?? graphRef.current?.summary.nodes[id];
      if (!node?.source?.path) return;
      selectedKernel.current = node.source.path === contextRef.current?.path ? kernel : graphKernel;
      void inspectLearning(
        { path: node.source.path, scale: "block", line: node.source.start_line },
        depthRef.current,
      );
    },
    [inspectLearning, kernel, graphKernel],
  );

  const runRangeAnalysis = useCallback(
    async (nextScope: AnalysisScopeKind, startText: string, endText: string) => {
      const current = contextRef.current;
      const bundle = sourceBundle.current;
      if (!current?.path || !bundle) return;
      declarationJob.current?.abort();
      const sequence = ++rangeSequence.current;
      learnSequence.current++;
      selectedKernel.current = kernel;
      setRange(null);
      setPendingScale(null);
      setLearning(emptyLearning);
      const needsLines =
        nextScope === "selection" || nextScope === "line_range" || nextScope === "enclosing_block";
      let start = Number(startText);
      let end = endText.trim() ? Number(endText) : start;
      if (needsLines) {
        if (!Number.isInteger(start) || start < 1 || !Number.isInteger(end) || end < start) {
          setRangeError(t.rangeInvalid);
          setRangeStatus("error");
          return;
        }
      }
      const analysisRequest: AnalysisScopeRequest = {
        path: current.path,
        scope: nextScope,
        unit: "utf16_code_unit",
      };
      if (nextScope === "selection") {
        if (current.startLine == null) {
          setRangeError(t.rangeNoSelection);
          setRangeStatus("error");
          return;
        }
        start = current.startLine;
        end = current.endLine ?? current.startLine;
      }
      if (needsLines) {
        analysisRequest.start_line = start;
        analysisRequest.end_line = end;
      }
      if (nextScope === "selection") {
        analysisRequest.start_column = current.startColumn ?? 0;
        if (current.endColumn != null) analysisRequest.end_column = current.endColumn;
      }
      const started = performance.now();
      setRangeStatus("loading");
      setRangeError(null);
      try {
        if (kernel.busy) {
          kernel.cancel();
          hasLearningSession.current = false;
        }
        if (!hasLearningSession.current) {
          await openLearning(kernel, bundle);
          if (sequence !== rangeSequence.current) return;
          hasLearningSession.current = true;
        }
        const result = await kernel.call<RangeAnalysis>("learning/range", analysisRequest);
        if (sequence !== rangeSequence.current) return;
        setRange(result);
        setRangeStatus("ready");
        setRangeElapsedMs(performance.now() - started);
        void request({ type: "context/highlight", url: current.url,
          startLine: result.requested.start_line, endLine: result.requested.end_line }).catch(() => {});
        const target = nextScope === "selection" ? selectionTarget(current) : {
          path: current.path, scale: nextScope === "enclosing_block" ? "block" : nextScope === "file" ? "file" : "line",
          line: result.requested.start_line,
        } satisfies LearningTarget;
        if (target && result.document_kind !== "config_document") void inspectLearning(target, depthRef.current);
      } catch (error) {
        if (sequence !== rangeSequence.current) return;
        setRangeStatus("error");
        setRangeError(error instanceof Error ? error.message : t.learningError);
      }
    },
    [kernel, inspectLearning, t.learningError, t.rangeInvalid, t.rangeNoSelection],
  );

  const runAnalysis = useCallback(
    async (target: GitHubContext, nextScope: Scope) => {
      const token = ++generation.current;
      const key = `${contextKey(target)}#${nextScope}`;
      analysisKeyRef.current = key;
      graphJob.current?.abort();
      graphKernel.cancel();
      const controller = new AbortController();
      graphJob.current = controller;
      const started = performance.now();
      setScope(nextScope);
      setAnalysis({ ...emptyAnalysis, key, status: "loading", visibleOnly: nextScope === "file" });
      setRepositoryIndexStatus(nextScope === "repo" ? "indexing" : "idle");
      setImpact(null);
      setSelectedId(null);
      const deadline = setTimeout(() => {
        if (token !== generation.current) return;
        controller.abort();
        graphKernel.cancel();
        setRepositoryIndexStatus(nextScope === "repo" ? "partial" : "idle");
        setAnalysis((state) => {
          const message = "60 s graph budget reached";
          const coverage = state.coverage && { ...state.coverage, complete: false,
            diagnostics: [...state.coverage.diagnostics, { code: "budget", message }] };
          return { ...state, status: state.graph ? "ready" : "error", coverage, error: message };
        });
      }, 60000);
      try {
        await buildGraph(graphKernel, target, nextScope, sourceBundle.current, includeExternal, controller.signal, (frame) => {
          if (token !== generation.current) return;
          const graph = indexGraph(frame.summary);
          const line = target.startLine ?? 1;
          const node = target.path && nodeAt(graph, target.path, line, target.endLine ?? line);
          if (node) setSelectedId((id) => id && frame.summary.nodes[id] ? id : node.id);
          setAnalysis({ key, status: "ready", graph, bundle: frame.bundle, coverage: frame.bundle.coverage,
            visibleOnly: nextScope === "file", elapsedMs: performance.now() - started, error: null });
          if (nextScope === "repo" && frame.done) setRepositoryIndexStatus(frame.indexComplete ? "ready" : "partial");
        });
      } catch (error) {
        if (controller.signal.aborted || token !== generation.current) return;
        const message = error instanceof Error ? error.message : t.networkError;
        setRepositoryIndexStatus(nextScope === "repo" ? "partial" : "idle");
        setAnalysis((previous) => ({ ...previous, status: "error", error: message }));
      } finally { clearTimeout(deadline); }
    },
    [graphKernel, includeExternal, t.networkError],
  );

  const ensureGraph = useCallback((requested: Scope = "file") => {
    const current = contextRef.current;
    if (!current || (requested === "file" && !sourceBundle.current)) return;
    if (analysisKeyRef.current && (scope === requested || (scope === "repo" && requested === "file"))) return;
    void runAnalysis(current, requested);
  }, [runAnalysis, scope]);

  const chooseScale = useCallback((target: Scale) => {
    const anchor = anchorRef.current;
    if (!anchor || anchor.scale === target) return;
    if (target === "architecture") {
      setPendingScale({ target, anchor });
      ensureGraph();
      return;
    }
    if (target === "file") ensureGraph();
    changeScale(target);
  }, [changeScale, ensureGraph]);

  useEffect(() => {
    if (!pendingScale || !analysis.graph || analysis.status !== "ready" || repositoryIndexStatus === "indexing") return;
    setPendingScale(null);
    if (anchorRef.current?.id !== pendingScale.anchor.id) return;
    selectedKernel.current = graphKernel;
    void inspectLearning({ path: pendingScale.anchor.primary.path, scale: pendingScale.target,
      line: pendingScale.anchor.primary.start_line }, depthRef.current);
  }, [pendingScale, analysis.graph, analysis.status, repositoryIndexStatus, graphKernel, inspectLearning]);

  useEffect(() => {
    if (sourceStatus === "ready" && (tab === "structure" || tab === "trace")) ensureGraph();
  }, [sourceStatus, tab, ensureGraph]);

  // Context from the service worker: analyze files automatically, show a
  // deliberate entry point for repository pages.
  useEffect(() => {
    const port = connectPanel();
    let receivedContext = false;
    port.onMessage.addListener((event: BackgroundEvent) => {
      if (event.type === "context") {
        receivedContext = true;
        setContext(event.context);
      } else if (event.type === "auth") {
        setAuth(event.status);
      } else if (event.type === "cache") {
        setCache(event.entries);
      }
    });
    void request<{ status: AuthStatus }>({ type: "auth/status" }).then(({ status }) => setAuth(status)).catch(() => {});
    void request<{ context: GitHubContext | null }>({ type: "context/request" })
      .then(({ context: current }) => { if (!receivedContext) setContext(current); })
      .catch(() => {});
    void request<{ entries: CachedRepository[] }>({ type: "cache/list" }).then(({ entries }) => setCache(entries)).catch(() => {});
    setVersion(chrome.runtime.getManifest().version);
    return () => port.disconnect();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const target = contextRef.current;
    sourceBundle.current = null;
    analysisKeyRef.current = null;
    selectedKernel.current = kernel;
    hasLearningSession.current = false;
    setPendingScale(null);
    setSelectedExtra(null);
    setScope(null);
    setTab("explain");
    setShowGraph(false);
    setSourceError(null);
    setAnalysis(emptyAnalysis);
    setLearning(emptyLearning);
    setRange(null);
    setRangeError(null);
    setRangeStatus("idle");
    setRepositoryIndexStatus("idle");
    rangeAutoKey.current = null;
    setSelectedId(null);
    setImpact(null);
    if (target?.kind === "file" && account) {
      setSourceStatus("loading");
      void loadSource(target, controller.signal).then(async (bundle) => {
        controller.signal.throwIfAborted();
        if (bundle.private && bundle.sourceGeneration !== account) throw new Error("Source authorization changed");
        sourceBundle.current = bundle;
        await openLearning(kernel, bundle);
        controller.signal.throwIfAborted();
        hasLearningSession.current = true;
        setSourceStatus("ready");
      }).catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setSourceError(error instanceof Error ? error.message : "Source unavailable");
        setSourceStatus("error");
      });
    } else setSourceStatus("idle");
    return () => {
      controller.abort();
      declarationJob.current?.abort();
      graphJob.current?.abort();
      generation.current++;
      learnSequence.current++;
      rangeSequence.current++;
      kernel.cancel();
      graphKernel.cancel();
    };
  }, [snapshotKey, pageSource, pagePartial, privateView, account, sourceAttempt, graphKernel, kernel]);

  // Range-first scope inputs follow the page anchor or selection, but a manual
  // edit is never overwritten by an unrelated state update.
  useEffect(() => {
    if (!context?.path) {
      rangePrefillKey.current = null;
      return;
    }
    const key = [
      context.url, context.selectionKind,
      context.startLine ?? "",
      context.endLine ?? "",
      context.startColumn ?? "",
      context.endColumn ?? "",
    ].join("|");
    if (rangePrefillKey.current === key) return;
    rangePrefillKey.current = key;
    if (context.startLine != null) {
      const columnAnchor =
        context.selectionKind === "anchor" &&
        context.startColumn != null &&
        context.endColumn != null;
      const asSelection = context.selectionKind !== "anchor" || columnAnchor;
      setRangeScope(asSelection ? "selection" : "line_range");
      setRangeStart(String(context.startLine));
      setRangeEnd(String(context.endLine ?? context.startLine));
    } else {
      rangeAutoKey.current = null;
      setRangeScope("line_range");
      setRangeStart("1");
      setRangeEnd("1");
    }
  }, [context]);

  // A valid page selection is the highest-priority scope and is analyzed
  // without requiring repository-wide work.
  useEffect(() => {
    if (
      sourceStatus !== "ready" || !sourceBundle.current ||
      !context?.path ||
      context.startLine == null
    ) {
      return;
    }
    const lineAnchor = context.selectionKind === "anchor";
    if (rangeScope === "selection" && lineAnchor && context.endColumn == null) return;
    if (rangeScope !== "selection" && !(rangeScope === "line_range" && lineAnchor)) return;
    const key = [
      snapshotKey, context.selectionKind,
      context.path,
      context.startLine,
      context.endLine ?? "",
      context.startColumn ?? "",
      context.endColumn ?? "",
    ].join(":");
    if (rangeAutoKey.current === key) return;
    rangeAutoKey.current = key;
    void runRangeAnalysis(
      rangeScope,
      String(context.startLine),
      String(context.endLine ?? context.startLine),
    );
  }, [sourceStatus, snapshotKey, context, rangeScope, runRangeAnalysis]);

  // Concepts linked by the current learning explanation.
  useEffect(() => {
    const terms = learning.explanation?.knowledge.map((concept) => concept.label) ?? [];
    if (terms.length === 0) {
      setConceptMatches([]);
      return;
    }
    let cancelled = false;
    void kernel
      .call<{ concepts: ConceptRecord[] }>("knowledge/search", { query: terms.join(" ") })
      .then(({ concepts }) => {
        if (!cancelled) setConceptMatches(concepts.slice(0, 8));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [learning.explanation, kernel]);

  useEffect(() => {
    if (tab !== "trace" || !selectedId || analysis.status !== "ready") return;
    let cancelled = false;
    setTraceLoading(true);
    const timer = setTimeout(() => {
      void graphKernel
        .call<Impact>("impact", { nodeId: selectedId, direction, hops })
        .then((value) => {
          if (!cancelled) setImpact(value);
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) setTraceLoading(false);
        });
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tab, selectedId, direction, hops, analysis.status, graphKernel]);

  useEffect(() => {
    if (!query.trim() || analysis.status !== "ready") {
      setSearchResults([]);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      void graphKernel
        .call<{ nodes: GraphNode[] }>("search", { query: query.trim(), limit: 60 })
        .then(({ nodes }) => {
          if (!cancelled) setSearchResults(nodes);
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 160);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, analysis.status, graphKernel]);

  useEffect(() => {
    if (!conceptQuery.trim()) {
      setConceptResults([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void kernel
        .call<{ concepts: ConceptRecord[] }>("knowledge/search", { query: conceptQuery.trim() })
        .then(({ concepts }) => {
          if (!cancelled) setConceptResults(concepts.slice(0, 20));
        })
        .catch(() => undefined);
    }, 160);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [conceptQuery, kernel]);

  const openConcept = useCallback(
    (id: string) => {
      void kernel
        .call<{ path: string[]; concepts: ConceptRecord[] }>("knowledge/path", { conceptId: id })
        .then((value) => setLearningPath(value))
        .catch(() => undefined);
    },
    [kernel],
  );

  const selectedNode = selectedId && analysis.graph ? analysis.graph.summary.nodes[selectedId] ?? (selectedExtra?.id === selectedId ? selectedExtra : null) : null;
  const sourcePath = learning.anchor?.snapshot.path ?? selectedNode?.source?.path ?? null;
  const sourceText =
    sourcePath === context?.path ? sourceBundle.current?.files[0]?.source ?? null :
      analysis.bundle?.files.find((file) => file.path === sourcePath)?.source ?? null;

  const revealSpan = useCallback((path: string, startLine: number, endLine: number) => {
    const current = contextRef.current;
    if (!current?.owner || !current.repo) return;
    if (path === current.path) {
      void request({ type: "context/highlight", startLine, endLine, reveal: true, url: current.url });
      return;
    }
    const anchor = `${path.split("/").map(encodeURIComponent).join("/")}#L${startLine}-L${endLine}`;
    const ref = current.commit ?? current.ref ?? "";
    const url = `https://github.com/${encodeURIComponent(current.owner)}/${encodeURIComponent(current.repo)}/blob/${encodeURIComponent(ref)}/${anchor}`;
    void chrome.tabs.create({ url });
  }, []);

  const importedPaths = useMemo(() => learning.anchor && sourceText && sourceBundle.current?.coverage.complete &&
    context?.commit && learning.anchor.snapshot.path === context.path ? importCandidates(learning.anchor, sourceText) : [],
    [context?.commit, context?.path, learning.anchor, sourceText]);
  const expandImport = async () => {
    const current = contextRef.current, anchor = anchorRef.current, bundle = sourceBundle.current;
    if (!current || !anchor || !bundle || importedPaths.length === 0) return;
    declarationJob.current?.abort();
    const job = new AbortController();
    declarationJob.current = job;
    const deadline = setTimeout(() => job.abort(), 15000);
    const seq = ++learnSequence.current;
    setLearning((value) => ({ ...value, status: "loading", notice: null }));
    try {
      const expanded = await declarationContext(current, anchor, bundle, importedPaths, job.signal);
      if (seq !== learnSequence.current || job.signal.aborted) return;
      if (expanded.span) revealSpan(expanded.span.path, expanded.span.start_line, expanded.span.end_line);
      else if (expanded.module) {
        const url = `https://github.com/${encodeURIComponent(current.owner!)}/${encodeURIComponent(current.repo!)}/blob/${current.commit}/${expanded.module.split("/").map(encodeURIComponent).join("/")}`;
        await chrome.tabs.create({ url });
      } else setNotice(t.importUnknown);
    } catch (error) {
      if (seq === learnSequence.current) setNotice(error instanceof Error ? error.message : t.importUnknown);
    } finally {
      clearTimeout(deadline);
      if (seq === learnSequence.current) setLearning((value) => ({ ...value, status: "ready" }));
    }
  };

  const highlightAnchor = useCallback(() => {
    const anchor = anchorRef.current;
    if (anchor) revealSpan(anchor.primary.path, anchor.primary.start_line, anchor.primary.end_line);
  }, [revealSpan]);

  const saveToken = useCallback((token: string) => {
    setAuthBusy(true);
    setAuthError(null);
    void request<{ status: AuthStatus }>({ type: "auth/set", token })
      .then(({ status }) => setAuth(status))
      .catch((error: unknown) => setAuthError(error instanceof RequestError ? error.info.message : "Token verification failed"))
      .finally(() => setAuthBusy(false));
  }, []);

  const clearToken = useCallback(() => {
    void request<{ status: AuthStatus }>({ type: "auth/clear" }).then(({ status }) => setAuth(status));
  }, []);

  const togglePersistent = useCallback((enabled: boolean) => {
    void request<{ settings: { persistentCache: boolean } }>({ type: "settings/persistentCache", enabled }).then(() => {
      void request<{ status: AuthStatus }>({ type: "auth/status" }).then(({ status }) => setAuth(status));
    });
  }, []);

  const deleteCache = useCallback((key: string) => {
    void request({ type: "cache/delete", key }).then(() => request<{ entries: CachedRepository[] }>({ type: "cache/list" })).then(({ entries }) => setCache(entries));
  }, []);

  const purgeCache = useCallback(() => {
    void request({ type: "cache/purge" }).then(() => setCache([]));
  }, []);

  const cancel = useCallback(() => {
    generation.current += 1;
    graphJob.current?.abort();
    graphKernel.cancel();
    setRepositoryIndexStatus("idle");
    setNotice(t.cancelled);
    setAnalysis((state) => ({ ...state, status: "idle" }));
  }, [graphKernel, t.cancelled]);

  const invalidateRange = useCallback(() => {
    declarationJob.current?.abort();
    rangeSequence.current++;
    learnSequence.current++;
    if (kernel.busy) { kernel.cancel(); hasLearningSession.current = false; }
    setRange(null); setRangeError(null); setRangeStatus("idle"); setLearning(emptyLearning);
  }, [kernel]);

  const changeLanguage = useCallback(
    (next: Language) => {
      setLanguage(next);
      void chrome.storage.local.set({ language: next });
      const anchor = anchorRef.current;
      if (anchor) void explainAnchor(anchor, depthRef.current, next);
    },
    [explainAnchor],
  );

  useEffect(() => {
    void chrome.storage.local.get("language").then((stored) => {
      if (stored.language === "zh" || stored.language === "en") setLanguage(stored.language);
    });
    void chrome.storage.local.get("depth").then((stored) => {
      if (typeof stored.depth === "number" && stored.depth >= 1 && stored.depth <= 4) setDepth(stored.depth);
    });
  }, []);

  const depthChange = useCallback(
    (next: number) => {
      setDepth(next);
      void chrome.storage.local.set({ depth: next });
      const anchor = anchorRef.current;
      if (anchor) void explainAnchor(anchor, next, languageRef.current);
    },
    [explainAnchor],
  );

  const expandRepository = useCallback(() => {
    ensureGraph("repo");
    if (contextRef.current?.kind !== "file") setTab("structure");
  }, [ensureGraph]);

  const headerLabel = context?.owner ? `${context.owner}/${context.repo}` : t.appName;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="mark" aria-hidden>G</span>
          <div>
            <strong>{t.appName}</strong>
            <span className="breadcrumb">{headerLabel}{context?.path ? ` · ${context.path}` : ""}</span>
          </div>
        </div>
        <div className="top-actions">
          <button type="button" className="ghost" onClick={() => setSettingsOpen((open) => !open)} aria-label={t.settings}>
            ⚙
          </button>
        </div>
      </header>

      {!context && <Empty>{t.noContext}</Empty>}
      {context && context.kind !== "file" && !scope && (
        <div className="landing">
          <Section title={`${context.owner}/${context.repo}`}>
            <p className="note">{t.notCode}</p>
            <button type="button" className="primary" onClick={expandRepository}>
              {t.expandRepo}
            </button>
            <p className="note">{t.expandHint}</p>
          </Section>
        </div>
      )}

      {context && (context.kind === "file" || scope === "repo") && !settingsOpen && (
        <>
          <nav className="tabs" role="tablist">
            {(["explain", "structure", "trace", "learn"] as Tab[]).map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={tab === value}
                className={tab === value ? "tab active" : "tab"}
                onClick={() => { setTab(value); if (value === "structure" || value === "trace") ensureGraph(); }}
              >
                {value === "explain" ? t.tabExplain : value === "structure" ? t.tabStructure : value === "trace" ? t.tabTrace : t.tabLearn}
              </button>
            ))}
          </nav>

          <div className="status">
            {sourceStatus === "loading" && <Spinner label={t.loadingKernel} />}
            {scope && <Chip>{scope === "repo" ? t.scopeRepo : t.scopeFile}</Chip>}
            {analysis.coverage && <span>{analysis.coverage.analyzedFiles} / {analysis.coverage.requestedFiles} {t.structureFiles}</span>}
            {analysis.coverage && !analysis.coverage.complete && <Chip tone="warn">{t.partial}</Chip>}
            {analysis.elapsedMs != null && <span className="timing">{Math.round(analysis.elapsedMs)} ms</span>}
            {(analysis.status === "loading" || repositoryIndexStatus === "indexing") && <>
              <Spinner label={repositoryIndexStatus === "indexing" ? t.indexing : t.analyzing} />
              <button type="button" className="link" onClick={cancel}>{t.cancel}</button>
            </>}
          </div>
          {sourceStatus === "error" && <div className="error-panel"><p>{sourceError}</p>
            <button type="button" onClick={() => setSourceAttempt((attempt) => attempt + 1)}>{t.retry}</button></div>}
          {sourceStatus === "ready" && tab === "explain" && (
            <Section title={t.analysisScope}>
              <div className="range-controls">
                <select
                  aria-label={t.analysisScope}
                  value={rangeScope}
                  onChange={(event) => { invalidateRange(); setRangeScope(event.target.value as AnalysisScopeKind); }}
                >
                  <option value="selection">{t.scopeSelection}</option>
                  <option value="line_range">{t.scopeLineRange}</option>
                  <option value="enclosing_block">{t.scopeBlock}</option>
                  <option value="file">{t.scopeCurrentFile}</option>
                  <option value="repository">{t.scopeRepository}</option>
                </select>
                {(rangeScope === "selection" || rangeScope === "line_range" || rangeScope === "enclosing_block") && (
                  <>
                    <label>
                      {t.startLine}
                      <input
                        type="number"
                        min={1}
                        value={rangeStart}
                        disabled={rangeScope === "selection"}
                        onChange={(event) => { invalidateRange(); setRangeStart(event.target.value); }}
                      />
                    </label>
                    <label>
                      {t.endLine}
                      <input
                        type="number"
                        min={1}
                        value={rangeEnd}
                        disabled={rangeScope === "selection"}
                        onChange={(event) => { invalidateRange(); setRangeEnd(event.target.value); }}
                      />
                    </label>
                  </>
                )}
                <button
                  type="button"
                  className="primary"
                  disabled={rangeStatus === "loading"}
                  onClick={() => {
                    if (rangeScope === "repository") { expandRepository(); setTab("structure"); return; }
                    if (rangeScope === "file") ensureGraph();
                    void runRangeAnalysis(rangeScope, rangeStart, rangeEnd);
                  }}
                >
                  {t.analyzeRange}
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => {
                    if (context.startLine == null || context.selectionKind !== "selection") {
                      setRangeError(t.rangeNoSelection);
                      return;
                    }
                    setRangeScope("selection");
                    setRangeStart(String(context.startLine));
                    setRangeEnd(String(context.endLine ?? context.startLine));
                    setRangeError(null);
                    void runRangeAnalysis("selection", String(context.startLine), String(context.endLine ?? context.startLine));
                  }}
                >
                  {t.fillSelection}
                </button>
              </div>
              {rangeError && <p className="note error-text">{rangeError}</p>}
              {(rangeStatus === "loading" || learning.status === "loading") && <button type="button" className="link" onClick={invalidateRange}>{t.cancel}</button>}
              {rangeStatus === "ready" && rangeElapsedMs != null && (
                <span className="timing">
                  {t.analysisMs} {Math.round(rangeElapsedMs)} ms
                </span>
              )}
              {range && (
                <RangeView
                  analysis={range}
                  language={language}
                  onReveal={(item: EffectiveRange) =>
                    revealSpan(context.path ?? "", item.start_line, item.end_line)
                  }
                />
              )}
            </Section>
          )}

          {analysis.status === "idle" && scope && (
            <div className="error-panel">
              <p>{t.selectCode}</p>
              <button type="button" className="primary" onClick={() => void runAnalysis(context, scope ?? "file")}>
                {t.retry}
              </button>
            </div>
          )}

          {analysis.status === "error" && (
            <div className="error-panel">
              <p>{analysis.error}</p>
              <button type="button" className="primary" onClick={() => context && void runAnalysis(context, scope ?? "file")}>
                {t.retry}
              </button>
              {scope === "file" && context.source && (
                <button type="button" className="ghost" onClick={expandRepository}>
                  {t.expandRepo}
                </button>
              )}
            </div>
          )}

          {(sourceStatus === "ready" || analysis.graph) && (
            <>
              {tab === "explain" && (
                <>
                  <LearningView
                    anchor={learning.anchor}
                    explanation={learning.explanation}
                    related={learning.related}
                    capabilities={learning.capabilities}
                    depth={depth}
                    language={language}
                    loading={learning.status === "loading"}
                    error={learning.error}
                    notice={learning.notice}
                    source={sourceText}
                    onDepth={depthChange}
                    onScale={chooseScale}
                    onZoomIn={() => void projectTo("token", "learning/zoomIn")}
                    onZoomOut={() => {
                      const scale = anchorRef.current?.scale;
                      if (scale === "file") chooseScale("architecture");
                      else if (scale === "block") chooseScale("file");
                      else void projectTo("file", "learning/zoomOut");
                    }}
                    onRelated={openRelated}
                    onHighlight={highlightAnchor}
                  />
                  <div className="footer-actions">
                    {importedPaths.length > 0 && <button type="button" className="ghost" onClick={() => void expandImport()}>{t.openImport}</button>}
                    <button type="button" className="ghost" onClick={() => { if (!showGraph) ensureGraph(); setShowGraph((value) => !value); }}>
                      {t.showGraph}
                    </button>
                    <label><input type="checkbox" checked={includeExternal} onChange={(event) => setIncludeExternal(event.target.checked)} />{t.includeExternal}</label>
                    {scope !== "repo" ? (
                      <button type="button" className="ghost" onClick={expandRepository}>
                        {t.expandRepo}
                      </button>
                    ) : (
                      <button type="button" className="ghost" onClick={() => void runAnalysis(context, "file")}>
                        {t.scopeFile}
                      </button>
                    )}
                    {learning.anchor && (
                      <button type="button" className="ghost" onClick={highlightAnchor}>
                        {t.openOnGithub}
                      </button>
                    )}
                  </div>
                  {showGraph && analysis.graph && (
                    <GraphView
                      summary={analysis.graph.summary}
                      focusId={selectedId}
                      mode="frontier"
                      onSelect={(id) => selectNode(id)}
                    />
                  )}
                  {analysis.graph && analysis.visibleOnly && <p className="note">{t.pageModeNote}</p>}
                  {analysis.graph && !analysis.visibleOnly && <p className="note">{t.repoModeNote}</p>}
                  {context.privateView && !auth?.tokenSession && <p className="note">{t.authNeeded}</p>}
                </>
              )}
              {tab === "structure" && analysis.graph && (
                <StructureView
                  summary={analysis.graph.summary}
                  currentPath={context.path}
                  language={language}
                  results={searchResults}
                  searching={searching}
                  query={query}
                  onQuery={setQuery}
                  kernel={graphKernel}
                  onSelect={selectNode}
                />
              )}
              {tab === "trace" && analysis.graph && (
                <TraceView
                  summary={analysis.graph.summary}
                  node={selectedNode}
                  impact={impact}
                  loading={traceLoading}
                  direction={direction}
                  hops={hops}
                  language={language}
                  onDirection={setDirection}
                  onHops={setHops}
                  onSelect={selectNode}
                />
              )}
              {tab === "learn" && (
                <LearnView
                  conceptIds={learning.explanation?.knowledge.map((concept) => concept.id) ?? []}
                  language={language}
                  concepts={conceptMatches}
                  path={learningPath.path}
                  pathConcepts={learningPath.concepts}
                  query={conceptQuery}
                  results={conceptResults}
                  onQuery={setConceptQuery}
                  onConcept={openConcept}
                />
              )}
              {analysis.coverage && analysis.coverage.diagnostics.length > 0 && (
                <Section title={t.diagnostics}>
                  <ul className="diagnostics">
                    {analysis.coverage.diagnostics.map((diagnostic, index) => (
                      <li key={`${diagnostic.code}-${index}`}>
                        <code>{diagnostic.code}</code>
                        <span>{diagnostic.message}</span>
                      </li>
                    ))}
                  </ul>
                </Section>
              )}
            </>
          )}
          {notice && (
            <button type="button" className="toast" onClick={() => setNotice(null)}>
              {notice}
            </button>
          )}
        </>
      )}

      {settingsOpen && (
        <Settings
          auth={auth}
          cache={cache}
          language={language}
          version={version}
          busy={authBusy}
          error={authError}
          onLanguage={changeLanguage}
          onToken={saveToken}
          onClearToken={clearToken}
          onPersistent={togglePersistent}
          onDelete={deleteCache}
          onPurge={purgeCache}
        />
      )}
    </div>
  );
}
