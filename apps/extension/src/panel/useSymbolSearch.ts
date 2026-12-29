// SPDX-License-Identifier: MPL-2.0
import { useEffect, useState } from "react";
import type { GraphNode, IndexedGraph } from "../shared/graph";
import type { KernelClient } from "./kernel-client";

export function useSymbolSearch(kernel: KernelClient, graph: IndexedGraph | null, query: string) {
  const [searchResults, results] = useState<GraphNode[]>([]);
  const [searching, pending] = useState(false);
  const [failure, fail] = useState<string | null>(null);
  const term = query.trim();
  useEffect(() => {
    let current = true;
    results([]);
    fail(null);
    pending(!!term && !!graph);
    if (!term || !graph) return;
    const timer = setTimeout(() => {
      void kernel.call<{ nodes: GraphNode[] }>("search", { query: term, limit: 60 })
        .then(({ nodes }) => { if (current) results(nodes); })
        .catch(() => { if (current) fail("search"); })
        .finally(() => { if (current) pending(false); });
    }, 160);
    return () => { current = false; clearTimeout(timer); };
  }, [term, graph, kernel]);
  return { searchResults, searching, searchFailed: !!failure };
}
