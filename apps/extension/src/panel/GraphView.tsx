// SPDX-License-Identifier: MPL-2.0
import { useEffect, useRef } from "react";
import Graph from "graphology";
import Sigma from "sigma";
import type { GraphSummary, Projection, ProjectionResult } from "../shared/graph";
import { project } from "../shared/graph";

const KIND_COLOURS: Record<string, string> = {
  domain: "#c7d3dd",
  cluster: "#e5bc70",
  component: "#9cb4c6",
  file: "#72b4df",
  class: "#8fd0c3",
  function: "#a8c7f0",
  block: "#b9a7d8",
  statement: "#c9c2b4",
  expression: "#b7c7a6",
  concept: "#e0a3a3",
};

export interface GraphViewProps {
  summary: GraphSummary;
  focusId: string | null;
  mode: Projection;
  onSelect: (id: string) => void;
  height?: number;
}

export function GraphView({ summary, focusId, mode, onSelect, height = 260 }: GraphViewProps) {
  const container = useRef<HTMLDivElement>(null);
  const projection = useRef<ProjectionResult | null>(null);

  useEffect(() => {
    if (!container.current) return;
    const projected = project(summary, focusId, mode);
    projection.current = projected;
    const graph = new Graph({ multi: true });
    for (const node of projected.nodes) {
      graph.addNode(node.id, {
        x: node.x,
        y: node.y,
        label: node.label,
        size: node.size,
        color: KIND_COLOURS[node.kind] ?? "#c7d3dd",
        kind: node.kind,
      });
    }
    for (const edge of projected.edges) {
      if (!graph.hasNode(edge.source) || !graph.hasNode(edge.target)) continue;
      graph.addEdge(edge.source, edge.target, {
        color: edge.evidence === "inferred" ? "#e5bc70" : edge.evidence === "observed" ? "#72b4df" : "#7d8b98",
        size: edge.relation === "calls" ? 1.4 : 0.8,
      });
    }
    const renderer = new Sigma(graph, container.current, {
      settings: {
        renderLabels: true,
        labelRenderedSizeThreshold: 6,
        labelDensity: 0.35,
        allowInvalidContainer: true,
      },
    });
    renderer.on("clickNode", ({ node }) => onSelect(node));
    void renderer.getCamera().reset({ duration: 250 });
    return () => renderer.kill();
  }, [summary, focusId, mode, onSelect]);

  return (
    <div className="graph-view" ref={container} style={{ height }} role="img" aria-label="relationship graph" />
  );
}
