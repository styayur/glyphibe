// SPDX-License-Identifier: MPL-2.0
import type { GraphNode, GraphSummary } from "../shared/graph";
import type { Language } from "../shared/i18n";
import { messages } from "../shared/i18n";
import { Chip, Empty, Section, kindLabel } from "./bits";

export interface StructureViewProps {
  summary: GraphSummary;
  currentPath: string | null;
  language: Language;
  results: GraphNode[];
  searching: boolean;
  query: string;
  onQuery: (value: string) => void;
  onSelect: (id: string) => void;
}

const objectKinds = new Set(["class", "function", "block", "statement", "expression"]);

export function StructureView({ summary, currentPath, language, results, searching, query, onQuery, onSelect }: StructureViewProps) {
  const t = messages[language];
  const nodes = Object.values(summary.nodes);
  const fileNodes = nodes
    .filter((node) => node.kind === "file")
    .sort((a, b) => (a.source?.path ?? "").localeCompare(b.source?.path ?? ""));
  const currentObjects = nodes
    .filter((node) => objectKinds.has(node.kind) && node.source?.path === currentPath)
    .sort((a, b) => (a.source!.start_line - b.source!.start_line) || a.label.localeCompare(b.label));
  const components = nodes.filter((node) => node.kind === "component");
  const clusters = nodes.filter((node) => node.kind === "cluster");

  const renderNode = (node: GraphNode) => (
    <li key={node.id}>
      <button type="button" className="row-button" onClick={() => onSelect(node.id)}>
        <span className={`node-kind kind-${node.kind}`}>{kindLabel(node.kind, language)}</span>
        <span className="row-label">{node.label}</span>
        {node.source && (
          <span className="row-meta">
            {node.source.path === currentPath ? `L${node.source.start_line}` : node.source.path}
          </span>
        )}
      </button>
    </li>
  );

  return (
    <div className="structure">
      <input
        className="search"
        value={query}
        placeholder={t.searchPlaceholder}
        onChange={(event) => onQuery(event.target.value)}
        aria-label={t.searchPlaceholder}
      />
      {query.trim() && (
        <Section title={`${t.searchPlaceholder} ${query}`}>
          {searching ? (
            <Empty>…</Empty>
          ) : results.length === 0 ? (
            <Empty>{t.noResults}</Empty>
          ) : (
            <ul className="rows">{results.map(renderNode)}</ul>
          )}
        </Section>
      )}
      {currentObjects.length > 0 && (
        <Section title={`${t.structureObjects} · ${currentPath}`}>
          <ul className="rows">{currentObjects.map(renderNode)}</ul>
        </Section>
      )}
      <Section title={t.structureFiles} aside={<Chip>{fileNodes.length}</Chip>}>
        <ul className="rows scrolled">{fileNodes.slice(0, 500).map(renderNode)}</ul>
      </Section>
      {components.length > 0 && (
        <Section title={t.structureComponents} aside={<Chip>{components.length}</Chip>}>
          <ul className="rows">{components.slice(0, 60).map(renderNode)}</ul>
        </Section>
      )}
      {clusters.length > 0 && (
        <Section title={t.structureClusters} aside={<Chip>{clusters.length}</Chip>}>
          <p className="note">{t.clusterNote}</p>
          <ul className="rows">{clusters.slice(0, 60).map(renderNode)}</ul>
        </Section>
      )}
    </div>
  );
}
