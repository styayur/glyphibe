// SPDX-License-Identifier: MPL-2.0
import type { Explanation, GraphNode } from "../shared/graph";
import type { Language } from "../shared/i18n";
import { messages } from "../shared/i18n";
import { Chip, DepthPicker, Empty, EvidenceLine, Section, kindLabel } from "./bits";

export interface ExplainViewProps {
  node: GraphNode | null;
  explanation: Explanation | null;
  depth: number;
  language: Language;
  source: string | null;
  onDepth: (depth: number) => void;
  onHighlight: () => void;
}

export function ExplainView({ node, explanation, depth, language, source, onDepth, onHighlight }: ExplainViewProps) {
  const t = messages[language];
  if (!node) return <Empty>{t.noSelection}</Empty>;
  const span = explanation?.source ?? node.source;
  const lines = source?.split("\n") ?? [];
  const peekStart = span ? Math.max(1, span.start_line - 1) : 0;
  const peekEnd = span ? Math.min(lines.length, span.end_line + 1) : 0;
  return (
    <div className="explain">
      <div className="object-head">
        <div>
          <span className="kind">{kindLabel(node.kind, language)}</span>
          <h2>{node.label}</h2>
        </div>
        <DepthPicker value={depth} onChange={onDepth} language={language} />
      </div>
      <div className="meta-row">
        {span && (
          <Chip>
            {span.path}:{span.start_line}–{span.end_line}
          </Chip>
        )}
        {node.language && <Chip>{node.language}</Chip>}
        {node.evidence.kind === "inferred" && <Chip tone="warn">{t.inferred}</Chip>}
        {span && (
          <button type="button" className="link" onClick={onHighlight}>
            {t.source}
          </button>
        )}
      </div>

      {explanation && (
        <>
          <p className="lead">{node.summary}</p>
          {explanation.facts.length > 0 && (
            <Section title={t.facts}>
              <ul className="facts">
                {explanation.facts.map((fact) => (
                  <li key={fact}>{fact}</li>
                ))}
              </ul>
            </Section>
          )}
          {explanation.uncertainty.length > 0 && (
            <Section title={t.uncertainty}>
              <ul className="uncertainty">
                {explanation.uncertainty.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </Section>
          )}
          {explanation.steps.length > 0 && (
            <Section title={t.steps}>
              <ol className="steps">
                {explanation.steps.map((step) => (
                  <li key={step.title}>
                    <strong>{step.title}</strong>
                    <span>{step.detail}</span>
                  </li>
                ))}
              </ol>
            </Section>
          )}
          {explanation.static_bindings.length > 0 && (
            <Section title={t.bindings}>
              <ul className="bindings">
                {explanation.static_bindings.map((binding) => (
                  <li key={`${binding.node_id}-${binding.binding_pattern}`}>
                    <code>{binding.literal_syntax}</code>
                    <span>{binding.binding_pattern}</span>
                    <em>{binding.certainty}</em>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          <Section title={t.evidence}>
            <EvidenceLine evidence={explanation.evidence} language={language} />
            {explanation.evidence.sources.slice(0, 6).map((evidenceSource) => (
              <p className="evidence-source" key={`${evidenceSource.path}:${evidenceSource.start_line}:${evidenceSource.end_line}`}>
                {evidenceSource.path}:{evidenceSource.start_line}–{evidenceSource.end_line}
              </p>
            ))}
          </Section>
        </>
      )}

      {source && span && (
        <Section title={t.source}>
          <pre className="source-peek" aria-label={`${span.path} lines ${peekStart}-${peekEnd}`}>
            {lines.slice(peekStart - 1, peekEnd).map((line, index) => {
              const number = peekStart + index;
              const active = number >= span.start_line && number <= span.end_line;
              return (
                <div key={number} className={active ? "source-line active" : "source-line"}>
                  <span className="source-number">{number}</span>
                  <span className="source-text">{line.replace(/\t/g, "    ") || " "}</span>
                </div>
              );
            })}
          </pre>
        </Section>
      )}
    </div>
  );
}
