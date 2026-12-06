// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from "vitest";
import type { GraphSummary } from "../src/shared/graph";
import { indexGraph, nodeAt, project } from "../src/shared/graph";

const span = (path: string, start: number, end: number) => ({
  path,
  start_line: start,
  start_column: 1,
  end_line: end,
  end_column: 1,
  start_byte: 0,
  end_byte: 0,
});

const evidence = (kind: "observed" | "inferred" = "observed") => ({
  kind,
  method: "fixture",
  sources: [],
  note: "",
});

function summary(): GraphSummary {
  const node = (id: string, label: string, kind: GraphSummary["nodes"][string]["kind"], path: string, start: number, end: number) => ({
    id,
    label,
    kind,
    level: 5,
    plane: "architecture" as const,
    repository: "fixture",
    revision: "unversioned",
    language: "python",
    source: span(path, start, end),
    summary: "",
    evidence: evidence(),
    fingerprint: id,
    tags: [],
    knowledge: [],
    change: "unchanged" as const,
  });
  return {
    schema_version: 1,
    repository: "fixture",
    revision: "unversioned",
    nodes: {
      file: node("file", "main.py", "file", "main.py", 1, 10),
      calculate: node("calculate", "calculate", "function", "main.py", 3, 6),
      helpers: node("helpers", "helpers.py", "file", "helpers.py", 1, 4),
    },
    edges: [
      { id: "e1", source: "file", target: "calculate", relation: "contains", stale: false, evidence: evidence() },
      { id: "e2", source: "calculate", target: "helpers", relation: "calls", stale: false, evidence: evidence() },
    ],
    diagnostics: [],
    stats: {},
  };
}

describe("graph helpers", () => {
  it("indexes edges by direction and skips stale edges", () => {
    const graph = indexGraph(summary());
    expect(graph.outgoing.get("calculate")).toHaveLength(1);
    expect(graph.incoming.get("helpers")).toHaveLength(1);
    graph.summary.edges.push({ id: "e3", source: "file", target: "helpers", relation: "imports", stale: true, evidence: evidence() });
    const stale = indexGraph(graph.summary);
    expect(stale.outgoing.get("file")?.map((edge) => edge.id)).toEqual(["e1"]);
  });

  it("resolves the deepest node covering a line range", () => {
    const graph = indexGraph(summary());
    expect(nodeAt(graph, "main.py", 4, 4)?.id).toBe("calculate");
    expect(nodeAt(graph, "main.py", 8, 8)?.id).toBe("file");
    expect(nodeAt(graph, "other.py", 4, 4)).toBeNull();
  });

  it("projects a deterministic focused neighborhood", () => {
    const graph = summary();
    const first = project(graph, "calculate", "frontier");
    const second = project(graph, "calculate", "frontier");
    expect(first).toEqual(second);
    expect(first.nodes.map((node) => node.id).sort()).toEqual(["calculate", "file", "helpers"]);
    expect(first.edges).toHaveLength(2);
    const dense = project(graph, "calculate", "frontier", 2);
    expect(dense.nodes).toHaveLength(2);
    expect(dense.omitted).toBeGreaterThan(0);
  });

  it("limits cluster projection to structural nodes", () => {
    const result = project(summary(), null, "cluster");
    expect(result.nodes.every((node) => node.kind === "file" || node.kind === "function")).toBe(true);
  });
});
