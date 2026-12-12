// SPDX-License-Identifier: MPL-2.0
import type { Language } from "../shared/i18n";
import { messages } from "../shared/i18n";
import type { Capabilities, EffectiveRange, LearningAnchor, LearningExplanation, RangeAnalysis } from "../shared/learning";
import type { CoverageReport } from "../shared/protocol";
import { Section } from "./bits";
import { expansions, profiles, scopes, term } from "./reader";

interface Props {
  analysis: RangeAnalysis | null;
  language: Language;
  anchor: LearningAnchor | null;
  explanation: LearningExplanation | null;
  capabilities: Capabilities | null;
  elapsed: number | null;
  graphElapsed: number | null;
  coverage: CoverageReport | null;
  errors: (string | null)[];
  onReveal: (range: EffectiveRange) => void;
}

export function RangeView({ analysis, language, anchor, explanation, capabilities, elapsed, graphElapsed, coverage, errors, onReveal }: Props) {
  const t = messages[language];
  const token = analysis?.tokens.find((item) => item.id === anchor?.token_id);
  const diagnostics = new Set([...errors, ...(anchor?.notes ?? []), ...(analysis?.limitations ?? []),
    ...(explanation?.limitations ?? []), ...(capabilities?.limitations ?? []),
    ...(coverage?.diagnostics.map(({code, message}) => code + " · " + message) ?? [])].filter(Boolean));
  return (
    <Section title={t.details}>
      {analysis && <>
        <p>{term(scopes, analysis.scope, language)} · {term(profiles, analysis.profile, language)} · {analysis.language}</p>
        <p>{t.requestedRange} · {analysis.requested.start_line}–{analysis.requested.end_line}</p>
        <p>{analysis.coverage.complete ? t.rangeComplete : t.rangePartial}</p>
        <p>{analysis.coverage.analyzed_tokens} {t.tokens} · {analysis.coverage.analyzed_statements} {t.statements} · {analysis.coverage.analyzed_blocks} {t.blocks}</p>
        {analysis.cache_hit != null && <p>{analysis.cache_hit ? t.rangeHit : t.rangeMiss}</p>}
        {elapsed != null && <p className="timing">{t.analysisMs} · {Math.round(elapsed)} ms</p>}
        <Section title={t.expandedContext}>
          {analysis.effective.map((range) => (
            <div key={range.start_byte} className="actions">
              <button className="link" onClick={() => onReveal(range)}>{range.start_line}–{range.end_line}</button>
              <span>{range.reasons.map((reason) => term(expansions, reason, language)).join(" · ")}</span>
            </div>
          ))}
        </Section>
      </>}
      {graphElapsed != null && <p className="timing">{t.graph} · {Math.round(graphElapsed)} ms</p>}
      {anchor && <dl>
        <dt>{t.snapshot}</dt><dd>{anchor.snapshot.path} · <code>{anchor.snapshot.content_hash}</code></dd>
        <dt>{t.anchorId}</dt><dd><code>{anchor.id}</code></dd>
        {token && <><dt>{t.syntaxNode}</dt><dd><code>{token.syntax_kind} · {token.parent_kind}</code></dd></>}
        {explanation && <><dt>{t.method}</dt><dd>{explanation.evidence.method}</dd></>}
      </dl>}
      {capabilities && <Section title={t.capabilities}>
        <ul className="diagnostics">
          {(["token", "line", "block", "symbols", "control_flow", "data_flow"] as const).map((name) =>
            <li key={name}>{name} · {String(capabilities[name])}</li>)}
          <li>{capabilities.supported_syntax.join(", ")}</li>
          <li>{capabilities.unsupported_syntax.join(", ")}</li>
        </ul>
      </Section>}
      {(diagnostics.size > 0 || explanation?.sections.length) ? <details>
        <summary>{t.raw}</summary>
        <ul className="diagnostics">{Array.from(diagnostics, (note) => <li key={note}>{note}</li>)}</ul>
        {explanation?.sections.map((section) => <Section key={section.id} title={section.title}><p>{section.body}</p></Section>)}
      </details> : null}
    </Section>
  );
}
