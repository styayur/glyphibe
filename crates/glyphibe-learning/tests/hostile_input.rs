// SPDX-License-Identifier: MPL-2.0
//! Hostile-input probes for the learning engine boundaries. These cases assert
//! bounded results and explicit status, never execution of the analysed source.
use glyphibe_core::{AnchorStatus, CoordinateUnit, Scale};
use glyphibe_learning::{
    ExplainRequest, LearningEngine, ProjectRequest, RegisterSource, TargetRequest,
};
use glyphibe_parser::{AnalyzeOptions, SourceFile};

fn engine(path: &str, source: &str) -> LearningEngine {
    let files = vec![SourceFile {
        path: path.to_owned(),
        source: source.to_owned(),
        crate_root: None,
    }];
    let (graph, resolver) = glyphibe_parser::analyze_sources_with_resolver(
        "acme/hostile",
        "rev-hostile",
        &files,
        &AnalyzeOptions::default(),
    )
    .expect("hostile fixture analysis");
    LearningEngine::new(
        "acme/hostile",
        "rev-hostile",
        resolver,
        &graph,
        vec![RegisterSource {
            path: path.to_owned(),
            source: source.to_owned(),
            snapshot: None,
        }],
    )
    .expect("hostile fixture registration")
}

fn line_request(path: &str, line: usize) -> TargetRequest {
    TargetRequest {
        path: path.to_owned(),
        scale: Some(Scale::Line),
        line: Some(line),
        column: None,
        end_line: None,
        end_column: None,
        unit: None,
        token_id: None,
        block_id: None,
    }
}

#[test]
fn deeply_nested_input_stays_bounded() {
    let depth = 300;
    let mut source = String::from("def deep(flag):\n");
    for level in 0..depth {
        source.push_str(&"    ".repeat(level + 1));
        source.push_str("if flag:\n");
    }
    source.push_str(&"    ".repeat(depth + 1));
    source.push_str("return 1\n");
    let mut engine = engine("deep.py", &source);
    let anchor = engine
        .inspect(line_request("deep.py", depth + 1))
        .expect("nested line inspected");
    assert_eq!(anchor.scale, Scale::Line);
    assert_eq!(anchor.primary.start_line, depth + 1);
    let explanation = engine
        .explain(ExplainRequest {
            anchor,
            depth: 4,
            language: Some("en".into()),
        })
        .expect("nested explanation");
    assert!(!explanation.sections.is_empty());
}

#[test]
fn huge_single_line_does_not_break_projection() {
    let mut source = String::from("value = 1");
    for i in 0..20_000 {
        source.push_str(&format!(" + {i}"));
    }
    source.push('\n');
    let mut engine = engine("wide.py", &source);
    let anchor = engine
        .inspect(TargetRequest {
            path: "wide.py".into(),
            scale: Some(Scale::Token),
            line: Some(1),
            column: Some(0),
            end_line: None,
            end_column: None,
            unit: Some(CoordinateUnit::Utf8Byte),
            token_id: None,
            block_id: None,
        })
        .expect("wide line token inspected");
    assert!(anchor.status == AnchorStatus::Complete || anchor.status == AnchorStatus::Unknown);
    let projection = engine
        .project(ProjectRequest {
            anchor,
            target: Scale::Line,
            limit: Some(10),
        })
        .expect("bounded projection");
    assert!(projection.anchors.len() <= 10);
    assert!(projection.note.contains("bounded"));
}

#[test]
fn bidi_and_zero_width_names_return_status_not_panic() {
    let source = "def \u{202E}evil\u{202C}(\u{200B}value):\n    return \u{200B}value\n";
    let mut engine = engine("bidi.py", source);
    let anchor = engine
        .inspect(TargetRequest {
            path: "bidi.py".into(),
            scale: Some(Scale::Token),
            line: Some(1),
            column: Some(4),
            end_line: None,
            end_column: None,
            unit: Some(CoordinateUnit::Utf16CodeUnit),
            token_id: None,
            block_id: None,
        })
        .expect("bidi token inspected without panic");
    assert!(matches!(
        anchor.status,
        AnchorStatus::Complete
            | AnchorStatus::Unknown
            | AnchorStatus::Ambiguous
            | AnchorStatus::Partial
    ));
}

#[test]
fn forged_ids_and_coordinates_are_rejected() {
    let mut engine = engine("a.py", "x = 1\n");
    let unknown_token = engine
        .inspect(TargetRequest {
            path: "a.py".into(),
            scale: Some(Scale::Token),
            line: Some(1),
            column: Some(0),
            end_line: None,
            end_column: None,
            unit: None,
            token_id: Some("forged-token".into()),
            block_id: None,
        })
        .unwrap_err();
    assert!(unknown_token.to_string().contains("unknown token"));

    let unknown_block = engine
        .inspect(TargetRequest {
            path: "a.py".into(),
            scale: Some(Scale::Block),
            line: Some(1),
            column: Some(0),
            end_line: None,
            end_column: None,
            unit: None,
            token_id: None,
            block_id: Some("forged-block".into()),
        })
        .unwrap_err();
    assert!(unknown_block.to_string().contains("unknown block"));

    let far_line = engine.inspect(line_request("a.py", 1_000_000)).unwrap();
    assert!(matches!(
        far_line.status,
        AnchorStatus::Partial | AnchorStatus::Unknown
    ));
    assert!(far_line.token_id.is_none());

    let reversed = engine.inspect(TargetRequest {
        path: "a.py".into(),
        scale: Some(Scale::Line),
        line: Some(2),
        column: None,
        end_line: Some(1),
        end_column: Some(5),
        unit: None,
        token_id: None,
        block_id: None,
    });
    assert!(reversed.is_ok(), "a reversed range must not panic");
}

#[test]
fn nesting_budget_is_disclosed_not_silent() {
    let source = format!("value = {}1{}\n", "(".repeat(1_200), ")".repeat(1_200));
    let files = vec![SourceFile {
        path: "nested.py".into(),
        source,
        crate_root: None,
    }];
    let (graph, _) = glyphibe_parser::analyze_sources_with_resolver(
        "acme/hostile",
        "rev",
        &files,
        &AnalyzeOptions::default(),
    )
    .expect("deep nesting is bounded, not fatal");
    assert!(
        graph
            .diagnostics
            .iter()
            .any(|diagnostic| diagnostic.code == "ast_depth"),
        "the omitted depth must be disclosed"
    );
}

#[test]
fn oversized_columns_do_not_escape_the_snapshot() {
    let mut engine = engine("a.py", "value = 1\n");
    for column in [usize::MAX, 1_000_000_000] {
        let anchor = engine
            .inspect(TargetRequest {
                path: "a.py".into(),
                scale: Some(Scale::Token),
                line: Some(1),
                column: Some(column),
                end_line: None,
                end_column: None,
                unit: Some(CoordinateUnit::Utf16CodeUnit),
                token_id: None,
                block_id: None,
            })
            .expect("oversized column is a bounded miss");
        assert_eq!(anchor.primary.start_line, 1);
        assert!(
            anchor.primary.end_byte <= "value = 1".len(),
            "a clamped column must stay inside the physical line"
        );
    }
}
