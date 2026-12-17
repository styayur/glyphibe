// SPDX-License-Identifier: MPL-2.0
use glyphibe_core::FlowEdgeKind;
use glyphibe_learning::{LearningEngine, RegisterSource, SemanticRequest};

fn source(text: &str) -> RegisterSource {
    RegisterSource {
        path: "test.py".into(),
        source: text.into(),
        snapshot: None,
    }
}
fn request(line: usize) -> SemanticRequest {
    SemanticRequest {
        path: "test.py".into(),
        line,
        budget: None,
        expected_hash: None,
    }
}

#[test]
fn local_paths_do_not_cross_shadowed_names() {
    let mut engine = LearningEngine::for_source(
        "test",
        "rev",
        source(
            "def f(x):\n    y = x + 1\n    return y\n\ndef g(x):\n    y = x * 2\n    return y\n",
        ),
    )
    .unwrap();
    let slice = engine.semantics(request(7)).unwrap();
    let mut links: Vec<_> = slice
        .data_flow
        .iter()
        .map(|link| (link.origin.start_line, link.read.start_line))
        .collect();
    links.sort();
    assert_eq!(links, vec![(5, 6), (6, 7)]);
    assert!(slice.operations.iter().all(|op| op.span.start_line >= 5));
    assert!(!slice.truncated);
    let mut limited = request(7);
    limited.budget = Some(1);
    let limited = engine.semantics(limited).unwrap();
    assert!(limited.truncated);
    assert_eq!(limited.operations.len(), 1);
    assert_eq!(limited.operations[0].span.start_line, 7);
    assert!(limited.data_flow.is_empty());
    let mut stale = request(7);
    stale.expected_hash = Some(slice.snapshot.content_hash);
    engine
        .register_source(source("def g(x):\n    return x\n"))
        .unwrap();
    stale.line = 2;
    assert!(engine.semantics(stale).is_err());
    assert_eq!(engine.semantics(request(2)).unwrap().data_flow.len(), 1);
}

#[test]
fn both_exits_and_loop_are_visible_without_running_code() {
    let mut engine=LearningEngine::for_source("test","rev",source(
        "def f(x):\n    if x:\n        return 1\n    return 2\n\ndef g(rows):\n    for row in rows:\n        print(row)\n    return 0\n"
    )).unwrap();
    let slice = engine.semantics(request(2)).unwrap();
    for (kind, line) in [(FlowEdgeKind::True, 3), (FlowEdgeKind::False, 4)] {
        assert!(slice.control_flow.iter().any(|edge| edge.kind == kind
            && edge.from.start_line == 2
            && edge.to.as_ref().unwrap().start_line == line));
    }
    let slice = engine.semantics(request(8)).unwrap();
    assert!(
        slice
            .control_flow
            .iter()
            .any(|edge| edge.kind == FlowEdgeKind::LoopExit)
    );
    assert!(
        slice
            .control_flow
            .iter()
            .any(|edge| edge.from.start_line == 8
                && edge.to.as_ref().is_some_and(|to| to.start_line == 7))
    );
    assert!(slice.data_flow.is_empty());
    for budget in [0, 65] {
        let mut r = request(2);
        r.budget = Some(budget);
        assert!(engine.semantics(r).is_err());
    }
    assert!(engine.semantics(request(0)).is_err());
}
