// SPDX-License-Identifier: MPL-2.0
import { useEffect, useRef, useState } from "react";
import type { KernelClient } from "./kernel-client";
import type { GraphNode, GraphSummary } from "../shared/graph";
import type { Language } from "../shared/i18n";
import { graphLabel, readableError } from "./reader";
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
  kernel: KernelClient;
  onSelect: (id: string, node: GraphNode) => void;
}

const objectKinds = new Set(["class", "function", "block", "statement", "expression"]);

export function StructureView({ summary, currentPath, language, results, searching, query, onQuery, onSelect, kernel }: StructureViewProps) {
  const t = messages[language];
  const [page, setPage] = useState<{ items: GraphNode[]; nextCursor: string | null } | null>(null);
  const [error, setError] = useState("");
  const [loadingPage, setLoadingPage] = useState(false);
  const pageSequence = useRef(0);
  useEffect(() => {
    setPage(null); setError(""); setLoadingPage(false);
    return () => { pageSequence.current++; };
  }, [summary]);
  const loadPage = async (cursor: string | null = null) => {
    const sequence = ++pageSequence.current;
    setLoadingPage(true);
    try {
      const result = await kernel.call<{ items: GraphNode[]; nextCursor: string | null }>("graph/nodes_page", { cursor, limit: 80, maxBytes: 262144 });
      if (sequence !== pageSequence.current) return;
      setPage(result);
      setError("");
    } catch (err) { if (sequence === pageSequence.current) setError(err instanceof Error ? err.message : t.networkError); }
    finally { if (sequence === pageSequence.current) setLoadingPage(false); }
  };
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
      <button type="button" className="row-button" onClick={() => onSelect(node.id, node)}>
        <span className={`node-kind kind-${node.kind}`}>{kindLabel(node.kind, language)}</span>
        <span className="row-label">{graphLabel(node, language)}</span>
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
      {(summary.coverage?.totalNodes ?? 0) > nodes.length && <Section title={t.allObjects}>
        {page && <ul className="rows">{page.items.map(renderNode)}</ul>}
        {(!page || page.nextCursor) && <button type="button" className="ghost" disabled={loadingPage}
          onClick={() => void loadPage(page?.nextCursor ?? null)}>{t.nextPage}</button>}
        {error && <p className="note">{readableError(error, language)}</p>}
      </Section>}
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
