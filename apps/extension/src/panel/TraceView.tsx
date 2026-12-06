// SPDX-License-Identifier: MPL-2.0
import type { GraphNode, GraphSummary, Impact } from "../shared/graph";
import type { Language } from "../shared/i18n";
import { messages } from "../shared/i18n";
import { Chip, Empty, Section } from "./bits";

export interface TraceViewProps {
  summary: GraphSummary;
  node: GraphNode | null;
  impact: Impact | null;
  loading: boolean;
  direction: "upstream" | "downstream" | "both";
  hops: number;
  language: Language;
  onDirection: (value: "upstream" | "downstream" | "both") => void;
  onHops: (value: number) => void;
  onSelect: (id: string) => void;
}

export function TraceView({ summary, node, impact, loading, direction, hops, language, onDirection, onHops, onSelect }: TraceViewProps) {
  const t = messages[language];
  if (!node) return <Empty>{t.traceHint}</Empty>;
  const reachable = impact?.reachability.nodes ?? [];
  return (
    <div className="trace">
      <h2>{node.label}</h2>
      <div className="controls">
        <select value={direction} onChange={(event) => onDirection(event.target.value as typeof direction)} aria-label={t.traceTitle}>
          <option value="upstream">{t.traceUpstream}</option>
          <option value="downstream">{t.traceDownstream}</option>
          <option value="both">{t.traceBoth}</option>
        </select>
        <label className="hops">
          {t.hops}
          <select value={hops} onChange={(event) => onHops(Number(event.target.value))}>
            {[1, 2, 3, 4, 6].map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
      </div>
      {loading && <Empty>…</Empty>}
      {impact && (
        <>
          <div className="counts">
            <div>
              <strong>{impact.components}</strong>
              <span>{t.impactComponents}</span>
            </div>
            <div>
              <strong>{impact.functions}</strong>
              <span>{t.impactFunctions}</span>
            </div>
            <div>
              <strong>{impact.tests}</strong>
              <span>{t.impactTests}</span>
            </div>
            <div>
              <strong>{impact.interfaces}</strong>
              <span>{t.impactInterfaces}</span>
            </div>
          </div>
          <p className="note">{impact.limitation || t.impactLimit}</p>
          {impact.reachability.truncated && <Chip tone="warn">{t.partial}</Chip>}
          <Section title={t.neighbors} aside={<Chip>{reachable.length}</Chip>}>
            {reachable.length === 0 ? (
              <Empty>{t.noResults}</Empty>
            ) : (
              <ul className="rows">
                {reachable.slice(0, 200).map((id) => {
                  const reached = summary.nodes[id];
                  if (!reached) return null;
                  return (
                    <li key={id}>
                      <button type="button" className="row-button" onClick={() => onSelect(id)}>
                        <span className={`node-kind kind-${reached.kind}`}>{reached.kind}</span>
                        <span className="row-label">{reached.label}</span>
                        {reached.source && <span className="row-meta">{reached.source.path}:{reached.source.start_line}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>
        </>
      )}
    </div>
  );
}
