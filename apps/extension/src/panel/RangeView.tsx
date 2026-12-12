// SPDX-License-Identifier: MPL-2.0
import type { Language } from "../shared/i18n";
import { messages } from "../shared/i18n";
import type { EffectiveRange, RangeAnalysis } from "../shared/learning";
import { Chip, Section } from "./bits";

interface Props {
  analysis: RangeAnalysis;
  language: Language;
  onReveal: (range: EffectiveRange) => void;
}

export function RangeView({ analysis, language, onReveal }: Props) {
  const t = messages[language];
  const reasons = (range: EffectiveRange) =>
    range.reasons.length === 0 ? "-" : range.reasons.map((reason) => reason.replaceAll("_", " ")).join(", ");
  return (
    <Section title={t.analyzedObjects}>
      <div className="chips">
        <Chip tone="neutral">{analysis.scope.replaceAll("_", " ")}</Chip>
        <Chip tone="neutral">{analysis.profile.replaceAll("_", " ")}</Chip>
        {analysis.cache_hit != null && <Chip>{analysis.cache_hit ? t.rangeHit : t.rangeMiss}</Chip>}
        <Chip tone={analysis.document_kind === "config_document" ? "warn" : "neutral"}>
          {analysis.document_kind === "config_document" ? t.configDocument : analysis.language}
        </Chip>
        <Chip tone={analysis.coverage.complete ? "ok" : "warn"}>
          {analysis.coverage.complete ? t.complete : t.partial}
        </Chip>
      </div>
      <p className="note">
        {t.requestedRange}: {analysis.requested.start_line}
        {analysis.requested.end_line > analysis.requested.start_line
          ? `–${analysis.requested.end_line}`
          : `:${analysis.requested.start_column + 1}`}
        {" · "}
        {analysis.coverage.requested_lines} / {analysis.coverage.parsed_lines} {t.lines}
      </p>
      <p className="note">
        {analysis.coverage.complete ? t.rangeComplete : t.rangePartial} ({analysis.coverage.analyzed_tokens} tokens,{" "}
        {analysis.coverage.analyzed_statements} statements, {analysis.coverage.analyzed_blocks} blocks)
      </p>
      {analysis.document_kind === "config_document" && <p className="note">{t.configNotice}</p>}
      <Section title={t.expandedContext}>
        <ul className="facts">
          {analysis.effective.map((range) => (
            <li key={`${range.start_byte}-${range.end_byte}`}>
              <button
                type="button"
                className="link"
                onClick={() => onReveal(range)}
                title={`${t.lines} ${range.start_line}–${range.end_line}`}
              >
                {range.start_line === range.end_line
                  ? `${range.start_line}:${range.start_column + 1}`
                  : `${range.start_line}–${range.end_line}`}
              </button>
              <span>{reasons(range)}</span>
              {range.note && <span className="note"> · {range.note}</span>}
            </li>
          ))}
        </ul>
      </Section>
      {analysis.blocks.length > 0 && (
        <Section title={analysis.document_kind === "config_document" ? t.configDocument : t.scaleBlock}>
          <ul className="facts">
            {analysis.blocks.slice(0, 40).map((block) => (
              <li key={block.id}>
                <code>{block.kind}</code>
                <span>{block.name || "(root)"}</span>
                <span className="note">
                  {" "}
                  · {block.span.start_line}–{block.span.end_line}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {analysis.statements.length > 0 && (
        <Section title={t.facts}>
          <ul className="facts">
            {analysis.statements.slice(0, 40).map((statement) => (
              <li key={statement.id}>
                <span className="note">
                  {statement.span.start_line} · {statement.kind}
                </span>
                <code>{statement.text}</code>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {analysis.limitations.length > 0 && (
        <Section title={t.limitations}>
          <ul className="diagnostics">
            {analysis.limitations.map((limitation) => (
              <li key={limitation}>{limitation}</li>
            ))}
          </ul>
        </Section>
      )}
    </Section>
  );
}
