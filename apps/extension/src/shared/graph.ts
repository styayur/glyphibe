// SPDX-License-Identifier: MPL-2.0
// Wire types mirroring glyphibe-core serde output. The extension renders these
// objects; it never re-derives parsing or relationship semantics in TypeScript.

export type NodeKind =
  | "domain"
  | "cluster"
  | "component"
  | "file"
  | "class"
  | "function"
  | "block"
  | "statement"
  | "expression"
  | "concept"
  | "explanation";

export type Relation =
  | "contains"
  | "calls"
  | "imports"
  | "references"
  | "depends_on"
  | "implements"
  | "maps_to"
  | "has_concept"
  | "verified_by";

export type EvidenceKind = "observed" | "inferred" | "proposed" | "verified";

export interface SourceSpan {
  path: string;
  start_line: number;
  start_column: number;
  end_line: number;
  end_column: number;
  start_byte: number;
  end_byte: number;
}

export interface Evidence {
  kind: EvidenceKind;
  method: string;
  sources: SourceSpan[];
  note: string;
}

export interface GraphNode {
  id: string;
  label: string;
  kind: NodeKind;
  level: number;
  plane: "architecture" | "explanation";
  repository: string;
  revision: string;
  language: string | null;
  source: SourceSpan | null;
  summary: string;
  evidence: Evidence;
  fingerprint: string;
  tags: string[];
  knowledge: string[];
  change: "unchanged" | "added" | "modified" | "removed" | "ambiguous";
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  relation: Relation;
  stale: boolean;
  evidence: Evidence;
}

export interface GraphSummary {
  coverage?: { generation: number; indexComplete: boolean; totalNodes: number; totalEdges: number; checkpoint: boolean; indexLimitReasons?: Record<string, number> };
  schema_version: number;
  repository: string;
  revision: string;
  nodes: Record<string, GraphNode>;
  edges: GraphEdge[];
  diagnostics: { code: string; message: string; path: string | null }[];
  stats: Record<string, number>;
}

export interface Explanation {
  node_id: string;
  title: string;
  level: number;
  depth: number;
  language: string;
  source: SourceSpan | null;
  evidence: Evidence;
  facts: string[];
  uncertainty: string[];
  concepts: string[];
  steps: { title: string; detail: string }[];
  static_bindings: {
    node_id: string;
    binding_pattern: string;
    literal_syntax: string;
    source: SourceSpan | null;
    certainty: string;
  }[];
}

export interface Reachability {
  origin: string;
  direction: "upstream" | "downstream" | "both";
  hops: number;
  nodes: string[];
  paths: Record<string, string[]>;
  truncated: boolean;
}

export interface Impact {
  reachability: Reachability;
  scope: {
    requested: string;
    architecture_origins: string[];
    dependency_seeds: string[];
    structural_nodes: string[];
    basis: {
      edge_id: string;
      source: string;
      target: string;
      relation: Relation;
      evidence: EvidenceKind;
      method: string;
      step: string;
    }[];
    truncated: boolean;
  };
  components: number;
  functions: number;
  tests: number;
  interfaces: number;
  limitation: string;
}

export interface ConceptRecord {
  id: string;
  label: { en: string; zh: string };
  description: { en: string; zh: string };
  terms: string[];
  prerequisites: string[];
}

export interface IndexedGraph {
  summary: GraphSummary;
  bySource: GraphNode[];
  outgoing: Map<string, GraphEdge[]>;
  incoming: Map<string, GraphEdge[]>;
}

export function indexGraph(summary: GraphSummary): IndexedGraph {
  const bySource = Object.values(summary.nodes)
    .filter((node) => node.source && node.kind !== "explanation")
    .sort((a, b) => (a.source!.start_line - b.source!.start_line) || (a.source!.end_line - b.source!.end_line));
  const outgoing = new Map<string, GraphEdge[]>();
  const incoming = new Map<string, GraphEdge[]>();
  for (const edge of summary.edges) {
    if (edge.stale) continue;
    (outgoing.get(edge.source) ?? outgoing.set(edge.source, []).get(edge.source)!).push(edge);
    (incoming.get(edge.target) ?? incoming.set(edge.target, []).get(edge.target)!).push(edge);
  }
  return { summary, bySource, outgoing, incoming };
}

export function nodeAt(index: IndexedGraph, path: string, startLine: number, endLine: number): GraphNode | null {
  let best: GraphNode | null = null;
  for (const node of index.bySource) {
    const source = node.source!;
    if (source.path !== path) continue;
    if (source.start_line > startLine || source.end_line < endLine) continue;
    const span = source.end_line - source.start_line;
    const bestSpan = best ? best.source!.end_line - best.source!.start_line : Number.POSITIVE_INFINITY;
    if (!best || span < bestSpan || (span === bestSpan && node.level > best.level)) best = node;
  }
  return best;
}

export type Projection = "frontier" | "dense" | "cluster";

export interface ProjectedNode {
  id: string;
  label: string;
  kind: NodeKind;
  x: number;
  y: number;
  size: number;
}

export interface ProjectedEdge {
  source: string;
  target: string;
  relation: Relation;
  evidence: EvidenceKind;
}

export interface ProjectionResult {
  nodes: ProjectedNode[];
  edges: ProjectedEdge[];
  omitted: number;
}

const priority: Record<NodeKind, number> = {
  domain: 0,
  cluster: 1,
  component: 2,
  file: 3,
  class: 4,
  function: 5,
  block: 6,
  statement: 7,
  expression: 8,
  concept: 9,
  explanation: 10,
};

/** Focused neighborhood around one node; deterministic radial layout. */
export function project(
  summary: GraphSummary,
  focusId: string | null,
  mode: Projection,
  limit = 160,
): ProjectionResult {
  const candidates = Object.values(summary.nodes).filter((node) => node.kind !== "explanation");
  let chosen: GraphNode[];
  if (focusId) {
    const ring = new Set<string>([focusId]);
    for (const edge of summary.edges) {
      if (edge.stale) continue;
      if (edge.source === focusId) ring.add(edge.target);
      if (edge.target === focusId) ring.add(edge.source);
    }
    chosen = candidates.filter((node) => ring.has(node.id));
    if (mode === "dense") {
      for (const node of candidates) {
        if (ring.has(node.id)) continue;
        if (summary.edges.some((e) => !e.stale && (e.source === node.id || e.target === node.id) && ring.has(e.source === node.id ? e.target : e.source))) {
          ring.add(node.id);
          chosen.push(node);
        }
        if (chosen.length >= limit) break;
      }
    }
  } else if (mode === "cluster") {
    chosen = candidates.filter((node) => node.level <= 3);
    if (!chosen.length) chosen = candidates;
  } else {
    chosen = candidates.filter((node) => node.level <= 5);
    if (!chosen.length) chosen = candidates;
  }
  chosen = chosen
    .sort((a, b) => priority[a.kind] - priority[b.kind] || a.label.localeCompare(b.label))
    .slice(0, limit);
  const kept = new Set(chosen.map((node) => node.id));
  const edges: ProjectedEdge[] = [];
  for (const edge of summary.edges) {
    if (edge.stale || edge.evidence.kind === "proposed") continue;
    if (!kept.has(edge.source) || !kept.has(edge.target)) continue;
    if (edge.source === edge.target) continue;
    edges.push({ source: edge.source, target: edge.target, relation: edge.relation, evidence: edge.evidence.kind });
  }
  const neighbours = new Map<string, string[]>();
  for (const edge of edges) {
    (neighbours.get(edge.source) ?? neighbours.set(edge.source, []).get(edge.source)!).push(edge.target);
    (neighbours.get(edge.target) ?? neighbours.set(edge.target, []).get(edge.target)!).push(edge.source);
  }
  const positions = new Map<string, { x: number; y: number }>();
  const ordered = [...chosen].sort((a, b) => {
    if (a.id === focusId) return -1;
    if (b.id === focusId) return 1;
    return (neighbours.get(b.id)?.length ?? 0) - (neighbours.get(a.id)?.length ?? 0);
  });
  ordered.forEach((node, order) => {
    if (node.id === focusId) {
      positions.set(node.id, { x: 0, y: 0 });
      return;
    }
    const angle = order * 2.399963229728653;
    const radius = 18 + 26 * Math.sqrt(order);
    positions.set(node.id, { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
  });
  const nodes = chosen.map((node) => ({
    id: node.id,
    label: node.label,
    kind: node.kind,
    x: positions.get(node.id)!.x,
    y: positions.get(node.id)!.y,
    size: node.id === focusId ? 10 : node.kind === "file" ? 6 : 4,
  }));
  return { nodes, edges, omitted: candidates.length - chosen.length };
}
