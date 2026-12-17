// SPDX-License-Identifier: MPL-2.0
//! Original, independently specified examples. These assertions check the
//! operation, source locations and language caveats, not text presence.
use glyphibe_core::{LearningExplanation, Scale, SemanticKind as Kind};
use glyphibe_learning::{ExplainRequest, LearningEngine, RegisterSource, TargetRequest};

fn read(
    path: &str,
    source: &str,
    scale: Scale,
    selection: (usize, usize, usize),
    depth: u8,
    lang: &str,
) -> LearningExplanation {
    let mut engine = LearningEngine::for_source(
        "sample",
        "rev",
        RegisterSource {
            path: path.into(),
            source: source.into(),
            snapshot: None,
        },
    )
    .unwrap();
    let anchor = engine
        .inspect(TargetRequest {
            path: path.into(),
            scale: Some(scale),
            line: Some(selection.0),
            column: Some(selection.1),
            end_line: Some(selection.2),
            end_column: None,
            unit: None,
            token_id: None,
            block_id: None,
        })
        .unwrap();
    let answer = engine
        .explain(ExplainRequest {
            anchor,
            depth,
            language: Some(lang.into()),
        })
        .unwrap();
    let doc = answer.presentation.as_ref().unwrap();
    assert_eq!(doc.version, 1);
    for part in &doc.parts {
        let span = &part.span;
        assert_eq!(span.path, path);
        let text = &source[span.start_byte..span.end_byte];
        assert!(!text.is_empty(), "{part:?}");
        if !matches!(part.kind, Kind::Table) {
            assert!(
                text.starts_with(part.text.trim_end_matches('…')),
                "{part:?}"
            );
        }
    }
    answer
}

#[test]
fn compound_assignment_tracks_both_directions_and_operand_types_are_unknown() {
    for (path, source, warning) in [
        ("move.ts", "velocity += acceleration * dt;\n", "拼接字符串"),
        ("move.js", "velocity += acceleration * dt;\n", "拼接字符串"),
        ("move.py", "velocity += acceleration * dt\n", "特殊方法"),
    ] {
        let answer = read(path, source, Scale::Line, (1, 0, 1), 1, "zh-CN");
        let p = answer.presentation.unwrap();
        assert!(
            answer.summary.contains("acceleration 与 dt 的乘积")
                && answer.summary.contains("更新 velocity"),
            "{answer:?}",
            answer = answer.summary
        );
        assert!(!answer.summary.contains("速度"));
        assert!(
            p.uncertainties.iter().any(|s| s.contains(warning)),
            "{path} {p:?}"
        );
        let names: Vec<_> = p
            .parts
            .iter()
            .filter(|p| matches!(p.kind, Kind::ReadWrite | Kind::Read))
            .map(|p| (&p.kind, p.text.as_str()))
            .collect();
        assert_eq!(
            names,
            vec![
                (&Kind::ReadWrite, "velocity"),
                (&Kind::Read, "acceleration"),
                (&Kind::Read, "dt")
            ]
        );
        assert!(
            answer
                .knowledge
                .iter()
                .any(|k| k.label.contains("复合赋值"))
        );
    }
}

#[test]
fn return_dictionary_separates_an_original_example_from_the_actual_expression() {
    let answer = read(
        "price.py",
        "def cost(items):\n    return sum(items)\n",
        Scale::Token,
        (2, 4, 2),
        1,
        "zh",
    );
    let doc = answer.presentation.unwrap();
    assert_eq!(answer.title, "return");
    assert!(answer.summary.contains("调用方"));
    assert!(doc.example.as_ref().unwrap().contains("return n + 1"));
    assert!(
        doc.parts
            .iter()
            .any(|p| p.detail.contains("sum(items)") && p.span.start_line == 2)
    );
    assert!(!doc.parts.iter().any(|p| p.text.contains("next_id")));
    assert!(
        answer
            .knowledge
            .iter()
            .any(|k| k.id == "return" && k.description.contains("返回值"))
    );
}

#[test]
fn line_selection_keeps_whole_statements_and_every_operation_in_a_range() {
    let source = "total = (\n    price * units\n)\nresult = wrap(total)\nreturn result\n";
    let answer = read("sale.py", source, Scale::Line, (2, 0, 2), 1, "en");
    assert!(
        answer.summary.contains("product of price and units"),
        "{}",
        answer.summary
    );
    let answer = read("sale.py", source, Scale::Line, (2, 0, 5), 1, "en");
    assert_eq!(answer.anchor.primary.start_line, 2);
    assert_eq!(answer.anchor.primary.end_line, 5);
    let doc = answer.presentation.unwrap();
    assert!(
        doc.parts
            .iter()
            .any(|p| p.span.start_line == 1 && p.span.end_line == 3 && p.detail.contains("total"))
    );
    assert!(
        doc.parts
            .iter()
            .any(|p| p.kind == Kind::Call && p.text == "wrap")
    );
    assert!(
        doc.parts
            .iter()
            .any(|p| p.kind == Kind::Output && p.text == "result" && p.span.start_line == 5)
    );
}

#[test]
fn block_identifies_inputs_possible_returns_and_control_without_visiting_nested_returns() {
    let source = "def choose(values):\n    def inner():\n        return 44\n    for value in values:\n        if value > 1:\n            return value\n    return 0\n";
    let answer = read("choice.py", source, Scale::Block, (1, 4, 1), 1, "en");
    let p = answer.presentation.unwrap();
    for (kind, text) in [
        (Kind::Input, "values"),
        (Kind::Output, "value"),
        (Kind::Output, "0"),
        (Kind::Loop, "values"),
        (Kind::Branch, "value > 1"),
    ] {
        assert!(
            p.parts.iter().any(|p| p.kind == kind && p.text == text),
            "{p:#?}"
        );
    }
    assert!(
        !p.parts
            .iter()
            .any(|p| p.kind == Kind::Output && p.text == "44")
    );
    assert!(p.uncertainties.iter().any(|s| s.contains("possible paths")));
}

#[test]
fn language_specific_rust_and_tsx_forms_keep_their_source() {
    let source = "fn read(v: &str) -> &str {\n    let text = &v;\n    v\n}\n";
    let line = read("a.rs", source, Scale::Line, (2, 0, 2), 1, "zh");
    assert!(line.summary.contains("借用"), "{}", line.summary);
    let p = read("a.rs", source, Scale::Block, (1, 3, 1), 1, "zh")
        .presentation
        .unwrap();
    assert!(
        p.parts
            .iter()
            .any(|p| p.kind == Kind::Output && p.text == "v")
    );
    let source = "export function Heading(name: string) {\n  return <h1>{name}</h1>;\n}\n";
    let line = read("view.tsx", source, Scale::Line, (2, 2, 2), 1, "en");
    assert!(
        line.summary.contains("Return <h1>{name}</h1>"),
        "{}",
        line.summary
    );
}

#[test]
fn file_lists_public_definitions_and_map_uses_only_local_module_references() {
    let source =
        "import {read} from './data';\nexport function load() {return read();}\nclass Store {}\n";
    let p = read("store.ts", source, Scale::File, (1, 0, 1), 1, "en")
        .presentation
        .unwrap();
    assert!(
        p.parts
            .iter()
            .any(|p| p.kind == Kind::Export && p.text == "load")
    );
    assert!(
        p.parts
            .iter()
            .any(|p| p.kind == Kind::Definition && p.text == "Store")
    );
    let p = read("store.ts", source, Scale::Architecture, (1, 0, 1), 1, "zh")
        .presentation
        .unwrap();
    assert_eq!(p.parts.len(), 1);
    assert_eq!(p.parts[0].kind, Kind::Import);
    assert!(p.parts[0].text.contains("./data"));
    assert!(p.uncertainties.iter().any(|s| s.contains("反向依赖")));
}

#[test]
fn depths_change_the_question_being_answered() {
    for (depth, expected) in [
        (1, "product of"),
        (2, "compound assignment"),
        (3, "inputs include"),
        (4, "evaluation order"),
    ] {
        let answer = read(
            "sale.py",
            "total += price * units\n",
            Scale::Line,
            (1, 0, 1),
            depth,
            "en",
        );
        assert!(answer.summary.contains(expected), "{}", answer.summary);
    }
}

#[test]
fn limits_remain_visible_and_truncation_is_not_completeness() {
    let source = "def incomplete(:\n    pass\n";
    let doc = read("bad.py", source, Scale::Line, (1, 0, 1), 1, "zh")
        .presentation
        .unwrap();
    assert!(doc.uncertainties.iter().any(|s| s.contains("语法错误")));
    let source = "x = 1\n".repeat(150);
    let doc = read("wide.py", &source, Scale::Line, (1, 0, 150), 1, "en")
        .presentation
        .unwrap();
    assert!(doc.truncated && doc.parts.len() <= 96);
    assert!(doc.uncertainties.iter().any(|s| s.contains("fewer lines")));
}

#[test]
fn operator_dictionary_refuses_runtime_guesses_and_keeps_minimal_examples_separate() {
    let a = read(
        "cart.py",
        "total += price * count\n",
        Scale::Token,
        (1, 6, 1),
        1,
        "zh",
    );
    let doc = a.presentation.unwrap();
    assert_eq!(a.title, "+=");
    assert!(a.summary.contains("复合赋值"));
    assert!(doc.example.unwrap().contains("count += 1"));
    assert!(doc.uncertainties.iter().any(|s| s.contains("重复序列")));
    assert!(doc.uncertainties.iter().any(|s| s.contains("原地修改")));
    assert!(doc.parts[0].detail.contains("更新 total"));
}

#[test]
fn branch_loop_call_async_type_and_exception_forms_have_distinct_meanings() {
    for (path, source, line, expected) in [
        ("flow.py", "if ready:\n    run()\n", 1, "If ready holds"),
        (
            "flow.py",
            "for name in names:\n    show(name)\n",
            1,
            "Loop over names",
        ),
        (
            "flow.py",
            "for name in names:\n    show(name)\n",
            2,
            "Call show",
        ),
        (
            "flow.ts",
            "async function get() {\n const answer = await fetchValue();\n}\n",
            2,
            "Wait for",
        ),
        (
            "flow.ts",
            "interface Message {body:string}\n",
            1,
            "interface Message",
        ),
        (
            "flow.js",
            "try {\n  run();\n} catch(e) {\n  throw e;\n}\n",
            4,
            "Raise an exception",
        ),
        ("flow.js", "let count = 0;\ncount++;\n", 2, "Increase count"),
        (
            "flow.rs",
            "fn ten() -> i32 {\n    10\n}\n",
            2,
            "result comes from 10",
        ),
        (
            "flow.ts",
            "const f = (n:number) => {\n return n * 2;\n};\n",
            2,
            "Return the product of n and 2",
        ),
    ] {
        let answer = read(path, source, Scale::Line, (line, 0, line), 1, "en");
        assert!(
            answer.summary.contains(expected),
            "{path} {line} {expected} · {}",
            answer.summary
        );
    }
}

#[test]
fn long_unicode_identifiers_preserve_byte_evidence() {
    let source = "前缀 = '😀'\n中文 = 前缀 + '!'\n";
    let answer = read("unicode.py", source, Scale::Line, (2, 0, 2), 1, "zh");
    let p = answer.presentation.unwrap();
    assert!(
        p.parts
            .iter()
            .any(|p| p.kind == Kind::Read && p.text == "前缀")
    );
    assert!(
        p.parts
            .iter()
            .any(|p| p.kind == Kind::Write && p.text == "中文")
    );
}

#[test]
fn entry_hint_prioritizes_the_export_without_reordering_the_outline() {
    let source = "function internal() {return 1;}\nexport function load() {return internal();}\n";
    for (language, expected) in [
        ("en", "Start with load on line 2"),
        ("zh", "先看第 2 行的 load"),
    ] {
        let answer = read("store.ts", source, Scale::File, (1, 0, 1), 1, language);
        assert!(answer.summary.contains(expected), "{}", answer.summary);
        let parts = answer.presentation.unwrap().parts;
        assert_eq!(parts[0].text, "internal");
        assert_eq!(parts[1].text, "load");
        assert_eq!(parts[1].kind, Kind::Export);
    }
}
