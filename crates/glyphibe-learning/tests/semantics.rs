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
fn selected_reads_have_priority_when_the_link_budget_runs_out() {
    for name in ["f1", "f2", "f3", "f4", "f5", "f6"] {
        let mut engine = LearningEngine::for_source(
            "test",
            "rev",
            source(&format!(
                "def {name}(x):\n    y = x + x\n    return y + y\n"
            )),
        )
        .unwrap();
        for line in [2, 3] {
            let mut query = request(line);
            query.budget = Some(3);
            let slice = engine.semantics(query).unwrap();
            assert!(slice.truncated);
            assert_eq!(slice.data_flow.len(), 3);
            let focused: Vec<_> = slice
                .data_flow
                .iter()
                .filter(|edge| edge.read.start_line == line)
                .collect();
            assert_eq!(focused.len(), 2, "{name} line {line}");
            assert!(
                focused
                    .iter()
                    .all(|edge| edge.origin.start_line == line - 1)
            );
            assert_ne!(focused[0].read.start_byte, focused[1].read.start_byte);
        }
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
    assert!(!engine.last_semantic_cache_hit());
    assert_eq!(
        engine.semantics(request(7)).unwrap().snapshot,
        slice.snapshot
    );
    assert!(engine.last_semantic_cache_hit());
    let mut forged = request(7);
    forged.expected_hash = Some("stale".into());
    assert!(engine.semantics(forged).is_err());
    assert!(!engine.last_semantic_cache_hit());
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
    assert!(!engine.last_semantic_cache_hit());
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

#[test]
fn distinguish_a_pure_guard_from_a_branch_that_can_rebind() {
    let mut engine = LearningEngine::for_source(
        "test",
        "rev",
        source("def check(x):\n    y = x * 3\n    if y > 10:\n        return y\n    return 0\n"),
    )
    .unwrap();
    let query = engine.semantics(request(2)).unwrap();
    assert!(
        query
            .data_flow
            .iter()
            .any(|e| e.origin.start_line == 2 && e.read.start_line == 4)
    );
    for edit in ["if x:\n        y = 0", "if (y := x):\n        pass"] {
        engine
            .register_source(source(&format!(
                "def f(x):\n    y = x\n    {edit}\n    return y\n"
            )))
            .unwrap();
        let query = engine.semantics(request(5)).unwrap();
        assert!(
            !query
                .data_flow
                .iter()
                .any(|e| e.origin.start_line == 2 && e.read.start_line == 5)
        );
    }
}

#[test]
fn preserve_a_local_across_distinct_branch_targets() {
    let mut engine = LearningEngine::for_source(
        "test",
        "rev",
        source("def adjust(a, b):\n    point = a + b\n    if point < 0:\n        a = point\n    else:\n        b = point + 1\n    return point\n"),
    )
    .unwrap();
    let slice = engine.semantics(request(2)).unwrap();
    let mut uses: Vec<_> = slice
        .data_flow
        .iter()
        .filter(|e| e.origin.start_line == 2)
        .map(|e| e.read.start_line)
        .collect();
    uses.sort();
    assert_eq!(uses, [3, 4, 6, 7]);
    for body in [
        "a = point = 0",
        "point, a = pair",
        "a = (point := 0)",
        "ｐoint = 0",
        "point += 1",
    ] {
        engine
            .register_source(source(&format!(
                "def adjust(a):\n    point = a\n    if a:\n        {body}\n    return point\n"
            )))
            .unwrap();
        let slice = engine.semantics(request(5)).unwrap();
        assert!(
            !slice
                .data_flow
                .iter()
                .any(|e| e.origin.start_line == 2 && e.read.start_line == 5),
            "{body}"
        );
    }
}

#[test]
fn explicit_types_and_nested_return_consumers_are_cited() {
    let mut engine = LearningEngine::for_source(
        "test",
        "rev",
        source("def f(x: int):\n    y = inc(x)\n    return wrap(check(y))\n"),
    )
    .unwrap();
    let slice = engine.semantics(request(2)).unwrap();
    let accesses: Vec<_> = slice
        .operations
        .iter()
        .flat_map(|op| &op.accesses)
        .collect();
    let hint = accesses.iter().find_map(|a| a.annotation.as_ref()).unwrap();
    assert_eq!(hint.spelling, "int");
    assert_eq!((hint.span.start_byte, hint.span.end_byte), (9, 12));
    for role in ["assigned", "argument", "returned"] {
        assert!(accesses.iter().any(|a| a.call_result == Some(role)));
    }
}

#[test]
fn direct_reassignment_stops_the_old_path_even_if_the_write_is_out_of_budget() {
    for (path, program) in [
        (
            "test.rs",
            "fn f(x: i32) -> i32 {\n let mut value = x;\n value = x+x+x+x+x+x;\n return value;\n}",
        ),
        (
            "test.ts",
            "function f(x: number) {\n let value = x;\n value = x+x+x+x+x+x;\n return value;\n}",
        ),
    ] {
        let mut input = source(program);
        input.path = path.into();
        let mut engine = LearningEngine::for_source("test", "rev", input).unwrap();
        let mut r = request(4);
        r.path = path.into();
        let result = engine.semantics(r).unwrap();
        let origins = result
            .data_flow
            .iter()
            .filter(|e| e.read.start_line == 4)
            .map(|e| e.origin.start_line)
            .collect::<Vec<_>>();
        assert_eq!(origins, [3], "{path}");
        assert!(
            !result
                .data_flow
                .iter()
                .any(|e| e.origin.start_line == 2 && e.read.start_line == 3)
        );
        let mut small = request(4);
        small.path = path.into();
        small.budget = Some(4);
        let result = engine.semantics(small).unwrap();
        assert!(result.truncated);
        assert!(
            !result
                .data_flow
                .iter()
                .any(|e| e.origin.start_line == 2 && e.read.start_line == 4)
        );
    }
}

#[test]
fn compound_updates_consume_the_initial_value_and_supply_the_next_read() {
    for (path, program) in [
        (
            "test.rs",
            "fn f(x: i32) -> i32 {\n let mut value = x;\n value += 1;\n return value;\n}",
        ),
        (
            "test.js",
            "function f(x) {\n let value = x;\n value++;\n return value;\n}",
        ),
        (
            "test.ts",
            "function f(x: number) {\n let value = x;\n value += 1;\n return value;\n}",
        ),
    ] {
        let mut input = source(program);
        input.path = path.into();
        let mut engine = LearningEngine::for_source("test", "rev", input).unwrap();
        let mut r = request(4);
        r.path = path.into();
        let result = engine.semantics(r).unwrap();
        let mut links: Vec<_> = result
            .data_flow
            .iter()
            .map(|e| (e.origin.start_line, e.read.start_line))
            .collect();
        links.sort();
        assert_eq!(links, [(1, 2), (2, 3), (3, 4)], "{path}");
    }
}

#[test]
fn indexed_writes_do_not_rebind_the_container_or_index() {
    for (path, program) in [
        (
            "test.py",
            "def set_value(values, pos):\n    values[pos] = 2\n    return pos\n",
        ),
        (
            "test.ts",
            "function setValue(values: number[], pos: number) {\n values[pos] = 2;\n return pos;\n}",
        ),
        (
            "test.rs",
            "fn set_value(values: &mut [i32], pos: usize) -> usize {\n values[pos] = 2;\n return pos;\n}",
        ),
    ] {
        let mut input = source(program);
        input.path = path.into();
        let mut engine = LearningEngine::for_source("test", "rev", input).unwrap();
        let mut r = request(2);
        r.path = path.into();
        let result = engine.semantics(r).unwrap();
        let accesses = &result
            .operations
            .iter()
            .find(|op| op.span.start_line == 2)
            .unwrap()
            .accesses;
        assert_eq!(
            accesses.iter().filter(|a| a.kind == "read").count(),
            2,
            "{path}"
        );
        assert!(
            accesses
                .iter()
                .all(|a| a.kind != "write" && a.kind != "declare"),
            "{path}"
        );
    }
}

#[test]
fn rust_return_has_one_read_even_with_a_semicolon() {
    let mut file = source("fn f(x: i32) -> i32 {\n    let y = x + 1;\n    return y;\n}\n");
    file.path = "test.rs".into();
    let mut engine = LearningEngine::for_source("test", "rev", file).unwrap();
    let mut r = request(3);
    r.path = "test.rs".into();
    let slice = engine.semantics(r).unwrap();
    assert_eq!(
        slice
            .data_flow
            .iter()
            .filter(|e| e.read.start_line == 3 && e.origin.start_line == 2)
            .count(),
        1
    );
    assert!(
        !slice
            .control_flow
            .iter()
            .any(|e| e.from.start_line == 3 && !e.exits_scope)
    );
}
