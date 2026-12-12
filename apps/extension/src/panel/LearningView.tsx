// SPDX-License-Identifier: MPL-2.0
import { useMemo } from "react";
import type {
  Capabilities,
  LearningAnchor,
  LearningExplanation,
  RelatedObject,
  Scale,
} from "../shared/learning";
import { SCALE_ORDER } from "../shared/learning";
import type { Language } from "../shared/i18n";
import { messages } from "../shared/i18n";
import { Chip, DepthPicker, Empty, EvidenceLine, Section, Spinner } from "./bits";

export interface LearningViewProps {
  anchor: LearningAnchor | null;
  explanation: LearningExplanation | null;
  related: RelatedObject[];
  capabilities: Capabilities | null;
  depth: number;
  language: Language;
  loading: boolean;
  error: string | null;
  notice: string | null;
  source: string | null;
  onDepth: (depth: number) => void;
  onScale: (scale: Scale) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onRelated: (object: RelatedObject) => void;
  onHighlight: () => void;
}

function scaleLabel(scale: Scale, language: Language): string {
  const t = messages[language];
  switch (scale) {
    case "token":
      return t.scaleToken;
    case "line":
      return t.scaleLine;
    case "block":
      return t.scaleBlock;
    case "file":
      return t.scaleFile;
    case "architecture":
      return t.scaleArchitecture;
  }
}

function statusLabel(status: LearningAnchor["status"], language: Language): string {
  const t = messages[language];
  switch (status) {
    case "complete":
      return t.statusComplete;
    case "partial":
      return t.statusPartial;
    case "ambiguous":
      return t.statusAmbiguous;
    case "unknown":
      return t.statusUnknown;
    case "stale":
      return t.statusStale;
  }
}

function statusTone(status: LearningAnchor["status"]): "neutral" | "ok" | "warn" | "error" {
  if (status === "complete") return "ok";
  if (status === "stale") return "error";
  return "warn";
}

function heading(anchor: LearningAnchor, explanation: LearningExplanation | null): string {
  if (explanation?.title) return explanation.title;
  if (anchor.token_id) return anchor.primary.path.split("/").pop() ?? anchor.primary.path;
  return anchor.primary.path.split("/").pop() ?? anchor.primary.path;
}

export function LearningView({
  anchor,
  explanation,
  related,
  capabilities,
  depth,
  language,
  loading,
  error,
  notice,
  source,
  onDepth,
  onScale,
  onZoomIn,
  onZoomOut,
  onRelated,
  onHighlight,
}: LearningViewProps) {
  const t = messages[language];
  const lines = useMemo(() => source?.split("\n") ?? [], [source]);
  if (!anchor && !loading && !error) return <Empty>{t.learningEmpty}</Empty>;

  const span = explanation?.anchor.primary ?? anchor?.primary ?? null;
  const peekStart = span ? Math.max(1, span.start_line - 1) : 0;
  const peekEnd = span ? Math.min(lines.length, span.end_line + 1, peekStart + 79) : 0;
  const notes = [...(anchor?.notes ?? []), ...(explanation?.limitations ?? [])].filter(
    (note, index, all) => all.indexOf(note) === index,
  );

  return (
    <div className="explain learning-view">
      <div className="scale-strip" role="radiogroup" aria-label={t.scale}>
        {SCALE_ORDER.map((scale) => (
          <button
            key={scale}
            type="button"
            role="radio"
            aria-checked={anchor?.scale === scale}
            className={anchor?.scale === scale ? "scale active" : "scale"}
            onClick={() => onScale(scale)}
            disabled={!anchor}
          >
            {scaleLabel(scale, language)}
          </button>
        ))}
      </div>

      {loading && <Spinner label={t.learningLoading} />}
      {error && (
        <div className="error-panel">
          <p>{error}</p>
        </div>
      )}
      {notice && <p className="note inline">{notice}</p>}

      {anchor && (
        <>
          <div className="object-head">
            <div>
              <span className="kind">{scaleLabel(anchor.scale, language)}</span>
              <h2>{heading(anchor, explanation)}</h2>
            </div>
            <DepthPicker value={depth} onChange={onDepth} language={language} />
          </div>
          <div className="meta-row">
            <Chip tone={statusTone(anchor.status)}>
              {t.anchorStatus}: {statusLabel(anchor.status, language)}
            </Chip>
            {span && (
              <Chip>
                {span.path}:{span.start_line}–{span.end_line}
              </Chip>
            )}
            {explanation?.language && <Chip>{explanation.language}</Chip>}
            {anchor.symbol && (
              <Chip tone={anchor.symbol.resolved ? "ok" : "warn"}>
                {anchor.symbol.resolved ? t.resolvedSymbol : t.unresolvedSymbol}
              </Chip>
            )}
            {span && (
              <button type="button" className="link" onClick={onHighlight}>
                {t.source}
              </button>
            )}
          </div>
          <div className="zoom-row">
            <button type="button" className="ghost" onClick={onZoomIn} disabled={anchor.scale === "token"}>
              − {t.zoomIn}
            </button>
            <button
              type="button"
              className="ghost"
              onClick={onZoomOut}
              disabled={anchor.scale === "architecture"}
            >
              {t.zoomOut} +
            </button>
            {anchor.symbol && (
              <span className="note inline">
                {anchor.symbol.name} · {anchor.symbol.scope || t.scaleFile}
              </span>
            )}
          </div>

          {explanation && (
            <>
              <p className="lead">{explanation.summary}</p>
              {explanation.sections.map((section) => (
                <Section key={section.id} title={section.title}>
                  {section.body.split("\n").filter(Boolean).map((line, index) => (
                    <p className="section-body" key={`${section.id}-${index}`}>
                      {line}
                    </p>
                  ))}
                  {section.evidence.length > 0 && (
                    <p className="evidence-source">
                      {section.evidence
                        .slice(0, 3)
                        .map((evidence) => `${evidence.path}:${evidence.start_line}–${evidence.end_line}`)
                        .join(" · ")}
                    </p>
                  )}
                </Section>
              ))}
            </>
          )}

          {anchor.candidates.length > 0 && (
            <Section title={t.candidates}>
              <ul className="facts">
                {anchor.candidates.map((candidate) => (
                  <li key={candidate}>
                    <code>{candidate}</code>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {explanation && explanation.knowledge.length > 0 && (
            <Section title={t.knowledge}>
              {explanation.knowledge.map((concept) => (
                <article className="concept" key={concept.id}>
                  <h4>{concept.label}</h4>
                  <p>{concept.description}</p>
                  <p className="note inline">{concept.evidence}</p>
                </article>
              ))}
            </Section>
          )}

          {related.length > 0 && (
            <Section title={t.relatedObjects}>
              <ul className="rows">
                {related.map((object) => (
                  <li key={`${object.relation}-${object.id}`}>
                    <button
                      type="button"
                      className="row-button"
                      disabled={!object.span}
                      onClick={() => onRelated(object)}
                    >
                      <span className="node-kind">{scaleLabel(object.scale, language)}</span>
                      <span className="row-label">{object.label}</span>
                      <span className="row-meta">
                        {object.span ? `L${object.span.start_line}` : object.relation}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {notes.length > 0 && (
            <Section title={t.limitations}>
              <ul className="uncertainty">
                {notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </Section>
          )}

          {explanation && (
            <Section title={t.evidence}>
              <EvidenceLine evidence={explanation.evidence} language={language} />
              <p className="note inline">{explanation.evidence.note}</p>
              {explanation.evidence.sources.slice(0, 8).map((evidence) => (
                <p
                  className="evidence-source"
                  key={`${evidence.path}:${evidence.start_byte}:${evidence.end_byte}`}
                >
                  {evidence.path}:{evidence.start_line}–{evidence.end_line}
                </p>
              ))}
            </Section>
          )}

          {capabilities && (
            <Section title={`${t.scale} · ${capabilities.language}`}>
              <div className="chips">
                {capabilities.token && <Chip tone="ok">{t.scaleToken}</Chip>}
                {capabilities.line && <Chip tone="ok">{t.scaleLine}</Chip>}
                {capabilities.block && <Chip tone="ok">{t.scaleBlock}</Chip>}
                {capabilities.control_flow && <Chip tone="ok">CFG</Chip>}
                {!capabilities.data_flow && <Chip tone="warn">data-flow</Chip>}
              </div>
              {capabilities.limitations.slice(0, 4).map((limit) => (
                <p className="note inline" key={limit}>
                  {limit}
                </p>
              ))}
            </Section>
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
              <p className="note inline">{t.learningFooter}</p>
              {anchor.status === "partial" && <p className="note inline">{statusLabel(anchor.status, language)}</p>}
            </Section>
          )}
        </>
      )}
    </div>
  );
}
