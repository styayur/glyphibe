// SPDX-License-Identifier: MPL-2.0
//! Replay source-owned relation changes outside the production SQLite database.
//! cargo run -p glyphibe-core --example relation_delta -- before.json after.json
use anyhow::{Context, Result, ensure};
use glyphibe_core::{Edge, Graph};
use std::collections::{BTreeMap, BTreeSet};
use std::time::Instant;

type Adjacency = BTreeMap<String, BTreeSet<String>>;

#[derive(Default, PartialEq, Eq, Debug)]
struct Relations {
    edges: BTreeMap<String, Edge>,
    outgoing: Adjacency,
    incoming: Adjacency,
}

impl Relations {
    fn insert(&mut self, edge: Edge) {
        self.outgoing
            .entry(edge.source.clone())
            .or_default()
            .insert(edge.id.clone());
        self.incoming
            .entry(edge.target.clone())
            .or_default()
            .insert(edge.id.clone());
        self.edges.insert(edge.id.clone(), edge);
    }

    fn build(edges: &[Edge]) -> Self {
        let mut index = Self::default();
        for edge in edges {
            index.insert(edge.clone());
        }
        index
    }

    // Validate the entire change set before touching either direction. A producer
    // must include both the old and new owner when ownership moves.
    fn replace(&mut self, owners: &BTreeSet<String>, next: Vec<Edge>) -> Result<usize> {
        let mut seen = BTreeSet::new();
        for edge in &next {
            ensure!(owners.contains(&edge.source), "unscoped replacement");
            ensure!(seen.insert(&edge.id), "duplicate replacement");
            if let Some(old) = self.edges.get(&edge.id) {
                ensure!(owners.contains(&old.source), "edge outside update");
            }
        }
        let mut removed = 0;
        for source in owners {
            for id in self.outgoing.remove(source).unwrap_or_default() {
                let edge = self.edges.remove(&id).expect("outgoing edge");
                let incoming = self.incoming.get_mut(&edge.target).expect("incoming edge");
                incoming.remove(&id);
                if incoming.is_empty() {
                    self.incoming.remove(&edge.target);
                }
                removed += 1;
            }
        }
        for edge in next {
            self.insert(edge);
        }
        Ok(removed)
    }
}

fn load(name: &str) -> Result<Graph> {
    let graph: Graph = serde_json::from_slice(&std::fs::read(name)?)?;
    graph.validate()?;
    Ok(graph)
}

fn main() -> Result<()> {
    let mut args = std::env::args().skip(1);
    let before = load(&args.next().context("expected old export")?)?;
    let after = load(&args.next().context("expected new export")?)?;
    ensure!(
        before.repository == after.repository,
        "different repositories"
    );
    let mut index = Relations::build(&before.edges);
    let start = Instant::now();
    let reference = Relations::build(&after.edges);
    let rebuild = start.elapsed();
    // A full diff is the oracle for now. Measure it separately from delta application.
    let start = Instant::now();
    let mut owners = BTreeSet::new();
    for (left, right) in [(&index, &reference), (&reference, &index)] {
        for (id, edge) in &left.edges {
            if right.edges.get(id) != Some(edge) {
                owners.insert(edge.source.clone());
            }
        }
    }
    let next: Vec<_> = after
        .edges
        .iter()
        .filter(|e| owners.contains(&e.source))
        .cloned()
        .collect();
    let added = next.len();
    let diff = start.elapsed();
    let start = Instant::now();
    let removed = index.replace(&owners, next)?;
    let apply = start.elapsed();
    ensure!(
        index == reference,
        "incremental relations differ from the full snapshot"
    );
    println!(
        "{}",
        serde_json::json!({"sources":owners.len(),"removed":removed,"added":added,
        "total":after.edges.len(),"full_diff_us":diff.as_micros(),"apply_us":apply.as_micros(),
        "rebuild_us":rebuild.as_micros(),"equal":true})
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use glyphibe_core::{Evidence, Relation};

    fn edge(id: &str, source: &str, target: &str) -> Edge {
        Edge {
            id: id.into(),
            source: source.into(),
            target: target.into(),
            relation: Relation::Calls,
            evidence: Evidence::observed("fixture", vec![]),
            stale: false,
        }
    }

    #[test]
    fn update_handles_cycles_stale_evidence_deletion_and_conflicts() {
        let before = [
            edge("1", "a", "b"),
            edge("2", "b", "a"),
            edge("3", "a", "a"),
        ];
        let mut index = Relations::build(&before);
        let owners = BTreeSet::from(["a".to_owned()]);
        assert!(index.replace(&owners, vec![edge("2", "a", "c")]).is_err());
        assert!(
            index
                .replace(&owners, vec![before[0].clone(), before[0].clone()])
                .is_err()
        );
        assert_eq!(index, Relations::build(&before));
        let mut updated = edge("1", "a", "c");
        updated.stale = true;
        updated.evidence.note = "old reference".into();
        assert_eq!(index.replace(&owners, vec![updated.clone()]).unwrap(), 2);
        assert_eq!(index, Relations::build(&[updated, before[1].clone()]));
        index.replace(&owners, vec![]).unwrap();
        assert_eq!(index, Relations::build(&[before[1].clone()]));
    }

    #[test]
    fn moves_need_both_owners_and_preserve_unrelated_incoming_edges() {
        let old = edge("stable", "a", "b");
        let other = edge("other", "c", "b");
        let mut actual = Relations::build(&[old.clone(), other.clone()]);
        let moved = edge("stable", "b", "b");
        assert!(
            actual
                .replace(&BTreeSet::from(["b".into()]), vec![moved.clone()])
                .is_err()
        );
        assert_eq!(actual, Relations::build(&[old, other.clone()]));
        let owners = BTreeSet::from(["a".into(), "b".into()]);
        actual.replace(&owners, vec![moved.clone()]).unwrap();
        assert_eq!(actual, Relations::build(&[other.clone(), moved]));
        assert_eq!(actual.replace(&owners, vec![]).unwrap(), 1);
        assert_eq!(actual, Relations::build(&[other]));
        assert_eq!(actual.replace(&owners, vec![]).unwrap(), 0);
    }

    #[test]
    fn repeated_sharded_replacement_matches_rebuild() {
        let mut actual = Relations::default();
        let mut expected: Vec<Edge> = Vec::new();
        for round in 0..80 {
            let owner = format!("node-{}", round % 9);
            let next: Vec<_> = (0..round % 7)
                .map(|i| {
                    let mut e = edge(
                        &format!("{owner}-{i}"),
                        &owner,
                        &format!("node-{}", (round + i) % 9),
                    );
                    e.stale = round % 4 == 0;
                    e.evidence.note = format!("round {round}");
                    e
                })
                .collect();
            expected.retain(|e| e.source != owner);
            expected.extend(next.clone());
            actual.replace(&BTreeSet::from([owner]), next).unwrap();
            assert_eq!(actual, Relations::build(&expected));
        }
    }
}
