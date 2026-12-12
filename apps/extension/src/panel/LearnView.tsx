// SPDX-License-Identifier: MPL-2.0
import type { ConceptRecord } from "../shared/graph";
import type { KnowledgeRef } from "../shared/learning";
import type { Language } from "../shared/i18n";
import { messages } from "../shared/i18n";
import { Empty, Section } from "./bits";

export interface LearnViewProps {
  language: Language;
  concepts: KnowledgeRef[];
  path: ConceptRecord[];
  query: string;
  results: ConceptRecord[];
  onQuery: (value: string) => void;
  onConcept: (id: string) => void;
}

export function LearnView({ language, concepts, path, query, results, onQuery, onConcept }: LearnViewProps) {
  const t = messages[language];
  const active = path.at(-1);
  return (
    <div className="learn">
      {concepts.length === 0 ? <Empty>{t.learnEmpty}</Empty> : (
        <Section title={t.learnConcepts}>
          <div className="actions">
            {concepts.map((concept) =>
              <button key={concept.id} className="link" onClick={() => onConcept(concept.id)}>{concept.label}</button>)}
          </div>
        </Section>
      )}
      {active && <>
        <Section title={t.learnPath}>
          <ol className="path">
            {path.map((concept) => <li key={concept.id}>
              <button type="button" className="link" onClick={() => onConcept(concept.id)}>{concept.label[language]}</button>
              <p>{concept.description[language]}</p>
            </li>)}
          </ol>
        </Section>
        <details key={active.id}>
          <summary>{t.question}</summary>
          <p>{t.quiz}</p>
          <p>{active.description[language]}</p>
          <details><summary>{t.hint}</summary><p>{active.label[language].slice(0, 1)}…</p></details>
          <details><summary>{t.answer}</summary><p>{active.label[language]}</p></details>
          <details><summary>{t.review}</summary><p>{t.practice}</p></details>
        </details>
      </>}
      <Section title={t.learnSearch}>
        <input className="search" aria-label={t.learnSearch} value={query} placeholder={t.learnSearch}
          onChange={(event) => onQuery(event.target.value)} />
        <ul className="rows">
          {results.map((concept) => (
            <li key={concept.id}>
              <button type="button" className="row-button" onClick={() => onConcept(concept.id)}>
                <strong>{concept.label[language]}</strong>
                <span>{concept.description[language]}</span>
              </button>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
