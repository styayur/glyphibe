// SPDX-License-Identifier: MPL-2.0
import { useEffect, useState } from "react";
import type { GraphEdge, GraphNode, GraphSummary, Impact } from "../shared/graph";
import type { Language } from "../shared/i18n";
import { messages } from "../shared/i18n";
import { Empty, Section, Spinner, kindLabel } from "./bits";
import type { KernelClient } from "./kernel-client";
import { graphLabel, type Direction } from "./reader";

interface Neighborhood {
  nodes: GraphNode[];
  edges: GraphEdge[];
  truncated: boolean;
  indexComplete: boolean;
}

export interface TraceViewProps {
  mode: "map" | "trace" | "impact";
  kernel: KernelClient;
  summary: GraphSummary;
  node: GraphNode | null;
  impact: Impact | null;
  loading: boolean;
  error?: boolean;
  direction: Direction;
  hops: number;
  language: Language;
  onDirection: (value: Direction) => void;
  onHops: (value: number) => void;
  onSelect: (id: string, extra?: GraphNode) => void;
}

export function TraceView({ mode, kernel, summary, node, impact, loading, error, direction, hops, language, onDirection, onHops, onSelect }: TraceViewProps) {
  const t = messages[language];
  const [near, setNear] = useState<Neighborhood | null>(null);
  const [failed, setFailed] = useState(false);
  const id = node?.id;
  useEffect(() => {
    setNear(null);
    setFailed(false);
    if (!id || mode === "impact") return;
    let stale = false;
    void kernel.call<Neighborhood>("graph/related_symbols", { nodeId: id, limit: 80, maxBytes: 262144 })
      .then((result) => { if (!stale) setNear(result); })
      .catch(() => { if (!stale) setFailed(true); });
    return () => { stale = true; };
  }, [kernel, id, mode, summary]);
  if (!node) return <Empty>{t.traceHint}</Empty>;
  const incoming = direction !== "downstream";
  const outgoing = direction !== "upstream";
  const matching = near?.edges.filter((edge) =>
    (incoming && edge.target === id) || (outgoing && edge.source === id)) ?? [];
  const reachable = impact?.reachability.nodes ?? [];
  return (
    <div className="trace">
      {mode !== "map" && <>
        <h2>{graphLabel(node, language)}</h2>
        {node.source && <span className="note">{node.source.path} · L{node.source.start_line}</span>}
        <div className="controls">
          <select value={direction} onChange={(event) => onDirection(event.target.value as Direction)}
            aria-label={mode === "impact" ? t.traceTitle : t.traceRelations}>
            <option value="upstream">{t.traceUpstream}</option>
            <option value="downstream">{t.traceDownstream}</option>
            <option value="both">{t.traceBoth}</option>
          </select>
          {mode === "impact" && <label className="hops">
            {t.hops}
            <select value={hops} onChange={(event) => onHops(Number(event.target.value))}>
              {[1, 2, 3, 4, 6].map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>}
        </div>
      </>}
      {(error || failed) && <p role="alert" className="warning">{t.unavailable}</p>}
      {(loading || (!near && !failed && mode !== "impact")) && <Spinner label={t.analyzing} />}
      {mode !== "impact" && near && <>
        <p className="note">{t.scopeNote}</p>
        {(!near.indexComplete || near.truncated) && <p role="status" className="warning">{t.incomplete}</p>}
        {matching.length === 0 ? <Empty>{t.noResults}</Empty> :
          <ul className="rows">
            {matching.map((edge) => {
              const isUp = edge.target === id;
              const other = near.nodes.find((item) => item.id === (isUp ? edge.source : edge.target));
              if (!other) return null;
              const relation = edge.relation === "calls" ? (isUp ? t.callers : t.callees) : (isUp ? t.incoming : t.outgoing);
              return <li key={edge.id}>
                <button className="row-button" type="button" onClick={() => onSelect(other.id, other)}>
                  <span className="node-kind">{relation}</span>
                  <span className="row-label">{graphLabel(other, language)}</span>
                  <span className="row-meta">{t[edge.evidence.kind]} {other.source && "· " + other.source.path + ":" + other.source.start_line}</span>
                </button>
              </li>;
            })}
          </ul>}
        {mode === "trace" && node.kind === "function" && !matching.some((edge) => edge.relation === "calls") &&
          <p className="note">{t.noCalls}</p>}
      </>}
      {mode === "impact" && impact && <>
        <p>{t.impactLimit}</p>
        <div className="counts">
          <div><strong>{impact.components}</strong><span>{t.impactComponents}</span></div>
          <div><strong>{impact.functions}</strong><span>{t.impactFunctions}</span></div>
          <div><strong>{impact.tests}</strong><span>{t.impactTests}</span></div>
          <div><strong>{impact.interfaces}</strong><span>{t.impactInterfaces}</span></div>
        </div>
        {(impact.reachability.truncated || impact.scope.truncated || reachable.length > 200 ||
          reachable.some((item) => !summary.nodes[item])) && <p className="warning">{t.truncated}</p>}
        <Section title={t.neighbors}>
          {reachable.length === 0 ? <Empty>{t.noResults}</Empty> : <ul className="rows">
            {reachable.slice(0, 200).map((item) => {
              const reached = summary.nodes[item];
              if (!reached) return null;
              return (
                <li key={item}>
                  <button type="button" className="row-button" onClick={() => onSelect(item, reached)}>
                    <span className="node-kind">{kindLabel(reached.kind, language)}</span>
                    <span className="row-label">{graphLabel(reached, language)}</span>
                    {reached.source && <span className="row-meta">{reached.source.path}:{reached.source.start_line}</span>}
                  </button>
                </li>
              );
            })}
          </ul>}
        </Section>
      </>}
    </div>
  );
}
