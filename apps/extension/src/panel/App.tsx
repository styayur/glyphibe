// SPDX-License-Identifier: MPL-2.0
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ReaderHeader } from "./ReaderHeader";
import { useSymbolSearch } from "./useSymbolSearch";
import { closeCommands, trackSystemTheme } from "../../../design/commands";
import type {
  AuthStatus,
  BackgroundEvent,
  CacheSummary,
  CoverageReport,
  GitHubContext,
  SourceBundle,
} from "../shared/protocol";
import { buildGraph, graphBudget as limits, type Scope } from "./graph-analysis";
import { declarationContext, importCandidates } from "./import-source";
import { loadSource, openLearning } from "./learning-source";
import type { ConceptRecord, GraphNode, Impact, IndexedGraph, Projection, SourceSpan } from "../shared/graph";
import { graphFocus, preferredDepth, readableError, scaleTarget, selectedTarget, spanTarget } from "./reader";
import type { Direction, Intent, Theme } from "./reader";
import { indexGraph, nodeAt } from "../shared/graph";
import type {
  AnalysisScopeKind,
  AnalysisScopeRequest,
  Capabilities,
  LearningAnchor,
  LearningExplanation,
  LearningTarget,
  PanelRange,
  RelatedObject,
  Scale,
} from "../shared/learning";
import type { Language } from "../shared/i18n";
import { detectLanguage, messages } from "../shared/i18n";
import { KernelClient, type GraphCheckpoint } from "./kernel-client";
import { RequestError, connectPanel, request } from "./api";
import { Empty, Section, Spinner } from "./bits";
import { LearningView } from "./LearningView";
import { RangeView } from "./RangeView";
import { StructureView } from "./StructureView";
import { Spectrum } from "./Spectrum";
import { TraceView } from "./TraceView";
import { LearnView } from "./LearnView";
import { Settings } from "./Settings";

// Keep graphology and the WebGL renderer uninitialized until the user opens the graph.
type GraphComponent = typeof import("./GraphView").GraphView;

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

export function App() {
  const [language, setLanguage] = useState<Language>(() => detectLanguage());
  const [context, setContext] = useState<GitHubContext | null>(null);
  const authRevision = useRef(0);
  const liveGeneration = useRef<string | undefined>(undefined);
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [cache, setCache] = useState<CacheSummary[] | "loading" | "failed">("loading");
  const [tab, setTab] = useState<Intent>("explain");
  const [scope, setScope] = useState<Scope | null>(null);
  const [includeExternal, setIncludeExternal] = useState(false);
  const [sourceStatus, setSourceStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [sourceAttempt, setSourceAttempt] = useState(0);
  const [repositoryIndexStatus, setRepositoryIndexStatus] = useState<"idle" | "indexing" | "partial" | "ready">("idle");
  const [analysis, setAnalysis] = useState<AnalysisState>(emptyAnalysis);
  const [theme, setTheme] = useState<Theme>("light");
  const [preferencesReady, setPreferencesReady] = useState(false);
  const [rangeOpen, setRangeOpen] = useState(true);
  const origin = useRef<LearningTarget | null>(null);
  const [selectedExtra, setSelectedExtra] = useState<GraphNode | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [learning, setLearning] = useState<LearningState>(emptyLearning);
  const [depth, setDepth] = useState(1);
  const [showGraph, setShowGraph] = useState(false);
  const [showPartial, setShowPartial] = useState(false);
  const [traceOpen, setTraceOpen] = useState(false);
  const [GraphView, setGraphView] = useState<GraphComponent | null>(null);
  const [viewFailed, setViewFailed] = useState(false);
  const [graphMode, setGraphMode] = useState<Projection>("frontier");
  const [impact, setImpact] = useState<Impact | null>(null);
  const [direction, setDirection] = useState<"upstream" | "downstream" | "both">("upstream");
  const [hops, setHops] = useState(2);
  const [traceLoading, setTraceLoading] = useState(false);
  const [traceError, setTraceError] = useState(false);
  const [query, setQuery] = useState("");
  useEffect(() => trackSystemTheme(), []);
  const infoButton = useRef<HTMLButtonElement>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [conceptQuery, setConceptQuery] = useState("");
  const [conceptResults, setConceptResults] = useState<ConceptRecord[]>([]);
  const [learningPath, setLearningPath] = useState<{ path: string[]; concepts: ConceptRecord[] }>({ path: [], concepts: [] });
  const [sessionFailed, setSessionFailed] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [version, setVersion] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [rangeScope, setRangeScope] = useState<AnalysisScopeKind>("selection");
  const [rangeStart, setRangeStart] = useState("");
  const [rangeEnd, setRangeEnd] = useState("");
  const [range, setRange] = useState<PanelRange | null>(null);
  const [rangeStatus, setRangeStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [rangeElapsedMs, setRangeElapsedMs] = useState<number | null>(null);

  const [kernel] = useState(() => new KernelClient());
  const [graphKernel] = useState(() => new KernelClient());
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
        setLearning({ status: "ready", anchor, explanation, capabilities: null, error: null, notice: null });
      } catch (error) {
        if (sequence !== learnSequence.current) return;
        setLearning({
          status: "error",
          anchor,
          explanation: null,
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
        let anchor = await selectedKernel.current.call<LearningAnchor>("learning/inspect", target);
        if (sequence !== learnSequence.current) return;
        // Several tokens selected on one line describe a statement, not a single word.
        if (target.scale === "token" && target.end_column != null && anchor.candidates.length > 0) {
          anchor = await selectedKernel.current.call<LearningAnchor>("learning/inspect",
            { path: target.path, line: target.line, scale: "line" });
          if (sequence !== learnSequence.current) return;
        }
        anchorRef.current = anchor;
        await explainAnchor(anchor, level, nextLanguage);
      } catch (error) {
        if (sequence !== learnSequence.current) return;
        setLearning({
          status: "error",
          anchor: null,
          explanation: null,
          capabilities: null,
          error: error instanceof Error ? error.message : t.learningError,
          notice: null,
        });
      }
    },
    [explainAnchor, t.learningError],
  );

  const readTarget = useCallback((target: LearningTarget) => {
    selectedKernel.current = target.path === contextRef.current?.path ? kernel : graphKernel;
    origin.current = target;
    setTab("explain");
    setShowGraph(false);
    setLearningPath({ path: [], concepts: [] });
    setConceptQuery("");
    window.scrollTo(0, 0);
    void inspectLearning(target, depthRef.current);
  }, [inspectLearning, kernel, graphKernel]);

  const selectNode = useCallback(
    (id: string | null, extra?: GraphNode) => {
      setSelectedExtra(extra ?? null);
      setSelectedId(id);
      if (!id) return;
      const node = extra ?? graphRef.current?.summary.nodes[id];
      if (!node?.source?.path) return;
      readTarget(spanTarget(node.source, node.kind === "file" ? "file" : "block"));
    },
    [readTarget],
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
      origin.current = null;
      setTab("explain");
      setShowGraph(false);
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
        if (nextScope === "file") {
          // File outlines use the bounded Rust projection. A whole-file range
          // would eagerly construct every learning object.
          setRangeStatus("ready");
          setRangeOpen(false);
          readTarget({ path: current.path, scale: "file", line: 1 });
          return;
        }
        const result = await kernel.call<PanelRange>("learning/range", analysisRequest);
        if (sequence !== rangeSequence.current) return;
        setRange(result);
        setRangeStatus("ready");
        setRangeElapsedMs(performance.now() - started);
        void request({ type: "context/highlight", url: current.url,
          startLine: result.requested.start_line, endLine: result.requested.end_line }).catch(() => {});
        setRangeOpen(false);
        readTarget(selectedTarget(current, result));
      } catch (error) {
        if (sequence !== rangeSequence.current) return;
        setRangeStatus("error");
        setRangeError(error instanceof Error ? error.message : t.learningError);
      }
    },
    [kernel, readTarget, t.learningError, t.rangeInvalid, t.rangeNoSelection],
  );

  const runAnalysis = useCallback(
    async (target: GitHubContext, nextScope: Scope) => {
      // The repository action lives below the reader. Bring progress, Cancel,
      // partial coverage and any authentication failure into the viewport.
      if (nextScope === "repo") window.scrollTo(0, 0);
      const token = ++generation.current;
      const key = `${contextKey(target)}#${nextScope}`;
      analysisKeyRef.current = key;
      graphJob.current?.abort();
      graphKernel.cancel();
      const controller = new AbortController();
      graphJob.current = controller;
      setShowPartial(false);
      setTraceOpen(false);
      const started = performance.now();
      setScope(nextScope);
      setAnalysis({ ...emptyAnalysis, key, status: "loading", visibleOnly: nextScope === "file" });
      setNotice(null);
      setRepositoryIndexStatus(nextScope === "repo" ? "indexing" : "idle");
      setImpact(null);
      setSelectedId(null);
      setSelectedExtra(null);
      let checkpoint: GraphCheckpoint | undefined;
      const deadline = setTimeout(() => {
        if (token !== generation.current) return;
        controller.abort();
        const retained = graphKernel.stopAtDeadline(checkpoint);
        setRepositoryIndexStatus(nextScope === "repo" ? "partial" : "idle");
        setAnalysis((state) => {
          const message = "60 s graph budget reached";
          const coverage = state.coverage && { ...state.coverage, complete: false,
            diagnostics: [...state.coverage.diagnostics, { code: "budget", message }] };
          return retained && state.graph
            ? { ...state, status: "ready", coverage, error: message }
            : { ...state, status: "error", graph: null, bundle: null, coverage, error: message };
        });
      }, 60000);
      try {
        await buildGraph(graphKernel, target, nextScope, sourceBundle.current, includeExternal, controller.signal, (frame) => {
          if (token !== generation.current) return;
          if (frame.bundle.private && frame.bundle.sourceGeneration !== liveGeneration.current) throw new Error("Source authorization changed");
          const graph = indexGraph(frame.summary);
          const { repository, revision, files } = frame.bundle;
          checkpoint = { repository, revision, files, limits, learning: frame.learning };
          const line = target.startLine ?? 1;
          const node = anchorRef.current ? graphFocus(graph, anchorRef.current)
            : target.path && nodeAt(graph, target.path, line, target.endLine ?? line);
          if (anchorRef.current) setSelectedId(node ? node.id : null);
          else if (node) setSelectedId((id) => id && frame.summary.nodes[id] ? id : node.id);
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
    // The outline and map are source-only. Graph work requires an explicit
    // request for dependencies, structure, impact or a drawn graph.
    void inspectLearning(scaleTarget(anchor, origin.current, target, range), depthRef.current);
  }, [inspectLearning, range]);

  const openIntent = useCallback((intent: Intent, nextDirection: Direction = "both") => {
    setTab(intent);
    setDirection(nextDirection);
    setImpact(null);
    setTraceError(false);
    if (intent === "structure" || intent === "trace" || intent === "impact") {
      ensureGraph();
      const graph = graphRef.current;
      if (anchorRef.current) {
        const focus = graph ? graphFocus(graph, anchorRef.current, selectedExtra) : null;
        setSelectedId(focus?.id ?? null);
      }
    }
    window.scrollTo(0, 0);
  }, [ensureGraph, selectedExtra]);

  // Context from the service worker: analyze files automatically, show a
  // deliberate entry point for repository pages.
  useEffect(() => {
    let disposed = false;
    let port: chrome.runtime.Port;
    let retry: ReturnType<typeof setTimeout>;
    const acceptAuth = (status: AuthStatus | null) => {
      if (liveGeneration.current !== status?.sourceGeneration) {
        generation.current++;
        learnSequence.current++;
        rangeSequence.current++;
        declarationJob.current?.abort();
        graphJob.current?.abort();
        sourceBundle.current = null;
        kernel.cancel();
        graphKernel.cancel();
        liveGeneration.current = status?.sourceGeneration;
      }
      setCache("loading");
      setAuth(status);
      setSessionFailed(!status);
    };
    function subscribe() {
      if (disposed) return;
      let receivedContext = false;
      const initialRevision = authRevision.current;
      const currentPort = connectPanel();
      port = currentPort;
      currentPort.onDisconnect.addListener(() => {
        if (disposed || currentPort !== port) return;
        authRevision.current++;
        acceptAuth(null);
        retry = setTimeout(subscribe, 250);
      });
      currentPort.onMessage.addListener((event: BackgroundEvent) => {
        if (disposed || currentPort !== port) return;
        if (event.type === "context") {
          receivedContext = true;
          setContext(event.context);
        } else if (event.type === "auth") {
          authRevision.current++;
          acceptAuth(event.status);
        }
      });
      void request<{ status: AuthStatus }>({ type: "auth/status" })
        .then(({ status }) => { if (!disposed && authRevision.current === initialRevision) acceptAuth(status); })
        .catch(() => { if (!disposed && authRevision.current === initialRevision) acceptAuth(null); });
      void request<{ context: GitHubContext | null }>({ type: "context/request" })
        .then(({ context: current }) => { if (!disposed && currentPort === port && !receivedContext) setContext(current); })
        .catch(() => {});
    }
    subscribe();
    const manifest = chrome.runtime.getManifest();
    setVersion(manifest.version_name ?? manifest.version);
    return () => {
      disposed = true;
      clearTimeout(retry);
      port.disconnect();
    };
  }, [kernel, graphKernel]);

  useEffect(() => {
    const controller = new AbortController();
    const target = contextRef.current;
    sourceBundle.current = null;
    analysisKeyRef.current = null;
    selectedKernel.current = kernel;
    hasLearningSession.current = false;
    origin.current = null;
    setRangeOpen(target?.startLine == null);
    setNotice(null);
    closeCommands();
    setQuery("");
    setLearningPath({ path: [], concepts: [] });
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
      // Overlap local module startup with hashing and retrieving the visible
      // source. No source is passed to the worker before the generation check.
      if (target.source) kernel.start();
      void loadSource(target, controller.signal).then(async (bundle) => {
        controller.signal.throwIfAborted();
        if (bundle.private && (bundle.sourceGeneration !== account || account !== liveGeneration.current)) throw new Error("Source authorization changed");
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
      !preferencesReady || sourceStatus !== "ready" || !sourceBundle.current ||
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
  }, [preferencesReady, sourceStatus, snapshotKey, context, rangeScope, runRangeAnalysis]);

  useEffect(() => {
    if (tab !== "impact" || !selectedId || analysis.status !== "ready") return;
    setTraceError(false);
    setImpact(null);
    let cancelled = false;
    setTraceLoading(true);
    const timer = setTimeout(() => {
      void graphKernel
        .call<Impact>("impact", { nodeId: selectedId, direction, hops })
        .then((value) => {
          if (!cancelled) setImpact(value);
        })
        .catch(() => { if (!cancelled) setTraceError(true); })
        .finally(() => {
          if (!cancelled) setTraceLoading(false);
        });
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tab, selectedId, direction, hops, analysis.status, analysis.graph, graphKernel]);

  const { searchResults, searching, searchFailed } = useSymbolSearch(
    graphKernel, analysis.status === "ready" ? analysis.graph : null, query,
  );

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

  const conceptSequence = useRef(0);
  const openConcept = useCallback(
    (id: string) => {
      const sequence = ++conceptSequence.current;
      setTab("learn");
      window.scrollTo(0, 0);
      setLearningPath({ path: [], concepts: [] });
      void kernel
        .call<{ path: string[]; concepts: ConceptRecord[] }>("knowledge/path", { conceptId: id })
        .then((value) => { if (sequence === conceptSequence.current) setLearningPath(value); })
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

  const reveal = useCallback((span: SourceSpan) => {
    revealSpan(span.path, span.start_line, span.end_line);
  }, [revealSpan]);
  const openSpan = useCallback((span: SourceSpan, scale: Scale) => {
    reveal(span);
    if (span.path !== contextRef.current?.path) return;
    readTarget(spanTarget(span, scale));
  }, [reveal, readTarget]);

  const authIntent = useRef(0);
  const persistenceIntent = useRef(0);
  // A delayed request reply must not replace a newer port notification.
  const refreshAuth = useCallback(async () => {
    const revision = ++authRevision.current;
    const { status } = await request<{ status: AuthStatus }>({ type: "auth/status" });
    if (authRevision.current === revision) {
      liveGeneration.current = status.sourceGeneration;
      setCache("loading");
      setAuth(status);
    }
  }, []);
  const saveToken = useCallback((token: string) => {
    const intent = ++authIntent.current;
    setAuthBusy(true);
    setAuthError(null);
    void request({ type: "auth/set", token }).then(refreshAuth)
      .catch((error: unknown) => {
        if (intent === authIntent.current) setAuthError(error instanceof RequestError ? error.info.message : "Token verification failed");
      })
      .finally(() => { if (intent === authIntent.current) setAuthBusy(false); });
  }, [refreshAuth]);

  const clearToken = useCallback(() => {
    const intent = ++authIntent.current;
    setAuthBusy(false);
    setAuthError(null);
    persistenceIntent.current++;
    setAuth(null);
    setCache("loading");
    void request({ type: "auth/clear" }).then(refreshAuth).catch(() => {
      if (intent === authIntent.current) setAuthError("Session cleanup failed");
    });
  }, [refreshAuth]);

  const togglePersistent = useCallback((enabled: boolean) => {
    const intent = ++persistenceIntent.current;
    setAuthError(null);
    void request({ type: "settings/persistentCache", enabled, sourceGeneration: auth?.sourceGeneration }).then(refreshAuth)
      .catch(() => {
        if (intent === persistenceIntent.current) setAuthError("Cache update failed");
      });
  }, [auth?.sourceGeneration, refreshAuth]);

  const [cacheRefresh, refreshCache] = useState(0);
  const deleteCache = useCallback((key: string) => {
    setAuthError(error => error === "Cache update failed" ? null : error);
    void request({ type: "cache/delete", key }).then(() => refreshCache((n) => n + 1))
      .catch(() => setAuthError("Cache update failed"));
  }, []);

  const purgeCache = useCallback(() => {
    setAuthError(error => error === "Cache update failed" ? null : error);
    void request({ type: "cache/purge" }).then(() => refreshCache((n) => n + 1))
      .catch(() => setAuthError("Cache update failed"));
  }, []);

  const cancel = useCallback(() => {
    generation.current += 1;
    graphJob.current?.abort();
    graphKernel.cancel();
    setRepositoryIndexStatus("idle");
    setShowGraph(false);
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
    void chrome.storage.local.get(["language", "depth", "theme"]).then((stored) => {
      if (stored.language === "zh" || stored.language === "en") setLanguage(stored.language);
      if (stored.theme === "light" || stored.theme === "dark" || stored.theme === "system") setTheme(stored.theme);
      setDepth(preferredDepth(stored.depth));
    }).catch(() => undefined).finally(() => setPreferencesReady(true));
  }, []);

  useEffect(() => {
    document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
    document.documentElement.dataset.theme = theme;
  }, [language, theme]);

  useEffect(() => {
    if (!settingsOpen) return;
    let stale = false;
    setCache("loading");
    void request<{ entries: CacheSummary[] }>({ type: "cache/list" })
      .then(({ entries }) => { if (!stale) setCache(entries); })
      .catch(() => { if (!stale) setCache("failed"); });
    return () => { stale = true; };
  }, [settingsOpen, auth, cacheRefresh]);

  useEffect(() => {
    const anchor = learning.anchor;
    if (!settingsOpen || !anchor || learning.capabilities) return;
    let stale = false;
    void selectedKernel.current.call<Capabilities>("learning/capabilities", { path: anchor.snapshot.path })
      .then((capabilities) => {
        if (!stale) setLearning((old) => old.anchor === anchor ? { ...old, capabilities } : old);
      }).catch(() => undefined);
    return () => { stale = true; };
  }, [settingsOpen, learning.anchor, learning.capabilities]);

  const depthChange = useCallback(
    (next: number) => {
      if (next === depthRef.current) return;
      setDepth(next);
      void chrome.storage.local.set({ depth: next });
      const anchor = anchorRef.current;
      if (anchor) void explainAnchor(anchor, next, languageRef.current);
    },
    [explainAnchor],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return;
      if (event.key === "Escape") {
        if (settingsOpen) {
          setSettingsOpen(false);
          infoButton.current?.focus();
        } else if (tab !== "explain") setTab("explain");
        return;
      }
      if (settingsOpen || tab !== "explain" || !learning.anchor ||
        (event.target instanceof Element && event.target.closest("input,textarea,select,[contenteditable]"))) return;
      if (/^[1-4]$/.test(event.key)) depthChange(Number(event.key));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab, settingsOpen, depthChange, learning.anchor]);

  const expandRepository = useCallback(() => {
    ensureGraph("repo");
    if (contextRef.current?.kind !== "file") setTab("structure");
  }, [ensureGraph]);

  const reader = tab === "explain";
  const hasGraph = analysis.status === "ready" && !!analysis.graph;
  const graphLoading = analysis.status === "loading" || repositoryIndexStatus === "indexing";
  const graphLimited = analysis.coverage && !analysis.coverage.complete;
  const graphBudget = analysis.coverage?.diagnostics.some(({ code }) => code === "budget" || code === "input_truncated");
  const isConfig = range?.document_kind === "config_document" || context?.language === "toml";
  const selected = learning.anchor;
  const headerPath = selected?.primary.path ?? context?.path;
  const graphFocusId = useMemo(() => selected && analysis.graph ?
    graphFocus(analysis.graph, selected)?.id ?? null : selectedId, [selected, analysis.graph, selectedId]);
  // Start downloading the renderer with the index request. Neither needs the other's result.
  const loadRenderer = () => {
    setViewFailed(false);
    void import("./GraphView").then(module => setGraphView(() => module.GraphView))
      .catch(() => setViewFailed(true));
  };
  const graphAction = () => {
    if (!showGraph) {
      if (!GraphView) loadRenderer();
      ensureGraph();
    }
    setShowGraph((shown) => !shown);
  };

  return (
    <div className="app">
      <ReaderHeader language={language} path={headerPath ?? context?.repo ?? undefined}
        repository={context?.owner ? context.owner + "/" + context.repo : undefined}
        infoButton={infoButton} settingsOpen={settingsOpen} toggleSettings={() => setSettingsOpen(!settingsOpen)}
        actions={context?.kind === "file" || hasGraph ? [
          ...(selected ? [{ label: t.source, detail: selected.primary.path + "#" + selected.primary.start_line,
            run: () => { openIntent("explain"); reveal(selected.primary); } }] : []),
          { label: t.browse, run: () => { setQuery(""); openIntent("structure"); } },
          ...(!isConfig ? [
            { label: t.callers, run: () => openIntent("trace", "upstream") },
            { label: t.callees, run: () => openIntent("trace", "downstream") },
            { label: t.impact, run: () => openIntent("impact") },
          ] : []),
          { label: t.termGuide, run: () => openIntent("learn") },
          { label: t.expandRepo, run: expandRepository },
          { label: t.settings, run: () => setSettingsOpen(true) },
        ] : []}
        search={term => { setQuery(term); openIntent("structure"); }} />

      {sessionFailed && !auth && <p role="alert" className="error-panel">{t.sessionFailed}</p>}
      {settingsOpen ? (
        <Settings auth={auth} onRetryCache={() => refreshCache(n => n + 1)} cache={cache} language={language} version={version} busy={authBusy}
          error={authError} onLanguage={changeLanguage} onToken={saveToken} onClearToken={clearToken}
          onPersistent={togglePersistent} onDelete={deleteCache} onPurge={purgeCache} theme={theme}
          onTheme={(next) => { setTheme(next); void chrome.storage.local.set({ theme: next }); }}>
          {(range || selected || analysis.coverage || sourceError) && (
            <RangeView analysis={range} language={language} anchor={selected} explanation={learning.explanation}
              capabilities={learning.capabilities} elapsed={rangeElapsedMs} graphElapsed={analysis.elapsedMs}
              coverage={analysis.coverage} errors={[sourceError, analysis.error, rangeError, learning.error, authError]}
              onReveal={(item) => range && revealSpan(range.snapshot.path, item.start_line, item.end_line)} />
          )}
        </Settings>
      ) : !context ? <Empty>{t.noContext}</Empty> : context.kind !== "file" && !scope ? (
        <div className="landing">
          <Section title={`${context.owner}/${context.repo}`}>
            <p>{t.notCode}</p>
            <button type="button" className="primary" onClick={expandRepository}>{t.expandRepo}</button>
            <p className="note">{t.expandHint}</p>
          </Section>
        </div>
      ) : (
        <main>
          {!reader && <button className="back link" type="button" onClick={() => openIntent("explain")}>
            ← {t.back}
          </button>}
          {sourceStatus === "loading" && <Spinner label={t.loadingKernel} />}
          {sourceStatus === "error" && <div className="error-panel" role="alert">
            <p>{readableError(sourceError ?? t.unavailable, language)}</p>
            <button type="button" className="ghost" onClick={() => setSourceAttempt((i) => i + 1)}>{t.retry}</button>
          </div>}
          {scope && <div className="status">
            <span>{scope === "repo" ? t.scopeRepo : t.scopeFile}</span>
            {/* Keep the pointer target before the changing progress count. */}
            {graphLoading && <button type="button" className="link" onClick={cancel}>{t.cancel}</button>}
            {graphLoading && <Spinner label={repositoryIndexStatus === "indexing" ? t.indexing : t.analyzing} />}
            {analysis.coverage && (graphLoading || !reader || graphLimited) && <span>{analysis.coverage.analyzedFiles} / {analysis.coverage.requestedFiles} {t.structureFiles}</span>}
            {analysis.error && hasGraph && !graphLoading &&
              <button type="button" className="link" onClick={() => void runAnalysis(context, scope)}>{t.retry}</button>}
            {graphLimited && <p role="status" className="warning">
              {analysis.error && hasGraph ? readableError(analysis.error, language) : graphBudget ? t.budget : t.incomplete}
            </p>}
          </div>}
          {scope && (analysis.status === "idle" || analysis.status === "error") && <div className="error-panel" role="alert">
            {analysis.error && <p>{readableError(analysis.error, language)}</p>}
            <button type="button" className="ghost" onClick={() => void runAnalysis(context, scope)}>{t.retry}</button>
          </div>}

          {reader && <>
            {sourceStatus === "ready" && !selected && rangeStatus === "idle" && <p>{t.selectCode}</p>}
            {rangeError && <p role="alert" className="error-text">{readableError(rangeError, language)}</p>}
            {(rangeStatus === "loading" || learning.status === "loading") &&
              <div className="actions busy">
                {rangeStatus === "loading" && <Spinner label={t.analyzing} />}
                <button type="button" className="link" onClick={() => { invalidateRange(); setRangeOpen(true); }}>{t.cancel}</button>
              </div>}
            <LearningView anchor={selected} explanation={learning.explanation}
              range={range?.snapshot.path === selected?.snapshot.path ? range : null}
              depth={depth} language={language} loading={learning.status === "loading"}
              error={learning.error} notice={learning.notice} source={sourceText} onDepth={depthChange}
              onScale={chooseScale} onOpen={openSpan} onReveal={reveal} onIntent={openIntent} onConcept={openConcept}
              onReferences={(anchor) => selectedKernel.current.call<RelatedObject[]>("learning/related", { anchor, references: true })}
              onImport={importedPaths.length ? expandImport : undefined}>
              {selected && !isConfig && scope === "repo" && hasGraph && !graphLoading && analysis.coverage &&
                (analysis.error && !showPartial
                  ? <button className="link" onClick={() => setShowPartial(true)}>
                      {language === "zh" ? "查看已完成批次的证据" : "Inspect the last completed batch"}
                    </button>
                  : <Spectrum key={selected.id} kernel={graphKernel} path={selected.primary.path}
                  line={["file", "architecture"].includes(selected.scale) ? undefined : selected.primary.start_line}
                  coverage={analysis.coverage} language={language} reveal={reveal} />)}
              {selected?.scale === "architecture" && !isConfig && scope !== "repo" &&
                <button className="link" onClick={expandRepository}>{t.expandRepo}</button>}
              {selected?.scale === "architecture" && hasGraph && analysis.graph &&
                <details open={traceOpen} onToggle={event => setTraceOpen(event.currentTarget.open)}>
                  <summary>{t.traceRelations}</summary>
                  {traceOpen && <TraceView mode="map" kernel={graphKernel} summary={analysis.graph.summary}
                    node={graphFocusId ? analysis.graph.summary.nodes[graphFocusId] : null}
                    impact={null} loading={false} direction="both" hops={1} language={language}
                    onDirection={setDirection} onHops={setHops} onSelect={selectNode} />}
                </details>}
            </LearningView>
            {isConfig && !learning.explanation?.presentation && <p className="note">{t.configNotice}</p>}
            {sourceStatus === "ready" && (
              <details className="range-entry" open={rangeOpen} onToggle={(event) => setRangeOpen(event.currentTarget.open)}>
                <summary>{t.lineRange}</summary>
                <form className="range-controls" onSubmit={(event) => {
                  event.preventDefault();
                  if (rangeScope === "repository") { expandRepository(); setTab("structure"); return; }
                  void runRangeAnalysis(rangeScope, rangeStart, rangeEnd);
                }}>
                <select
                  aria-label={t.analysisScope}
                  value={rangeScope}
                  onChange={(event) => { setRangeScope(event.target.value as AnalysisScopeKind); }}
                >
                  <option value="selection" disabled={context.startLine == null}>{t.scopeSelection}</option>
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
                        onChange={(event) => { setRangeStart(event.target.value); }}
                      />
                    </label>
                    <label>
                      {t.endLine}
                      <input
                        type="number"
                        min={1}
                        value={rangeEnd}
                        disabled={rangeScope === "selection"}
                        onChange={(event) => { setRangeEnd(event.target.value); }}
                      />
                    </label>
                  </>
                )}
                  <button type="submit" className="primary" disabled={rangeStatus === "loading"}>{t.analyzeRange}</button>
                </form>
              </details>
            )}
          </>}
          {tab === "structure" && searchFailed &&
            <p role="alert">{language === "zh" ? "查询失败，请更新搜索词或重试分析。" : "Search failed. Edit the query or retry analysis."}</p>}
          {tab === "structure" && analysis.graph && hasGraph && (
            <StructureView summary={analysis.graph.summary} currentPath={context.path} language={language}
              results={searchResults} searching={searching} query={query} onQuery={setQuery}
              kernel={graphKernel} onSelect={selectNode} />
          )}
          {(tab === "trace" || tab === "impact") && analysis.graph && hasGraph && (
            <TraceView mode={tab} kernel={graphKernel} summary={analysis.graph.summary} node={selectedNode}
              impact={impact} loading={traceLoading} error={traceError} direction={direction} hops={hops} language={language}
              onDirection={setDirection} onHops={setHops} onSelect={selectNode} />
          )}
          {tab === "learn" && (
            <LearnView concepts={learning.explanation?.knowledge ?? []} language={language}
              path={learningPath.concepts} query={conceptQuery} results={conceptResults}
              onQuery={setConceptQuery} onConcept={openConcept} />
          )}
          {reader && (sourceStatus === "ready" || hasGraph) && (
            <details className="explore" key={selected?.id ?? "empty"}>
              <summary>{t.more}</summary>
              <div className="intent-actions">
                <button data-intent="structure" onClick={() => openIntent("structure")}>{t.browse}</button>
                {!isConfig && <>
                  <button data-intent="trace" onClick={() => openIntent("trace")}>{t.traceRelations}</button>
                  <button data-intent="impact" onClick={() => openIntent("impact")}>{t.impact}</button>
                </>}
                <button data-intent="learn" onClick={() => openIntent("learn")}>{t.termGuide}</button>
                <button data-intent="graph" onClick={graphAction}>{showGraph ? t.hideGraph : t.showGraph}</button>
                {scope !== "repo" ? <>
                  <button data-intent="repository" onClick={expandRepository}>{t.expandRepo}</button>
                  <label className="toggle"><input type="checkbox" checked={includeExternal}
                    onChange={(event) => setIncludeExternal(event.target.checked)} />{t.includeExternal}</label>
                  <p className="note">{t.expandHint}</p>
                </> : sourceStatus === "ready" &&
                  <button onClick={() => void runAnalysis(context, "file")}>{t.scopeFile}</button>}
              </div>
            </details>
          )}
          {reader && showGraph && hasGraph && analysis.graph &&
            <section className="section">
              <label className="controls">{t.graphMode}
                <select value={graphMode} onChange={(event) => setGraphMode(event.target.value as Projection)}>
                  <option value="frontier">{t.frontier}</option>
                  <option value="dense">{t.dense}</option>
                  <option value="cluster">{t.cluster}</option>
                </select>
              </label>
              {graphMode === "cluster" && <p className="note">{t.clusterNote}</p>}
              {GraphView ?
                <GraphView summary={analysis.graph.summary} focusId={graphMode === "cluster" ? null : graphFocusId ?? null}
                  mode={graphMode} language={language} onSelect={selectNode} />
                : viewFailed ? <p role="alert">{t.unavailable} <button onClick={loadRenderer}>{t.retry}</button></p>
                  : <Spinner label={t.analyzing} />}
            </section>}
          {context.privateView && !auth?.tokenSession && <p className="warning">{t.authNeeded}</p>}
          {notice && <button type="button" className="toast" onClick={() => setNotice(null)}>
            {readableError(notice, language)}
          </button>}
        </main>
      )}
    </div>
  );
}
