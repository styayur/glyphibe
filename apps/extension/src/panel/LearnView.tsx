// SPDX-License-Identifier: MPL-2.0
import type { ConceptRecord, Explanation } from "../shared/graph";
import type { Language } from "../shared/i18n";
import { messages } from "../shared/i18n";
import { Empty, Section } from "./bits";

export interface LearnViewProps {
  explanation: Explanation | null;
  language: Language;
  concepts: ConceptRecord[];
  path: string[];
  pathConcepts: ConceptRecord[];
  query: string;
  results: ConceptRecord[];
  onQuery: (value: string) => void;
  onConcept: (id: string) => void;
}

function definition(concept: ConceptRecord, language: Language): string {
  return language === "zh" ? concept.definition.zh : concept.definition.en;
}

function term(concept: ConceptRecord, language: Language): string {
  return language === "zh" ? concept.term.zh : concept.term.en;
}

export function LearnView({ explanation, language, concepts, path, pathConcepts, query, results, onQuery, onConcept }: LearnViewProps) {
  const t = messages[language];
  const linked = explanation?.concepts ?? [];
  return (
    <div className="learn">
      {linked.length === 0 ? (
        <Empty>{t.learnEmpty}</Empty>
      ) : (
        <Section title={t.learnConcepts}>
          <div className="chips">
            {linked.map((concept) => (
              <button key={concept} type="button" className="chip chip-button" onClick={() => onConcept(concept)}>
                {concept}
              </button>
            ))}
          </div>
          {concepts.map((concept) => (
            <article className="concept" key={concept.id}>
              <h4>{term(concept, language)}</h4>
              <p>{definition(concept, language)}</p>
            </article>
          ))}
        </Section>
      )}
      {path.length > 0 && (
        <Section title={t.learnPath}>
          <ol className="path">
            {pathConcepts.map((concept) => (
              <li key={concept.id}>
                <button type="button" className="link" onClick={() => onConcept(concept.id)}>
                  {term(concept, language)}
                </button>
                <span>{definition(concept, language)}</span>
              </li>
            ))}
          </ol>
        </Section>
      )}
      <Section title={t.learnSearch}>
        <input
          className="search"
          value={query}
          placeholder={t.learnSearch}
          onChange={(event) => onQuery(event.target.value)}
        />
        <ul className="rows">
          {results.map((concept) => (
            <li key={concept.id}>
              <button type="button" className="row-button" onClick={() => onConcept(concept.id)}>
                <span className="row-label">{term(concept, language)}</span>
                <span className="row-meta">{definition(concept, language).slice(0, 48)}</span>
              </button>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
