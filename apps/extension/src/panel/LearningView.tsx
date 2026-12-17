// SPDX-License-Identifier: MPL-2.0
import { LocalFlow, type LocalEvidence } from "./LocalFlow";
import { Illustration } from "./Illustration";
import { useState } from "react";
import type { ReactNode } from "react";
import type { SourceSpan } from "../shared/graph";
import type { LearningAnchor, LearningExplanation, PanelRange, RelatedObject, Scale, SemanticPart } from "../shared/learning";
import { SCALE_ORDER } from "../shared/learning";
import type { Language } from "../shared/i18n";
import { messages } from "../shared/i18n";
import { ChoiceBar, DepthPicker, Section, Spinner } from "./bits";
import { partLabels, readableError, resolvedCallable, roles, term } from "./reader";
import type { Direction, Intent } from "./reader";

export interface LearningViewProps {
  anchor: LearningAnchor | null;
  explanation: LearningExplanation | null;
  range: PanelRange | null;
  depth: number;
  language: Language;
  loading: boolean;
  error: string | null;
  notice: string | null;
  source: string | null;
  onDepth: (depth: number) => void;
  onScale: (scale: Scale) => void;
  onOpen: (span: SourceSpan, scale: Scale) => void;
  onReveal: (span: SourceSpan) => void;
  onIntent: (intent: Intent, direction?: Direction) => void;
  onConcept: (id: string) => void;
  onImport?: () => void;
  onFlow?: (anchor: LearningAnchor) => Promise<LocalEvidence>;
  onReferences?: (anchor: LearningAnchor) => Promise<RelatedObject[]>;
  children?: ReactNode;
}

type Reading = Pick<LearningViewProps, "language" | "onOpen" | "onReveal" | "range"> & {
  explanation: LearningExplanation;
};

const location = (span: SourceSpan) =>
  span.start_line === span.end_line ? `L${span.start_line}` : `L${span.start_line}–${span.end_line}`;

function SourceEvidence({ explanation, language, onReveal, source }: Reading & { source: string | null }) {
  const [open, setOpen] = useState(false);
  const t = messages[language];
  const span = explanation.anchor.primary;
  const last = Math.min(span.end_line, span.start_line + 5);
  const lines = open && source ? source.split("\n", last).slice(span.start_line - 1) : [];
  const sources = explanation.evidence.sources;
  return (
    <details className="evidence" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{t.readSource}</summary>
      {open && <>
        <div className="actions">
          <span className="note">{t[explanation.evidence.kind]}</span>
          {sources.slice(0, 8).map((item, i) =>
            <button key={i} className="link" onClick={() => onReveal(item)}>
              {item.path === span.path ? "" : item.path + " "}{location(item)}
            </button>)}
          {sources.length > 8 && <span className="note">{t.truncated}</span>}
        </div>
        {lines.length > 0 && <pre className="source-peek" aria-label={t.evidenceSources}>
          {lines.map((line, i) => <span className="source-line" key={i}>
            <span className="source-number">{i + span.start_line}</span>
            <span>{line || " "}</span>
          </span>)}
        </pre>}
        {last < span.end_line && <p className="note">{t.previewLimit}</p>}
      </>}
    </details>
  );
}

function Parts({ parts, language, onOpen, onReveal, range, explanation }: Reading & { parts: SemanticPart[] }) {
  const [limit, setLimit] = useState(16);
  const scale = explanation.scale;
  const t = messages[language];
  const chosen = range?.requested;
  return <>
    <ol className="parts">
      {parts.slice(0, limit).map(({ span, kind, text, detail }, index) => {
        const token = ["read", "write", "read_write", "operator", "call", "input"].includes(kind);
        const block = kind === "table" || kind === "definition" || kind === "export";
        const current = chosen && span.path === range?.snapshot.path &&
          chosen.start_line <= span.end_line && chosen.end_line >= span.start_line;
        return (
          <li key={index} className={kind}>
            <button type="button" className="part" aria-current={current && kind === "entry" ? "location" : undefined}
              onClick={() => {
                if (scale === "token") onReveal(span);
                else if (block || token || kind === "entry" || kind === "import") onOpen(span, block ? "block" : token || kind === "import" ? "token" : "line");
                else onReveal(span);
              }}>
              <span className="part-kind">{term(partLabels, kind, language)}</span>
              <span className="part-body">
                {text && <code>{text}</code>}
                {detail && detail !== text && detail !== explanation.summary && detail !== term(partLabels, kind, language) &&
                  kind !== "table" && kind !== "import" && <span>{detail}</span>}
              </span>
              <span className="part-line">{current && kind === "entry" ? t.current + " · " : ""}{location(span)}</span>
            </button>
          </li>
        );
      })}
    </ol>
    {limit < parts.length && <button type="button" className="link" onClick={() => setLimit(limit + 32)}>
      {t.revealMore} ({parts.length - limit})
    </button>}
  </>;
}

function ScaleReading(props: Reading) {
  const { explanation, language } = props;
  const t = messages[language];
  const doc = explanation.presentation;
  if (!doc || doc.version !== 1) return <>{explanation.sections.map((section) =>
    <Section key={section.id} title={section.title}><p>{section.body}</p></Section>)}</>;
  const parts = doc.parts;
  const group = (title: string, items: SemanticPart[]) => items.length > 0 &&
    <Section title={title}><Parts {...props} parts={items} /></Section>;
  const config = props.range?.document_kind === "config_document" || doc.kind === "table" ||
    parts.some((part) => part.kind === "table" || part.kind === "entry");
  switch (explanation.scale) {
    case "token":
      return <div className="dictionary">
        {parts.length === 1 && parts[0].kind === "context" && parts[0].detail ? (
          <Section title={t.inContext}>
            <p>{parts[0].detail}</p>
          </Section>
        ) : group(t.inContext, parts)}
        {doc.example && <Section title={t.example}><pre className="example">{doc.example}</pre></Section>}
      </div>;
    case "line": {
      if (config) return group(t.configDocument, parts);
      const multi = explanation.anchor.primary.start_line !== explanation.anchor.primary.end_line;
      const operands = new Set(["read", "write", "read_write", "operator", "input", "call"]);
      const statements = parts.filter(({kind}) => !operands.has(kind));
      if (multi && statements.length) {
        const values = parts.filter(({kind}) => operands.has(kind));
        return <>
          {group(t.sourceSteps, statements)}
          {values.length > 0 && <details>
            <summary>{t.values} ({values.length})</summary>
            <Parts {...props} parts={values} />
          </details>}
        </>;
      }
      return <>
        {!doc.truncated && <Illustration parts={parts} language={language} />}
        {group(t.sourceSteps, parts.filter((part) =>
          parts.length === 1 || part.kind !== "step" || part.detail !== explanation.summary))}
      </>;
    }
    case "block": {
      if (config) return group(t.contents, parts);
      const io = parts.filter(({ kind }) => kind === "input" || kind === "output");
      const steps = parts.filter(({ kind }) => kind !== "input" && kind !== "output");
      return <>
        {group(t.inputsOutputs, io)}
        {group(t.sourceSteps, steps)}
      </>;
    }
    case "file":
      return <div className="outline">{group(config ? t.configDocument : t.contents, parts)}</div>;
    case "architecture":
      return <div className="map">
        {group(t.nearby, parts.slice(0, 3))}
        {parts.length > 3 && <details><summary>{t.more}</summary>
          <Parts {...props} parts={parts.slice(3)} />
        </details>}
      </div>;
  }
}

function References({ explanation, language, onReferences, onOpen }:
  Pick<LearningViewProps, "language" | "onOpen" | "onReferences"> & { explanation: LearningExplanation }) {
  const [result, setResult] = useState<RelatedObject[] | "busy" | "error" | null>(null);
  const t = messages[language];
  const local = explanation.navigation.filter(({ relation, span }) => relation === "reference" && span);
  const refs = Array.isArray(result) ? result : local;
  return <details className="references" onToggle={(event) => {
    if (!event.currentTarget.open || result !== null || !onReferences) return;
    setResult("busy");
    void onReferences(explanation.anchor).then(setResult).catch(() => setResult("error"));
  }}>
    <summary>{t.references}</summary>
    <p className="note">{t.referenceLimit}</p>
    {result === "busy" ? <Spinner label={t.analyzing} /> : <>
      {result === "error" && <p role="alert" className="warning">{t.unavailable}</p>}
      {!refs.length && result !== "error" && <p className="note">{t.noResults}</p>}
      <div className="actions">
        {refs.map(({ span, access }, i) => span && <button key={i} className="link" onClick={() => onOpen(span, "token")}>
          {access && term(partLabels, access, language) + " · "}{location(span)} · {span.start_column}
        </button>)}
      </div>
    </>}
  </details>;
}

function Actions({ explanation, language, onScale, onIntent, onOpen, onImport, onReferences }:
  Pick<LearningViewProps, "language" | "onScale" | "onIntent" | "onOpen" | "onImport" | "onReferences"> &
  { explanation: LearningExplanation }) {
  const { anchor, navigation, presentation: doc, scale } = explanation;
  const t = messages[language];
  const config = doc?.parts.some(({ kind }) => kind === "table" || kind === "entry") || doc?.kind === "table" ||
    doc?.role === "config_key" || doc?.role === "config_value";
  const callable = resolvedCallable(anchor) || (scale === "block" && (doc?.kind === "function" || doc?.kind === "method"));
  const definition = navigation.find(({ relation }) => relation === "definition")?.span;
  const related = navigation.filter(({ relation, span }) => span && (
    relation === "parent_block" || relation === "child_block" || relation === "call_target"));
  const named = anchor.symbol || doc?.role === "local_variable" || doc?.role === "parameter" || doc?.role === "identifier" ||
    doc?.role === "function_name" || doc?.role === "method_name";
  return (
    <>
      <div className="actions next">
        {definition && anchor.symbol?.resolved &&
          <button className="link" onClick={() => onOpen(definition, "token")}>{t.definition} · {location(definition)}</button>}
        {onImport && <button className="link" onClick={onImport}>{t.openImport}</button>}
        {config && scale !== "file" && <button className="link" onClick={() => onScale(scale === "block" ? "file" : "block")}>
          {scale === "block" ? t.readFile : t.readTable}
        </button>}
        {!config && callable && <>
          <button className="link" onClick={() => onIntent("trace", "upstream")}>{t.whoCalls}</button>
          <button className="link" onClick={() => onIntent("trace", "downstream")}>{t.calls}</button>
        </>}
        {!config && !callable && scale === "token" &&
          <button className="link" onClick={() => onScale(named ? "block" : "line")}>
            {named ? t.readBlock : t.readLine}
          </button>}
        {!config && scale === "line" && <button className="link" onClick={() => onScale("block")}>{t.readBlock}</button>}
        {!config && scale === "block" && <button className="link" onClick={() => onIntent("impact")}>{t.impact}</button>}
        {!config && scale === "file" && <button className="link" onClick={() => onScale("architecture")}>{t.readArchitecture}</button>}
      </div>
      {scale === "token" && named && !config &&
        <References {...{ explanation, language, onReferences, onOpen }} />}
      {related.length > 0 && <details>
        <summary>{t.relatedObjects} ({related.length})</summary>
        {related.map(({ span, scale: next, relation }, i) => span && <button key={i} className="row-button"
          onClick={() => onOpen(span, next)}>
          {relation === "parent_block" ? t.parentBlock : relation === "child_block" ? t.childBlock : t.callTarget}
          <span className="row-label">{span.path}</span>
          <span className="row-meta">{location(span)}</span>
        </button>)}
      </details>}
    </>
  );
}

function Terms({ explanation, language, onConcept }: {
  explanation: LearningExplanation; language: Language; onConcept: (id: string) => void;
}) {
  const [termId, setTermId] = useState<string | null>(null);
  const terms = explanation.knowledge;
  if (!terms.length) return null;
  const active = terms.find(({ id }) => id === termId);
  const t = messages[language];
  return <section className="terms">
    <div className="actions">
      <span className="note">{t.terms}</span>
      {terms.slice(0, 3).map(({ id, label }) =>
        <button key={id} className="link" aria-expanded={termId === id}
          onClick={() => setTermId(id === termId ? null : id)}>{label}</button>)}
    </div>
    {active && <article className="concept">
      <p>{active.description}</p>
      <button className="link" onClick={() => onConcept(active.id)}>{t.prerequisites}</button>
    </article>}
  </section>;
}

export function LearningView(props: LearningViewProps) {
  const { anchor, explanation, language, depth, loading, error, notice, range,
    source, onDepth, onScale, onReveal, onOpen, onConcept, children } = props;
  const t = messages[language];
  if (!anchor && !loading && !error) return null;
  const doc = explanation?.presentation;
  const span = anchor?.primary;
  const status = anchor?.status;
  const warnings = new Set<string>();
  if (status === "stale") warnings.add(t.statusStale);
  if (!doc?.uncertainties.length) {
    if (status === "unknown") warnings.add(t.statusUnknown);
    if (status === "ambiguous") warnings.add(t.statusAmbiguous);
    if (status === "partial") warnings.add(t.statusPartial);
    if (range && !range.coverage.complete && status !== "partial") warnings.add(t.rangePartial);
    if (anchor?.symbol?.resolved === false) warnings.add(t.unresolvedSymbol);
    if (doc?.truncated) warnings.add(t.truncated);
  }
  if (range?.limitations.some((note) => note.startsWith("Extraction stopped at a safety budget"))) warnings.add(t.budget);
  for (const note of doc?.uncertainties ?? explanation?.limitations ?? []) {
    if (note && note !== explanation?.summary) warnings.add(note);
  }
  return (
    <article className="learning-view" data-scale={explanation?.scale} data-depth={explanation?.depth}>
      {anchor && <ChoiceBar className="scale" label={t.scale} active={SCALE_ORDER.indexOf(anchor.scale)}
        items={[t.scaleToken, t.scaleLine, t.scaleBlock, t.scaleFile, t.scaleArchitecture]}
        onPick={(index) => onScale(SCALE_ORDER[index])} />}
      {loading && <Spinner label={t.learningLoading} />}
      {error && <p role="alert" className="error-panel">{readableError(error, language)}</p>}
      {notice && <p className="note">{readableError(notice, language)}</p>}
      {anchor && span && <>
        <div className="meta-row">
          <span title={span.path}>{span.path.split("/").pop()}:{span.start_line}
            {span.end_line !== span.start_line && "–" + span.end_line}</span>
          <button type="button" className="link" onClick={() => onReveal(span)}>{t.source}</button>
        </div>
        {explanation && <div className="meaning" aria-live="polite">
          <div className="object-head">
            <h2>{anchor.scale === "file" ? t.scopeCurrentFile :
              anchor.scale === "architecture" ? t.scaleArchitecture : explanation.title}</h2>
            {doc?.role && <span className="note">{term(roles, doc.role, language)}</span>}
          </div>
          <p className="lead">{explanation.summary}</p>
        </div>}
        <DepthPicker value={depth} onChange={onDepth} language={language} />
        {warnings.size > 0 && <aside role="status" className="warning" aria-label={t.important}>
          {Array.from(warnings, (note) => <p key={note}>{note}</p>)}
        </aside>}
        {explanation && <>
          <Actions key={"actions" + anchor.id} {...props} explanation={explanation} />
          {children}
          <ScaleReading key={anchor.id} {...{ language, explanation, onOpen, onReveal, range }} />
          {props.onFlow && status === "complete" && (anchor.scale === "line" || anchor.scale === "block") &&
            <LocalFlow key={"flow" + anchor.id} language={language} load={() => props.onFlow!(anchor)} reveal={onReveal} />}
          <Terms key={"terms" + anchor.id} {...{ explanation, language, onConcept }} />
          <SourceEvidence key={"source" + anchor.id} {...{ explanation, language, onOpen, onReveal, range, source }} />
        </>}
      </>}
    </article>
  );
}
