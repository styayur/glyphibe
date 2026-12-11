// SPDX-License-Identifier: MPL-2.0
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AuthStatus,
  BackgroundEvent,
  CacheIdentity,
  CachedRepository,
  CoverageReport,
  GitHubContext,
  SourceBundle,
} from "../shared/protocol";
import { bundleCacheIdentity, fileCacheIdentity, repositoryCacheIdentity } from "../shared/cache";
import type { ConceptRecord, GraphNode, GraphSummary, Impact, IndexedGraph } from "../shared/graph";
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
type Scope = "file" | "repo";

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

function selectionKey(context: GitHubContext | null): string | null {
  if (!context?.path || context.startLine == null) return null;
  return [
    context.path,
    context.startLine,
    context.startColumn ?? "",
    context.endLine ?? "",
    context.endColumn ?? "",
  ].join(":");
}

function selectionTarget(context: GitHubContext | null): LearningTarget | null {
  if (!context?.path) return null;
  if (context.startLine == null) return { path: context.path, scale: "line", line: 1 };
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
  const [scope, setScope] = useState<Scope>("file");
  const [analysis, setAnalysis] = useState<AnalysisState>(emptyAnalysis);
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

  const kernel = useRef(new KernelClient((message) => setAnalysis((state) => ({ ...state, status: "error", error: message })))).current;
  const generation = useRef(0);
  const depthRef = useRef(depth);
  const languageRef = useRef(language);
  const graphRef = useRef<IndexedGraph | null>(null);
  const analysisKeyRef = useRef<string | null>(null);
  const contextRef = useRef<GitHubContext | null>(null);
  const anchorRef = useRef<LearningAnchor | null>(null);
  const learnSequence = useRef(0);
  const lastSelectionKey = useRef<string | null>(null);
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
        const explanation = await kernel.call<LearningExplanation>("learning/explain", {
          anchor,
          depth: level,
          language: nextLanguage ?? languageRef.current,
        });
        const [related, capabilities] = await Promise.allSettled([
          kernel.call<RelatedObject[]>("learning/related", { anchor }),
          kernel.call<Capabilities>("learning/capabilities", { path: anchor.snapshot.path }),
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
        void request({
          type: "context/highlight",
          startLine: anchor.primary.start_line,
          endLine: anchor.primary.end_line,
        }).catch(() => undefined);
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
    [kernel, t.learningError],
  );

  const inspectLearning = useCallback(
    async (target: LearningTarget, level: number, nextLanguage?: Language) => {
      const sequence = ++learnSequence.current;
      setLearning((state) => ({ ...state, status: "loading", explanation: null, error: null, notice: null }));
      try {
        const anchor = await kernel.call<LearningAnchor>("learning/inspect", target);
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
    [explainAnchor, kernel, t.learningError],
  );

  const projectTo = useCallback(
    async (target: Scale, method: "learning/project" | "learning/zoomIn" | "learning/zoomOut") => {
      const current = anchorRef.current;
      if (!current || (method === "learning/project" && target === current.scale)) return;
      const sequence = ++learnSequence.current;
      setLearning((state) => ({ ...state, status: "loading", error: null, notice: null }));
      try {
        const projection = await kernel.call<ScaleProjection>(method, {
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
    [explainAnchor, kernel, t.learningError],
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
    (id: string | null) => {
      setSelectedId(id);
      if (!id) return;
      const node = graphRef.current?.summary.nodes[id];
      if (!node?.source?.path) return;
      void inspectLearning(
        { path: node.source.path, scale: "block", line: node.source.start_line },
        depthRef.current,
      );
    },
    [inspectLearning],
  );

  const runRangeAnalysis = useCallback(
    async (nextScope: AnalysisScopeKind, startText: string, endText: string) => {
      const current = contextRef.current;
      if (!current?.path) return;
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
      const sequence = ++rangeSequence.current;
      const started = performance.now();
      setRangeStatus("loading");
      setRangeError(null);
      try {
        const result = await kernel.call<RangeAnalysis>("learning/range", analysisRequest);
        if (sequence !== rangeSequence.current) return;
        setRange(result);
        setRangeStatus("ready");
        setRangeElapsedMs(performance.now() - started);
        const requested =
          result.effective.find((item) => item.reasons.includes("other_explicit_reason")) ??
          result.effective[0];
        if (requested) {
          void request({
            type: "context/highlight",
            startLine: requested.start_line,
            endLine: requested.end_line,
          }).catch(() => undefined);
        }
      } catch (error) {
        if (sequence !== rangeSequence.current) return;
        setRangeStatus("error");
        setRangeError(error instanceof Error ? error.message : t.learningError);
      }
    },
    [kernel, t.learningError, t.rangeInvalid, t.rangeNoSelection],
  );

  const runAnalysis = useCallback(
    async (target: GitHubContext, nextScope: Scope) => {
      const token = ++generation.current;
      const key = `${contextKey(target)}#${nextScope}`;
      analysisKeyRef.current = key;
      await request({ type: "source/cancel" }).catch(() => undefined);
      kernel.cancel();
      learnSequence.current += 1;
      anchorRef.current = null;
      lastSelectionKey.current = null;
      const started = performance.now();
      setAnalysis({ ...emptyAnalysis, status: "loading", key });
      setLearning(emptyLearning);
      rangeSequence.current += 1;
      rangeAutoKey.current = null;
      setRange(null);
      setRangeStatus("idle");
      setRangeError(null);
      setSelectedId(null);
      setImpact(null);
      try {
        let bundle: SourceBundle | null = null;
        let identity: CacheIdentity | null = null;
        if (nextScope === "file" && target.owner && target.repo && target.path && target.source) {
          identity = await fileCacheIdentity(
            target.owner,
            target.repo,
            target.commit ?? target.ref ?? "",
            target.path,
            target.source,
          );
        } else if (nextScope === "repo" && target.owner && target.repo) {
          identity = repositoryCacheIdentity(target.owner, target.repo, target.commit ?? "");
        }
        let fromCache = false;
        if (identity) {
          const cached = await request<{ value: { bundle: SourceBundle } | null }>({ type: "cache/get", identity });
          bundle = cached.value?.bundle ?? null;
          if (bundle) {
            fromCache = true;
            bundle = {
              ...bundle,
              coverage: {
                ...bundle.coverage,
                diagnostics: [...bundle.coverage.diagnostics, { code: "cache", message: t.cacheHit }],
              },
            };
          }
        }
        if (!bundle) {
          bundle = await request<SourceBundle>({ type: "source/fetch", context: target, scope: nextScope });
        }
        if (token !== generation.current) return;
        if (bundle.files.length === 0) {
          setAnalysis({
            ...emptyAnalysis,
            status: "error",
            key,
            coverage: bundle.coverage,
            visibleOnly: bundle.visibleOnly,
            error: bundle.coverage.diagnostics[0]?.message ?? t.notCode,
          });
          return;
        }
        await kernel.call("session/new", { repository: bundle.repository, revision: bundle.revision });
        for (let index = 0; index < bundle.files.length; index += 40) {
          if (token !== generation.current) return;
          await kernel.call("session/add", { files: bundle.files.slice(index, index + 40) });
        }
        const finished = await kernel.call<{ nodes: number; edges: number }>("session/finish", { resolution: 1.0, maxFiles: 2_000, maxFileBytes: 2_097_152, maxTotalBytes: 268_435_456 });
        if (token !== generation.current) return;
        if (finished.nodes === 0 && !bundle.files.some((file) => file.path.endsWith(".toml"))) return;
        const summary = await kernel.call<GraphSummary>("graph", { includeEvidence: false });
        if (token !== generation.current) return;
        const indexed = indexGraph(summary);
        const mergedCoverage: CoverageReport = {
          ...bundle.coverage,
          diagnostics: [
            ...bundle.coverage.diagnostics,
            ...summary.diagnostics.map((diagnostic) => ({ code: diagnostic.code, message: diagnostic.message })),
            ...(target.sourcePartial && bundle.visibleOnly
              ? [{ code: "visible_prefix", message: t.pageModeNote }]
              : []),
          ],
          complete:
            bundle.coverage.complete &&
            !summary.diagnostics.some((diagnostic) => diagnostic.code === "coverage_limit"),
        };
        const path = target.path ?? bundle.files[0].path;
        const line = target.startLine ?? 1;
        let chosen: GraphNode | null = nodeAt(indexed, path, line, target.endLine ?? line);
        if (!chosen && line > 1) chosen = nodeAt(indexed, path, 1, 1);
        chosen ??= Object.values(summary.nodes).find((node) => node.kind === "function" && node.source?.path === path) ?? null;
        chosen ??= Object.values(summary.nodes).find((node) => node.kind === "file" && node.source?.path === path) ?? null;
        const elapsed = performance.now() - started;
        setAnalysis({
          status: "ready",
          key,
          graph: indexed,
          bundle,
          coverage: mergedCoverage,
          visibleOnly: bundle.visibleOnly,
          error: null,
          elapsedMs: elapsed,
        });
        if (chosen) {
          if (chosen.source) {
            void request({ type: "context/highlight", startLine: chosen.source.start_line, endLine: chosen.source.end_line });
          }
          setSelectedId(chosen.id);
        }
        const initialTarget = selectionTarget(target);
        if (initialTarget) {
          lastSelectionKey.current = selectionKey(target);
          void inspectLearning(initialTarget, depthRef.current);
        }
        // The page selection may have reached the service worker while the
        // kernel was still loading; re-read it once the session is ready.
        void request<{ context: GitHubContext | null }>({ type: "context/request" })
          .then(({ context: latest }) => {
            if (token !== generation.current || !latest || latest.url !== target.url) return;
            const nextKey = selectionKey(latest);
            if (!nextKey || nextKey === lastSelectionKey.current) return;
            const nextTarget = selectionTarget(latest);
            if (!nextTarget) return;
            lastSelectionKey.current = nextKey;
            void inspectLearning(nextTarget, depthRef.current);
          })
          .catch(() => undefined);
        if (!fromCache && bundle.files.reduce((sum, file) => sum + file.source.length, 0) < 16 * 1024 * 1024) {
          const putIdentity = identity ?? (await bundleCacheIdentity(bundle, nextScope, target.path));
          if (putIdentity) {
            void request({
              type: "cache/put",
              identity: putIdentity,
              value: { bundle },
              visibility: bundle.private ? "private" : "public",
            }).catch(() => undefined);
          }
        }
      } catch (error) {
        if (token !== generation.current) return;
        const message = error instanceof RequestError ? error.info.message : error instanceof Error ? error.message : t.networkError;
        setAnalysis({ ...emptyAnalysis, status: "error", key, error: message });
      }
    },
    [inspectLearning, kernel, t],
  );

  // Context from the service worker: analyze files automatically, show a
  // deliberate entry point for repository pages.
  useEffect(() => {
    const port = connectPanel();
    port.onMessage.addListener((event: BackgroundEvent) => {
      if (event.type === "context") {
        setContext(event.context);
      } else if (event.type === "auth") {
        setAuth(event.status);
      } else if (event.type === "cache") {
        setCache(event.entries);
      }
    });
    void request<{ status: AuthStatus }>({ type: "auth/status" }).then(({ status }) => setAuth(status)).catch(() => {});
    void request<{ context: GitHubContext | null }>({ type: "context/request" })
      .then(({ context: current }) => setContext(current))
      .catch(() => {});
    void request<{ entries: CachedRepository[] }>({ type: "cache/list" }).then(({ entries }) => setCache(entries)).catch(() => {});
    setVersion(chrome.runtime.getManifest().version);
    return () => port.disconnect();
  }, []);

  // React to page and scope changes. Selection-only changes are handled by the
  // following effect without resubmitting or rebuilding the file.
  useEffect(() => {
    if (!context) {
      analysisKeyRef.current = null;
      setAnalysis(emptyAnalysis);
      return;
    }
    if (context.kind !== "file") {
      analysisKeyRef.current = null;
      setAnalysis({ ...emptyAnalysis, status: "idle" });
      return;
    }
    const key = `${contextKey(context)}#${scope}`;
    // A key that already ran (ready, cancelled or failed) never restarts on its
    // own: cancellation is sticky and retries stay explicit.
    if (analysisKeyRef.current === key) return;
    if (scope === "repo" || context.source) {
      void runAnalysis(context, scope);
    }
  }, [context, scope, runAnalysis]);

  // A new selection targets a token inside the existing snapshot; it must never
  // re-run repository analysis or overwrite an explicitly projected scale.
  useEffect(() => {
    if (analysis.status !== "ready" || !context || context.kind !== "file") return;
    const key = selectionKey(context);
    if (!key || key === lastSelectionKey.current) return;
    const target = selectionTarget(context);
    if (!target) return;
    lastSelectionKey.current = key;
    void inspectLearning(target, depthRef.current);
  }, [context, analysis.status, inspectLearning]);

  // Range-first scope inputs follow the page anchor or selection, but a manual
  // edit is never overwritten by an unrelated state update.
  useEffect(() => {
    if (!context?.path) {
      rangePrefillKey.current = null;
      return;
    }
    const key = [
      context.url,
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
      setRangeScope("line_range");
      setRangeStart("1");
      setRangeEnd("1");
    }
  }, [context]);

  // A valid page selection is the highest-priority scope and is analyzed
  // without requiring repository-wide work.
  useEffect(() => {
    if (
      analysis.status !== "ready" ||
      !context?.path ||
      context.startLine == null
    ) {
      return;
    }
    const lineAnchor = context.selectionKind === "anchor";
    if (rangeScope === "selection" && lineAnchor && context.endColumn == null) return;
    if (rangeScope !== "selection" && !(rangeScope === "line_range" && lineAnchor)) return;
    const key = [
      analysis.key ?? "",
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
  }, [analysis.status, analysis.key, context, rangeScope, runRangeAnalysis]);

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
      void kernel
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
  }, [tab, selectedId, direction, hops, analysis.status, kernel]);

  useEffect(() => {
    if (!query.trim() || analysis.status !== "ready") {
      setSearchResults([]);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      void kernel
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
  }, [query, analysis.status, kernel]);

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

  const selectedNode = selectedId && analysis.graph ? analysis.graph.summary.nodes[selectedId] ?? null : null;
  const sourcePath = learning.anchor?.snapshot.path ?? selectedNode?.source?.path ?? null;
  const sourceText =
    sourcePath && analysis.bundle
      ? analysis.bundle.files.find((file) => file.path === sourcePath)?.source ?? null
      : null;

  const revealSpan = useCallback((path: string, startLine: number, endLine: number) => {
    const current = contextRef.current;
    if (!current?.owner || !current.repo) return;
    if (path === current.path) {
      void request({ type: "context/highlight", startLine, endLine });
      return;
    }
    const anchor = `${path}#L${startLine}-L${endLine}`;
    const ref = current.commit ?? current.ref ?? "";
    const url = `https://github.com/${current.owner}/${current.repo}/blob/${ref}/${anchor}`;
    void chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
      if (tab?.id) void chrome.tabs.update(tab.id, { url });
    });
  }, []);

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
    void request({ type: "source/cancel" }).catch(() => undefined);
    kernel.cancel();
    setNotice(t.cancelled);
    setAnalysis((state) => ({ ...state, status: "idle" }));
  }, [kernel, t]);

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
    setScope("repo");
  }, []);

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
      {context && context.kind !== "file" && (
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

      {context && context.kind === "file" && !settingsOpen && (
        <>
          <nav className="tabs" role="tablist">
            {(["explain", "structure", "trace", "learn"] as Tab[]).map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={tab === value}
                className={tab === value ? "tab active" : "tab"}
                onClick={() => setTab(value)}
              >
                {value === "explain" ? t.tabExplain : value === "structure" ? t.tabStructure : value === "trace" ? t.tabTrace : t.tabLearn}
              </button>
            ))}
          </nav>

          <div className="status">
            {analysis.status === "loading" ? (
              <Spinner label={t.analyzing} />
            ) : (
              <>
                <Chip tone={analysis.visibleOnly ? "warn" : "neutral"}>{analysis.visibleOnly ? t.scopeFile : t.scopeRepo}</Chip>
                {analysis.coverage && !analysis.coverage.complete && <Chip tone="warn">{t.partial}</Chip>}
                {analysis.elapsedMs != null && (
                  <span className="timing">
                    {t.analysisMs} {Math.round(analysis.elapsedMs)} ms
                  </span>
                )}
              </>
            )}
            {analysis.status === "loading" && (
              <button type="button" className="link" onClick={cancel}>
                {t.cancel}
              </button>
            )}
          </div>

          {analysis.status === "loading" && <Spinner label={t.loadingKernel} />}

          {analysis.status === "ready" && (
            <Section title={t.analysisScope}>
              <div className="range-controls">
                <select
                  aria-label={t.analysisScope}
                  value={rangeScope}
                  disabled={rangeStatus === "loading"}
                  onChange={(event) => setRangeScope(event.target.value as AnalysisScopeKind)}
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
                        onChange={(event) => setRangeStart(event.target.value)}
                      />
                    </label>
                    <label>
                      {t.endLine}
                      <input
                        type="number"
                        min={1}
                        value={rangeEnd}
                        disabled={rangeScope === "selection"}
                        onChange={(event) => setRangeEnd(event.target.value)}
                      />
                    </label>
                  </>
                )}
                <button
                  type="button"
                  className="primary"
                  disabled={rangeStatus === "loading"}
                  onClick={() => void runRangeAnalysis(rangeScope, rangeStart, rangeEnd)}
                >
                  {t.analyzeRange}
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => {
                    if (context.startLine == null) {
                      setRangeError(t.rangeNoSelection);
                      return;
                    }
                    setRangeScope("selection");
                    setRangeStart(String(context.startLine));
                    setRangeEnd(String(context.endLine ?? context.startLine));
                    setRangeError(null);
                  }}
                >
                  {t.fillSelection}
                </button>
              </div>
              {rangeError && <p className="note error-text">{rangeError}</p>}
              {rangeStatus === "loading" && <Spinner label={t.analyzing} />}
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

          {analysis.status === "idle" && context.source && (
            <div className="error-panel">
              <p>{t.selectCode}</p>
              <button type="button" className="primary" onClick={() => void runAnalysis(context, scope)}>
                {t.retry}
              </button>
            </div>
          )}

          {analysis.status === "error" && (
            <div className="error-panel">
              <p>{analysis.error}</p>
              <button type="button" className="primary" onClick={() => context && void runAnalysis(context, scope)}>
                {t.retry}
              </button>
              {scope === "file" && context.source && (
                <button type="button" className="ghost" onClick={expandRepository}>
                  {t.expandRepo}
                </button>
              )}
            </div>
          )}

          {analysis.status === "ready" && analysis.graph && (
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
                    onScale={changeScale}
                    onZoomIn={() => void projectTo("token", "learning/zoomIn")}
                    onZoomOut={() => void projectTo("file", "learning/zoomOut")}
                    onRelated={openRelated}
                    onHighlight={highlightAnchor}
                  />
                  <div className="footer-actions">
                    <button type="button" className="ghost" onClick={() => setShowGraph((value) => !value)}>
                      {t.showGraph}
                    </button>
                    {scope === "file" ? (
                      <button type="button" className="ghost" onClick={expandRepository}>
                        {t.expandRepo}
                      </button>
                    ) : (
                      <button type="button" className="ghost" onClick={() => setScope("file")}>
                        {t.scopeFile}
                      </button>
                    )}
                    {learning.anchor && (
                      <button type="button" className="ghost" onClick={highlightAnchor}>
                        {t.openOnGithub}
                      </button>
                    )}
                  </div>
                  {showGraph && (
                    <GraphView
                      summary={analysis.graph.summary}
                      focusId={selectedId}
                      mode="frontier"
                      onSelect={(id) => selectNode(id)}
                    />
                  )}
                  {analysis.visibleOnly && <p className="note">{t.pageModeNote}</p>}
                  {!analysis.visibleOnly && <p className="note">{t.repoModeNote}</p>}
                  {context.privateView && !auth?.tokenSession && <p className="note">{t.authNeeded}</p>}
                </>
              )}
              {tab === "structure" && (
                <StructureView
                  summary={analysis.graph.summary}
                  currentPath={context.path}
                  language={language}
                  results={searchResults}
                  searching={searching}
                  query={query}
                  onQuery={setQuery}
                  onSelect={selectNode}
                />
              )}
              {tab === "trace" && (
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
                    {analysis.coverage.diagnostics.map((diagnostic) => (
                      <li key={`${diagnostic.code}-${diagnostic.message}`}>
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
