// SPDX-License-Identifier: MPL-2.0
use glyphibe_core::SourceSnapshot;
use glyphibe_learning::{DiffRequest, SemanticDocument, semantic_diff};

fn doc(revision: &str, text: &str) -> SemanticDocument {
    SemanticDocument {
        source: text.into(),
        snapshot: SourceSnapshot::new("fixture", revision, "changes.py", text),
    }
}

#[test]
fn observes_header_call_return_branch_and_assignment_edits() {
    let before = doc(
        "a",
        "def f(x):\n    a = inc(x)\n    if a: return 1\n    return 0\n\ndef old(): return 5\n",
    );
    let after = doc(
        "b",
        "def f(x, k):\n    a = dec(x)\n    if a > k: return 2\n    return 0\n\ndef new(): return 5\n\ndef added(): return 8\n",
    );
    let diff = semantic_diff(DiffRequest { before, after }).unwrap();
    assert_eq!(diff.changes.len(), 3);
    assert_eq!(
        diff.changes[0].changed,
        [
            "header",
            "body",
            "calls",
            "returns",
            "assignments",
            "conditions"
        ]
    );
    assert_eq!(diff.changes[1].relation, "possible_rename_same_body");
    assert_eq!(diff.changes[2].relation, "added_or_unmatched");
    assert_eq!(diff.changes[2].after.as_ref().unwrap().span.start_line, 8);
}

#[test]
fn compound_update_changes_are_reported_as_assignments() {
    for (path, program) in [
        ("f.rs", "fn f(mut v: i32) { v += 2; }"),
        ("f.ts", "function f(v: number) { v += 2; }"),
        ("f.js", "function f(v) { v++; }"),
    ] {
        let mut before = doc("a", program);
        let mut after = doc("b", &program.replace('+', "-"));
        before.snapshot.path = path.into();
        after.snapshot.path = path.into();
        let result = semantic_diff(DiffRequest { before, after }).unwrap();
        assert_eq!(result.changes[0].changed, ["body", "assignments"], "{path}");
    }
}

#[test]
fn ambiguous_bodies_and_bad_snapshots_do_not_prove_identity() {
    let before = doc("a", "def a(): pass\ndef b(): pass\n");
    let after = doc("b", "def c(): pass\n");
    let result = semantic_diff(DiffRequest { before, after }).unwrap();
    assert!(
        result
            .changes
            .iter()
            .all(|c| c.before.is_none() || c.after.is_none())
    );
    for case in 0..4 {
        let before = doc("a", "def a(): pass");
        let mut after = doc("b", "def b(): pass");
        match case {
            0 => after.source = "def c(): pass".into(),
            1 => after.snapshot.complete = false,
            2 => after.snapshot.repository = "different".into(),
            _ => after = doc("b", "def : invalid"),
        }
        assert!(semantic_diff(DiffRequest { before, after }).is_err());
    }
}
