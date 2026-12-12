// SPDX-License-Identifier: MPL-2.0
import { useEffect, useRef, useState } from "react";
import { messages, type Language } from "../shared/i18n";
import Graph from "graphology";
import Sigma from "sigma";
import type { GraphSummary, Projection, ProjectionResult } from "../shared/graph";
import { project } from "../shared/graph";
import { graphLabel } from "./reader";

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
  language: Language;
  height?: number;
}

export function GraphView({ summary, focusId, mode, onSelect, language, height = 260 }: GraphViewProps) {
  const container = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const projection = useRef<ProjectionResult | null>(null);

  useEffect(() => {
    if (!container.current) return;
    const projected = project(summary, focusId, mode);
    projection.current = projected;
    const graph = new Graph({ multi: true });
    const labelColor = getComputedStyle(container.current).color;
    for (const node of projected.nodes) {
      const label = graphLabel(summary.nodes[node.id], language);
      graph.addNode(node.id, {
        x: node.x,
        y: node.y,
        // Long paths should not force the entire graph into a few pixels.
        label: label.length > 18 ? Array.from(label).slice(0, 17).join("") + "…" : label,
        labelSize: 12,
        labelColor,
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
    let renderer: Sigma;
    try {
      renderer = new Sigma(graph, container.current, {
        settings: {
          itemSizesReference: "screen",
          autoRescaleContent: "nodes",
          stagePadding: 22,
          renderLabels: true,
          labelRenderedSizeThreshold: 5,
          labelDensity: 0.35,
          allowInvalidContainer: true,
        },
      });
      setFailed(false);
    } catch {
      setFailed(true);
      return;
    }
    renderer.on("clickNode", ({ node }) => onSelect(node));
    void renderer.getCamera().reset({ duration: 250 });
    return () => renderer.kill();
  }, [summary, focusId, mode, onSelect, language]);

  return (
    <>
      {failed && <p role="alert" className="warning">{messages[language].unavailable}</p>}
      <div className="graph-view" ref={container} style={{ height: failed ? 0 : height }} role="img"
        aria-label={messages[language].graph} />
    </>
  );
}
