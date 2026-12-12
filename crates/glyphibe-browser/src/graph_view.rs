// SPDX-License-Identifier: MPL-2.0
//! Bounded projections over one immutable graph generation.
use crate::{arg_str, arg_usize, node_ref};
use anyhow::{Context, Result, bail};
use glyphibe_core::{ChangeStatus, Edge, EvidenceKind, Graph, Node, NodeKind};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    cell::Cell,
    collections::{BTreeMap, BTreeSet},
    io,
};

const DEFAULT_BYTES: usize = 1024 * 1024;
const HARD_BYTES: usize = 4 * DEFAULT_BYTES;
const COVERAGE: &str =
    "Bounded graph view. Further nodes, edges or diagnostics are available in the index.";
thread_local! { static GENERATION: Cell<u64> = const { Cell::new(0) }; }

#[derive(Default)]
pub(super) struct Views {
    generation: u64,
    checkpoint: bool,
    incomplete: bool,
    reasons: BTreeMap<String, usize>,
    nodes: Vec<String>,
    by_file: BTreeMap<String, Vec<usize>>,
    adjacency: BTreeMap<String, Vec<usize>>,
}

impl Views {
    pub fn build(graph: &Graph, checkpoint: bool) -> Self {
        let generation = GENERATION.with(|cell| {
            let next = cell.get() + 1;
            cell.set(next);
            next
        });
        let mut reasons = BTreeMap::new();
        for diagnostic in &graph.diagnostics {
            let reason = match diagnostic.code.as_str() {
                // Coverage messages are fixed by the kernel. File-specific text
                // stays in the original diagnostic records.
                "coverage_limit" => diagnostic.message.as_str(),
                "ast_limit"
                | "ast_depth"
                | "syntax_error"
                | "parse_failed"
                | "unsafe_path"
                | "file_skipped"
                | "unsupported_language" => diagnostic.code.as_str(),
                _ => continue,
            };
            *reasons.entry(reason.to_owned()).or_insert(0) += 1;
        }
        let missing = graph
            .stats
            .discovered_files
            .saturating_sub(graph.stats.parsed_files);
        if missing > 0 {
            reasons.insert("files_without_indexed_facts".into(), missing);
        }
        let mut view = Self {
            generation,
            checkpoint,
            incomplete: checkpoint || !reasons.is_empty(),
            reasons,
            ..Self::default()
        };
        // Stable ordering puts the navigable repository files before syntax leaves.
        let mut ordered: Vec<_> = graph.nodes.values().collect();
        ordered.sort_by_key(|n| (n.kind != NodeKind::File, n.kind));
        for node in ordered {
            if let Some(span) = &node.source {
                view.by_file
                    .entry(span.path.clone())
                    .or_default()
                    .push(view.nodes.len());
            }
            view.nodes.push(node.id.clone());
        }
        for (i, edge) in graph.edges.iter().enumerate() {
            view.adjacency
                .entry(edge.source.clone())
                .or_default()
                .push(i);
            if edge.source != edge.target {
                view.adjacency
                    .entry(edge.target.clone())
                    .or_default()
                    .push(i);
            }
        }
        view
    }

    pub fn is_incomplete(&self) -> bool {
        self.incomplete
    }

    pub fn query(&self, method: &str, graph: &Graph, args: &Value) -> Result<Value> {
        match method {
            "graph/summary" => Ok(json!({
                "repository": graph.repository, "revision": graph.revision,
                "generation": self.generation, "nodes": self.nodes.len(),
                "edges": graph.edges.len(), "diagnostics": graph.diagnostics.len(),
                "stats": graph.stats, "checkpoint": self.checkpoint, "complete": !self.incomplete, "indexLimitReasons": self.reasons,
            })),
            "graph/nodes_page" | "graph/edges_page" => self.page(graph, method, args),
            "neighbors" | "graph/related_symbols" => {
                self.neighbors(graph, args, method == "graph/related_symbols")
            }
            _ => self.projection(graph, args, method == "graph/file_graph"),
        }
    }

    fn page(&self, graph: &Graph, method: &str, args: &Value) -> Result<Value> {
        let nodes = method == "graph/nodes_page";
        let prefix = format!("{}-{}-", self.generation, if nodes { "n" } else { "e" });
        let total = if nodes {
            self.nodes.len()
        } else {
            graph.edges.len()
        };
        let start = match args.get("cursor").filter(|v| !v.is_null()) {
            Some(v) => v
                .as_str()
                .and_then(|s| s.strip_prefix(&prefix))
                .and_then(|s| s.parse::<usize>().ok())
                .filter(|&v| v < total)
                .context("stale or invalid graph page cursor")?,
            None => 0,
        };
        let limit = arg_usize(args, "limit", 100)?.clamp(1, 512);
        let evidence = args
            .get("includeEvidence")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let mut budget = Budget::new(args)?;
        // Reserve space for the outer ABI envelope, metadata and the largest next cursor.
        budget.spend(192 + prefix.len())?;
        let mut items = Vec::new();
        for i in start..total.min(start.saturating_add(limit)) {
            let value = if nodes {
                node_value(&graph.nodes[&self.nodes[i]], evidence, budget.left)
            } else {
                edge_value(&graph.edges[i], evidence, budget.left)
            };
            let Some((row, len)) = value.filter(|(_, n)| *n < budget.left) else {
                if items.is_empty() {
                    bail!("graph page byte budget cannot fit the next item");
                }
                break;
            };
            budget.spend(len + 1)?;
            items.push(row);
        }
        let end = start + items.len();
        Ok(json!({
            "generation": self.generation, "items": items, "total": total,
            "nextCursor": (end < total).then(|| format!("{prefix}{end}")),
            "indexComplete": !self.incomplete,
        }))
    }

    fn projection(&self, graph: &Graph, args: &Value, file_only: bool) -> Result<Value> {
        let path = if file_only {
            Some(arg_str(args, "path")?)
        } else {
            args.get("path").and_then(Value::as_str)
        };
        let preferred = path
            .and_then(|p| self.by_file.get(p))
            .map_or(&[][..], Vec::as_slice);
        let max_nodes = arg_usize(args, "maxNodes", 512)?.min(2048);
        let max_edges = arg_usize(args, "maxEdges", 1024)?.min(4096);
        let evidence = args
            .get("includeEvidence")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let mut result = json!({
            "schema_version": graph.schema_version, "repository": graph.repository, "revision": graph.revision,
            "nodes": {}, "edges": [], "diagnostics": [], "stats": graph.stats,
            "coverage": {"generation": self.generation, "totalNodes": self.nodes.len(), "totalEdges": graph.edges.len(),
                "totalDiagnostics": graph.diagnostics.len(), "indexComplete": !self.incomplete, "checkpoint": self.checkpoint, "indexLimitReasons": self.reasons},
        });
        let mut budget = Budget::new(args)?;
        let limited = json!({"code":"coverage_limit","message":COVERAGE,"path": null});
        // Charge compact punctuation and reserve the possible coverage notice.
        budget.spend(
            encoded_len(&result, budget.left).context("graph metadata exceeds byte budget")?
                + encoded_len(&limited, 512).unwrap_or(512)
                + 32,
        )?;
        let all_count = if file_only { 0 } else { self.nodes.len() };
        let mut kept = BTreeSet::new();
        let mut node_values = serde_json::Map::new();
        // Share room between the focus file and other files even when the focus file is large.
        let focus_limit = if file_only {
            max_nodes
        } else {
            max_nodes.div_ceil(2)
        };
        let order = preferred
            .iter()
            .copied()
            .take(focus_limit)
            .chain(0..all_count);
        for i in order {
            if kept.len() == max_nodes {
                break;
            }
            let id = &self.nodes[i];
            if kept.contains(id.as_str()) {
                continue;
            }
            let Some((row, len)) = node_value(&graph.nodes[id], evidence, budget.left) else {
                break;
            };
            if !budget.take(len + id.len() + 4) {
                break;
            }
            kept.insert(id.as_str());
            node_values.insert(id.clone(), row);
        }
        let mut edge_values = Vec::new();
        let mut seen = BTreeSet::new();
        // Large star vertices have many edges outside this projection. Bound
        // their inspection as well as retained edges and serialized bytes.
        let scan_limit = max_edges.saturating_mul(12) + max_nodes + 512;
        let mut scans = 0;
        'edges: for id in &kept {
            for &i in self.adjacency.get(*id).into_iter().flatten() {
                if scans >= scan_limit || edge_values.len() >= max_edges {
                    break 'edges;
                }
                scans += 1;
                let edge = &graph.edges[i];
                if !kept.contains(edge.source.as_str())
                    || !kept.contains(edge.target.as_str())
                    || !seen.insert(i)
                {
                    continue;
                }
                let Some((row, len)) = edge_value(edge, evidence, budget.left) else {
                    break 'edges;
                };
                if !budget.take(len + 1) {
                    break 'edges;
                }
                edge_values.push((i, row));
            }
        }
        edge_values.sort_by_key(|(i, _)| *i);
        let mut diagnostics = Vec::new();
        for diagnostic in graph.diagnostics.iter().take(48) {
            let Some((row, len)) = value_within(diagnostic, budget.left) else {
                break;
            };
            if !budget.take(len + 1) {
                break;
            }
            diagnostics.push(row);
        }
        if kept.len() < self.nodes.len()
            || edge_values.len() < graph.edges.len()
            || diagnostics.len() < graph.diagnostics.len()
        {
            diagnostics.insert(0, limited);
        }
        result["nodes"] = Value::Object(node_values);
        result["edges"] = Value::Array(edge_values.into_iter().map(|(_, row)| row).collect());
        result["diagnostics"] = Value::Array(diagnostics);
        Ok(result)
    }

    fn neighbors(&self, graph: &Graph, args: &Value, dependencies_only: bool) -> Result<Value> {
        let id = arg_str(args, "nodeId")?;
        let node = graph.nodes.get(id).context("unknown node")?;
        let limit = arg_usize(args, "limit", 400)?.clamp(1, 2000);
        let mut budget = Budget::new(args)?;
        let head = node_ref(node);
        budget.spend(
            160 + id.len() + encoded_len(&head, budget.left).context("node exceeds byte budget")?,
        )?;
        let mut nodes = vec![head];
        let mut edges = Vec::new();
        let mut kept = BTreeSet::from([id]);
        let mut truncated = false;
        for (checked, &i) in self.adjacency.get(id).into_iter().flatten().enumerate() {
            if checked >= limit * 16 + 512 {
                truncated = true;
                break;
            }
            let edge = &graph.edges[i];
            let other = if edge.source == id {
                &edge.target
            } else {
                &edge.source
            };
            let other_node = &graph.nodes[other];
            if edge.stale
                || edge.evidence.kind == EvidenceKind::Proposed
                || node.change == ChangeStatus::Removed
                || other_node.change == ChangeStatus::Removed
                || (dependencies_only && !edge.relation.is_dependency())
            {
                continue;
            }
            if edges.len() == limit {
                truncated = true;
                break;
            }
            let Some((row, len)) = edge_value(edge, true, budget.left) else {
                truncated = true;
                break;
            };
            if !budget.take(len + 1) {
                truncated = true;
                break;
            }
            if kept.insert(other) {
                let value = node_ref(other_node);
                let Some(len) = encoded_len(&value, budget.left) else {
                    truncated = true;
                    break;
                };
                if !budget.take(len + 1) {
                    truncated = true;
                    break;
                }
                nodes.push(value);
            }
            edges.push(row);
        }
        Ok(
            json!({"nodeId":id,"nodes":nodes,"edges":edges,"truncated":truncated,"indexComplete":!self.incomplete}),
        )
    }
}

struct Budget {
    left: usize,
}

impl Budget {
    fn new(args: &Value) -> Result<Self> {
        Ok(Self {
            left: arg_usize(args, "maxBytes", DEFAULT_BYTES)?.min(HARD_BYTES),
        })
    }
    fn take(&mut self, n: usize) -> bool {
        if n > self.left {
            return false;
        }
        self.left -= n;
        true
    }
    fn spend(&mut self, n: usize) -> Result<()> {
        if !self.take(n) {
            bail!("graph byte budget too small");
        }
        Ok(())
    }
}

// Size-check borrowed evidence before allocating JSON arrays of source spans.
fn encoded_len(value: &impl Serialize, maximum: usize) -> Option<usize> {
    struct Counter(usize);
    impl io::Write for Counter {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            self.0 = self
                .0
                .checked_sub(bytes.len())
                .ok_or(io::ErrorKind::WriteZero)?;
            Ok(bytes.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }
    let mut writer = Counter(maximum);
    serde_json::to_writer(&mut writer, value).ok()?;
    Some(maximum - writer.0)
}

fn value_within(row: &impl Serialize, maximum: usize) -> Option<(Value, usize)> {
    let len = encoded_len(row, maximum)?;
    Some((serde_json::to_value(row).ok()?, len))
}

fn node_value(n: &Node, evidence: bool, max: usize) -> Option<(Value, usize)> {
    if evidence {
        return value_within(n, max);
    }
    let row = json!({
        "id":n.id, "label":n.label, "kind":n.kind, "level":n.level, "plane":n.plane,
        "repository":n.repository, "revision":n.revision, "language":n.language, "source":n.source,
        "summary":n.summary, "evidence":{"kind":n.evidence.kind,"method":n.evidence.method,"sources":[],"note":""},
        "fingerprint":n.fingerprint,"tags":n.tags,"knowledge":n.knowledge,"change":n.change
    });
    let len = encoded_len(&row, max)?;
    Some((row, len))
}

fn edge_value(e: &Edge, evidence: bool, max: usize) -> Option<(Value, usize)> {
    if evidence {
        return value_within(e, max);
    }
    let row = json!({"id":e.id,"source":e.source,"target":e.target,"relation":e.relation,"stale":e.stale,
        "evidence":{"kind":e.evidence.kind,"method":e.evidence.method,"sources":[],"note":""}});
    let len = encoded_len(&row, max)?;
    Some((row, len))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dispatch;

    fn call(method: &str, value: Value) -> Result<Value> {
        dispatch(method, &serde_json::to_vec(&value)?)
    }

    #[test]
    fn checkpoints_bind_pages_and_resolve_cross_file_calls() -> Result<()> {
        let main = include_str!("../../../tests/fixtures/python/main.py");
        let helpers = include_str!("../../../tests/fixtures/python/helpers.py");
        call(
            "session/new",
            json!({"repository":"glyphibe","revision":"fixture"}),
        )?;
        call(
            "session/add",
            json!({"files":[{"path":"main.py","source":main}]}),
        )?;
        call("session/checkpoint", json!({}))?;
        let partial = call("graph/summary", json!({}))?;
        assert_eq!(partial["complete"], false);
        let first = call("graph/nodes_page", json!({"limit":1}))?;
        let old = first["nextCursor"].as_str().unwrap();
        assert!(call("graph/edges_page", json!({"cursor":old})).is_err());
        assert!(call("graph/nodes_page", json!({"cursor":old})).is_ok());
        call(
            "session/add",
            json!({"files":[{"path":"helpers.py","source":helpers}]}),
        )?;
        call("session/finish", json!({"learning":false}))?;
        assert!(call("graph/nodes_page", json!({"cursor":old})).is_err());
        let summary = call("graph/summary", json!({}))?;
        assert_eq!(summary["complete"], true);
        let full = call("graph", json!({"includeEvidence":true}))?;
        let calculate = full["nodes"]
            .as_object()
            .unwrap()
            .values()
            .find(|v| v["label"] == "calculate")
            .unwrap();
        let twice = full["nodes"]
            .as_object()
            .unwrap()
            .values()
            .find(|v| v["label"] == "twice")
            .unwrap();
        let local = call("graph/related_symbols", json!({"nodeId":calculate["id"]}))?;
        assert!(
            local["edges"]
                .as_array()
                .unwrap()
                .iter()
                .any(|e| e["relation"] == "calls" && e["target"] == twice["id"])
        );
        assert!(
            !local["edges"]
                .as_array()
                .unwrap()
                .iter()
                .any(|e| e["relation"] == "maps_to")
        );
        for (method, total) in [("graph/nodes_page", "nodes"), ("graph/edges_page", "edges")] {
            let mut cursor = Value::Null;
            let mut seen = BTreeSet::new();
            loop {
                let page = call(method, json!({"cursor":cursor,"limit":4,"maxBytes":5000}))?;
                assert!(serde_json::to_vec(&page)?.len() + 20 <= 5000);
                for item in page["items"].as_array().unwrap() {
                    assert!(seen.insert(item["id"].as_str().unwrap().to_owned()));
                }
                cursor = page["nextCursor"].clone();
                if cursor.is_null() {
                    break;
                }
            }
            assert_eq!(Some(seen.len() as u64), summary[total].as_u64());
        }
        let small = call(
            "graph/file_graph",
            json!({"path":"main.py","maxNodes":3,"maxEdges":2,"maxBytes":4000}),
        )?;
        let nodes = small["nodes"].as_object().unwrap();
        assert!(!nodes.is_empty() && nodes.len() <= 3);
        assert!(nodes.values().all(|n| n["source"]["path"] == "main.py"));
        for e in small["edges"].as_array().unwrap() {
            assert!(
                nodes.contains_key(e["source"].as_str().unwrap())
                    && nodes.contains_key(e["target"].as_str().unwrap())
            );
        }
        assert!(serde_json::to_vec(&small)?.len() + 20 <= 4000);
        assert!(
            small["diagnostics"]
                .as_array()
                .unwrap()
                .iter()
                .any(|d| d["code"] == "coverage_limit")
        );
        Ok(())
    }

    #[test]
    fn budgets_and_cancellation_preserve_partial_coverage() -> Result<()> {
        call(
            "session/new",
            json!({"repository":"test","revision":"fixed"}),
        )?;
        call(
            "session/add",
            json!({"files":[{"path":"a.py","source":"def a(): pass"},{"path":"b.py","source":"def b(): pass"}]}),
        )?;
        call("session/checkpoint", json!({"maxFiles":1}))?;
        assert!(call("session/finish", json!({"maxFiles":2})).is_err());
        call("session/finish", json!({"maxFiles":1,"learning":false}))?;
        let summary = call("graph/summary", json!({}))?;
        assert_eq!(summary["stats"]["parsed_files"], 1);
        assert_eq!(summary["stats"]["discovered_files"], 2);
        assert_eq!(summary["complete"], false);
        assert!(call("graph", json!({"maxBytes":2})).is_err());
        call(
            "session/new",
            json!({"repository":"test","revision":"different"}),
        )?;
        call("session/cancel", json!({}))?;
        assert!(call("session/add", json!({"files":[]})).is_err());
        assert!(call("session/finish", json!({})).is_err());
        assert!(call("graph/summary", json!({})).is_err());
        Ok(())
    }
    #[test]
    fn equal_sized_graphs_invalidate_cursors_and_full_evidence_obeys_byte_caps() -> Result<()> {
        let file = json!({"path":"module.py","source":"def first(): return 1\ndef second(): return first()\n"});
        let mut previous = None;
        for rev in ["one", "two"] {
            call("session/new", json!({"repository":"repo","revision":rev}))?;
            call("session/add", json!({"files":[file]}))?;
            assert!(call("session/add", json!({"files":[file]})).is_err());
            call("session/finish", json!({"learning":false}))?;
            let page = call("graph/nodes_page", json!({"limit":1}))?;
            if let Some((total, cursor)) = previous.take() {
                assert_eq!(page["total"], total);
                assert!(call("graph/nodes_page", json!({"cursor":cursor})).is_err());
            }
            previous = Some((page["total"].clone(), page["nextCursor"].clone()));
            for cap in [600, 1500, 5000, 32768] {
                let graph = call("graph", json!({"includeEvidence":true,"maxBytes":cap}))?;
                assert!(serde_json::to_vec(&graph)?.len() + 20 <= cap);
            }
        }
        call(
            "session/new",
            json!({"repository":"repo","revision":"three"}),
        )?;
        call("session/add", json!({"files":[file]}))?;
        let stats = call("session/finish", json!({"maxNodes":3,"maxEdges":2}))?;
        assert!(stats["nodes"].as_u64().unwrap() <= 3 && stats["edges"].as_u64().unwrap() <= 2);
        assert_eq!(stats["partial"], true);
        let view = call("graph", json!({}))?;
        assert!(
            !view["coverage"]["indexLimitReasons"]
                .as_object()
                .unwrap()
                .is_empty()
        );
        assert!(
            view["diagnostics"]
                .as_array()
                .unwrap()
                .iter()
                .any(|v| v["code"] == "coverage_limit")
        );
        Ok(())
    }
}
