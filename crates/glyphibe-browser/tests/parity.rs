// SPDX-License-Identifier: MPL-2.0
// Proves the platform-neutral pipeline behind the extension kernel produces the
// same structure as the native filesystem pipeline on the same sources.
use glyphibe_core::{Graph, NodeKind, Relation};
use std::collections::BTreeMap;
use std::path::PathBuf;

fn signature(graph: &Graph) -> (Vec<String>, Vec<String>) {
    let labels: Vec<String> = graph
        .nodes
        .values()
        .filter(|node| node.kind != NodeKind::Cluster)
        .map(|node| {
            let span = node
                .source
                .as_ref()
                .map(|source| format!("{}:{}-{}", source.path, source.start_line, source.end_line))
                .unwrap_or_else(|| "-".into());
            format!(
                "{:?}|{}|{}|{}",
                node.kind,
                node.label,
                node.language.as_deref().unwrap_or("-"),
                span
            )
        })
        .collect();
    let keys: BTreeMap<&str, &str> = graph
        .nodes
        .iter()
        .map(|(id, node)| {
            (
                id.as_str(),
                node.source
                    .as_ref()
                    .map(|source| source.path.as_str())
                    .unwrap_or(node.label.as_str()),
            )
        })
        .collect();
    let kinds: BTreeMap<&str, NodeKind> = graph
        .nodes
        .iter()
        .map(|(id, node)| (id.as_str(), node.kind))
        .collect();
    let mut edges: Vec<String> = graph
        .edges
        .iter()
        .filter(|edge| edge.relation != Relation::MapsTo && edge.relation != Relation::HasConcept)
        // Louvain cluster membership and numbering are not deterministic across
        // runs, so cluster membership edges are outside parity.
        .filter(|edge| {
            !(edge.relation == Relation::Contains
                && (kinds.get(edge.source.as_str()) == Some(&NodeKind::Cluster)
                    || kinds.get(edge.target.as_str()) == Some(&NodeKind::Cluster)))
        })
        .map(|edge| {
            format!(
                "{:?}->{:?}|{:?}|{:?}",
                keys.get(edge.source.as_str()).copied().unwrap_or("-"),
                keys.get(edge.target.as_str()).copied().unwrap_or("-"),
                edge.relation,
                edge.evidence.kind
            )
        })
        .collect();
    edges.sort();
    let mut labels = labels;
    labels.sort();
    (labels, edges)
}

#[test]
fn browser_pipeline_matches_native_analysis() {
    let fixture = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/python");
    let mut names: Vec<String> = std::fs::read_dir(&fixture)
        .expect("fixtures")
        .filter_map(|entry| {
            entry
                .ok()
                .map(|entry| entry.file_name().to_string_lossy().into_owned())
        })
        .filter(|name| name.ends_with(".py"))
        .collect();
    names.sort();
    let files: Vec<glyphibe_parser::SourceFile> = names
        .iter()
        .map(|name| glyphibe_parser::SourceFile {
            path: name.clone(),
            source: std::fs::read_to_string(fixture.join(name)).expect("source"),
            crate_root: None,
        })
        .collect();

    let options = glyphibe_parser::AnalyzeOptions::default();
    let mut portable =
        glyphibe_parser::analyze_sources("fixtures", "unversioned", &files, &options)
            .expect("portable analysis");
    glyphibe_analysis::enrich(&mut portable, 1.0);
    glyphibe_explain::map_explanations(&mut portable);
    portable.validate().expect("valid graph");

    let mut native = glyphibe_parser::analyze(
        &fixture,
        &glyphibe_parser::AnalyzeOptions {
            cache: None,
            ..Default::default()
        },
    )
    .expect("native analysis");
    glyphibe_analysis::enrich(&mut native, 1.0);
    glyphibe_explain::map_explanations(&mut native);
    native.validate().expect("valid graph");

    let (portable_nodes, portable_edges) = signature(&portable);
    let (native_nodes, native_edges) = signature(&native);
    assert_eq!(portable_nodes, native_nodes, "node signatures differ");
    assert_eq!(portable_edges, native_edges, "edge signatures differ");
}
