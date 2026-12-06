// SPDX-License-Identifier: MPL-2.0
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AuthStatus,
  BackgroundEvent,
  CachedRepository,
  CoverageReport,
  GitHubContext,
  SourceBundle,
} from "../shared/protocol";
import type { ConceptRecord, Explanation, GraphNode, GraphSummary, Impact, IndexedGraph } from "../shared/graph";
import { indexGraph, nodeAt } from "../shared/graph";
import type { Language } from "../shared/i18n";
import { detectLanguage, messages } from "../shared/i18n";
import { KernelClient } from "./kernel-client";
import { RequestError, connectPanel, request } from "./api";
import { Chip, Empty, Section, Spinner } from "./bits";
import { ExplainView } from "./ExplainView";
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

function contextKey(context: GitHubContext): string {
  return [context.owner, context.repo, context.commit ?? context.ref ?? "", context.path ?? "", scopeOf(context)].join("|");
}

function scopeOf(context: GitHubContext): string {
  return context.kind === "file" ? context.path ?? "" : context.url;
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
  const [explanation, setExplanation] = useState<Explanation | null>(null);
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

  const kernel = useRef(new KernelClient((message) => setAnalysis((state) => ({ ...state, status: "error", error: message })))).current;
  const generation = useRef(0);
  const depthRef = useRef(depth);
  const languageRef = useRef(language);
  const selectedRef = useRef<string | null>(null);
  const graphRef = useRef<IndexedGraph | null>(null);
  const analysisKeyRef = useRef<string | null>(null);
  const contextRef = useRef<GitHubContext | null>(null);
  depthRef.current = depth;
  languageRef.current = language;
  selectedRef.current = selectedId;
  graphRef.current = analysis.graph;
  contextRef.current = context;

  const t = messages[language];

  const explainNode = useCallback(
    async (id: string, level: number) => {
      try {
        const value = await kernel.call<Explanation>("explain", { nodeId: id, depth: level, language: languageRef.current });
        if (selectedRef.current === id) setExplanation(value);
      } catch {
        setExplanation(null);
      }
    },
    [kernel],
  );

  const selectNode = useCallback(
    (id: string | null) => {
      setSelectedId(id);
      setExplanation(null);
      if (id) void explainNode(id, depthRef.current);
    },
    [explainNode],
  );

  const runAnalysis = useCallback(
    async (target: GitHubContext, nextScope: Scope, fromCache = false) => {
      const token = ++generation.current;
      const key = `${contextKey(target)}#${nextScope}`;
      analysisKeyRef.current = key;
      kernel.cancel();
      const started = performance.now();
      setAnalysis({ ...emptyAnalysis, status: "loading", key });
      setSelectedId(null);
      setExplanation(null);
      setImpact(null);
      try {
        let bundle: SourceBundle | null = null;
        if (fromCache) {
          const bucket = `${target.owner}/${target.repo}@${target.commit ?? target.ref ?? ""}#${nextScope}`;
          const cached = await request<{ value: { bundle: SourceBundle } | null }>({ type: "cache/get", bucket });
          bundle = cached.value?.bundle ?? null;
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
        if (token !== generation.current || finished.nodes === 0) return;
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
          void explainNode(chosen.id, depthRef.current);
        }
        // The page selection may have reached the service worker while the
        // kernel was still loading; re-read it once the graph is ready.
        void request<{ context: GitHubContext | null }>({ type: "context/request" })
          .then(({ context: latest }) => {
            if (token !== generation.current || !latest || latest.url !== target.url) return;
            if (latest.startLine == null) return;
            const found = nodeAt(indexed, latest.path ?? path, latest.startLine, latest.endLine ?? latest.startLine);
            if (found && found.id !== chosen?.id) selectNode(found.id);
          })
          .catch(() => undefined);
        if (bundle.files.reduce((sum, file) => sum + file.source.length, 0) < 16 * 1024 * 1024) {
          const bucket = `${bundle.repository}@${bundle.revision}#${nextScope}`;
          void request({
            type: "cache/put",
            bucket,
            value: { bundle },
            visibility: bundle.private ? "private" : "public",
          }).catch(() => undefined);
        }
      } catch (error) {
        if (token !== generation.current) return;
        const message = error instanceof RequestError ? error.info.message : error instanceof Error ? error.message : t.networkError;
        setAnalysis({ ...emptyAnalysis, status: "error", key, error: message });
      }
    },
    [explainNode, kernel, selectNode, t],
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

  // React to page context changes. Selection-only changes re-target the node
  // inside the existing graph instead of re-running analysis.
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
    if (analysisKeyRef.current === key) {
      const graph = graphRef.current;
      if (analysis.status === "ready" && graph && context.startLine) {
        const found = nodeAt(graph, context.path ?? "", context.startLine, context.endLine ?? context.startLine);
        if (found) selectNode(found.id);
      }
      return;
    }
    if (scope === "repo" || context.source) {
      void runAnalysis(context, scope);
    }
  }, [context, scope, analysis.status, runAnalysis, selectNode]);

  useEffect(() => {
    if (selectedId && analysis.status === "ready") void explainNode(selectedId, depth);
  }, [depth, selectedId, analysis.status, explainNode]);

  // Concepts linked by the current explanation.
  useEffect(() => {
    const terms = explanation?.concepts ?? [];
    if (terms.length === 0) {
      setConceptMatches([]);
      return;
    }
    let cancelled = false;
    void kernel
      .call<{ concepts: ConceptRecord[] }>("knowledge/search", { query: terms.join(" ") })
      .then(({ concepts }) => {
        if (!cancelled) setConceptMatches(concepts.slice(0, 6));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [explanation, kernel]);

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
  const sourceText =
    selectedNode?.source && analysis.bundle
      ? analysis.bundle.files.find((file) => file.path === selectedNode.source!.path)?.source ?? null
      : null;

  const highlight = useCallback((node: GraphNode | null) => {
    if (!node?.source) return;
    void request({ type: "context/highlight", startLine: node.source.start_line, endLine: node.source.end_line });
  }, []);

  const openOnGitHub = useCallback((node: GraphNode | null) => {
    const current = contextRef.current;
    if (!node?.source || !current?.owner || !current.repo) return;
    const anchor = `${node.source.path}#L${node.source.start_line}-L${node.source.end_line}`;
    if (node.source.path === current.path) {
      highlight(node);
      return;
    }
    const ref = current.commit ?? current.ref ?? "";
    const url = `https://github.com/${current.owner}/${current.repo}/blob/${ref}/${anchor}`;
    void chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
      if (tab?.id) void chrome.tabs.update(tab.id, { url });
    });
  }, [highlight]);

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
    kernel.cancel();
    setNotice(t.cancelled);
    setAnalysis((state) => ({ ...state, status: "idle" }));
  }, [kernel, t]);

  const changeLanguage = useCallback((next: Language) => {
    setLanguage(next);
    void chrome.storage.local.set({ language: next });
  }, []);

  useEffect(() => {
    void chrome.storage.local.get("language").then((stored) => {
      if (stored.language === "zh" || stored.language === "en") setLanguage(stored.language);
    });
    void chrome.storage.local.get("depth").then((stored) => {
      if (typeof stored.depth === "number" && stored.depth >= 1 && stored.depth <= 4) setDepth(stored.depth);
    });
  }, []);

  const depthChange = useCallback((next: number) => {
    setDepth(next);
    void chrome.storage.local.set({ depth: next });
  }, []);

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
                  <ExplainView
                    node={selectedNode}
                    explanation={explanation}
                    depth={depth}
                    language={language}
                    source={sourceText}
                    onDepth={depthChange}
                    onHighlight={() => {
                      highlight(selectedNode);
                      openOnGitHub(selectedNode);
                    }}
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
                    {selectedNode && (
                      <button type="button" className="ghost" onClick={() => openOnGitHub(selectedNode)}>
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
                  explanation={explanation}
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
