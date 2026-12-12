// SPDX-License-Identifier: MPL-2.0
//! Acceptance: Calligra's `.codeforge.toml` at a fixed SHA is parsed as a
//! configuration document. Declared programs and arguments are data only.
use glyphibe_core::{
    AnalysisProfile, AnalysisScopeKind, AnalysisScopeRequest, CoordinateUnit, DocumentKind,
    ExpansionReason, StatementKind, TokenRole,
};
use glyphibe_learning::{LearningEngine, RegisterSource};
use glyphibe_parser::{AnalyzeOptions, SourceFile};

/// styayur/calligra @ 583590dd6e3c2ca010de9d54a616dae46b917a55
const CALLIGRA_SHA: &str = "583590dd6e3c2ca010de9d54a616dae46b917a55";

const CALLIGRA_CONFIG: &str = r#"[commands.syntax]
program = "python"
args = ["scripts/verify_web.py", "typecheck"]
cwd = "."
timeout_secs = 600

[commands.test]
program = "python"
args = ["-m", "pytest", "-q"]
cwd = "apps/api"
timeout_secs = 600

[commands.build]
program = "python"
args = ["scripts/verify_web.py", "build"]
cwd = "."
timeout_secs = 900
"#;

fn engine() -> LearningEngine {
    let files = vec![SourceFile {
        path: ".codeforge.toml".into(),
        source: CALLIGRA_CONFIG.into(),
        crate_root: None,
    }];
    let (graph, resolver) = glyphibe_parser::analyze_sources_with_resolver(
        "styayur/calligra",
        CALLIGRA_SHA,
        &files,
        &AnalyzeOptions::default(),
    )
    .expect("fixture analysis");
    LearningEngine::new(
        "styayur/calligra",
        CALLIGRA_SHA,
        resolver,
        &graph,
        vec![RegisterSource {
            path: ".codeforge.toml".into(),
            source: CALLIGRA_CONFIG.into(),
            snapshot: None,
        }],
    )
    .expect("fixture registration")
}

fn request(
    scope: AnalysisScopeKind,
    start: Option<usize>,
    end: Option<usize>,
) -> AnalysisScopeRequest {
    AnalysisScopeRequest {
        path: ".codeforge.toml".into(),
        scope,
        start_line: start,
        start_column: None,
        end_line: end,
        end_column: None,
        unit: Some(CoordinateUnit::Utf16CodeUnit),
    }
}

#[test]
fn calligra_file_scope_counts_the_seventeen_line_configuration() {
    let mut engine = engine();
    let analysis = engine
        .analyze_scope(request(AnalysisScopeKind::File, None, None))
        .expect("file scope");
    assert_eq!(analysis.document_kind, DocumentKind::ConfigDocument);
    assert_eq!(analysis.language, "toml");
    assert_eq!(analysis.profile, AnalysisProfile::FullFile);
    assert_eq!(analysis.snapshot.revision, CALLIGRA_SHA);
    assert_eq!(analysis.requested.start_line, 1);
    assert_eq!(analysis.requested.end_line, 17);
    assert!(analysis.coverage.complete);
    assert_eq!(
        analysis
            .statements
            .iter()
            .filter(|statement| statement.kind == StatementKind::ConfigEntry)
            .count(),
        16,
        "twelve keys plus four table-header statements (three tables and the implicit parent)"
    );
    let mut block_ids: Vec<&str> = analysis
        .blocks
        .iter()
        .map(|block| block.id.as_str())
        .collect();
    block_ids.sort_unstable();
    block_ids.dedup();
    assert_eq!(
        block_ids.len(),
        analysis.blocks.len(),
        "table blocks must have unique identifiers"
    );
    for name in ["commands.syntax", "commands.test", "commands.build"] {
        assert!(
            analysis.blocks.iter().any(|block| block.name == name),
            "missing table block {name}"
        );
    }
    // The declared commands remain values in the document.
    let args: Vec<&str> = analysis
        .tokens
        .iter()
        .filter(|token| token.role == TokenRole::ConfigValue)
        .map(|token| token.text.as_str())
        .collect();
    assert!(
        args.iter()
            .any(|text| text.contains("scripts/verify_web.py"))
    );
    assert!(args.iter().any(|text| text.contains("pytest")));
    assert!(args.iter().any(|text| text.contains("build")));
    assert!(
        analysis
            .tokens
            .iter()
            .any(|token| token.role == TokenRole::ConfigKey && token.text == "timeout_secs")
    );
    assert!(
        analysis
            .limitations
            .iter()
            .any(|note| note.contains("never executed"))
    );
}

#[test]
fn calligra_line_range_stays_inside_the_selected_tables() {
    let mut engine = engine();
    let analysis = engine
        .analyze_scope(request(AnalysisScopeKind::LineRange, Some(4), Some(9)))
        .expect("line range");
    assert_eq!(analysis.requested.start_line, 4);
    assert_eq!(analysis.requested.end_line, 9);
    assert_eq!(analysis.profile, AnalysisProfile::Focused);
    let tables: Vec<&str> = analysis
        .effective
        .iter()
        .filter(|range| range.reasons.contains(&ExpansionReason::ConfigurationTable))
        .map(|range| range.note.as_str())
        .collect();
    assert!(tables.iter().any(|note| note.contains("commands.syntax")));
    assert!(tables.iter().any(|note| note.contains("commands.test")));
    for statement in &analysis.statements {
        assert_eq!(statement.kind, StatementKind::ConfigEntry);
        assert!(analysis.effective.iter().any(|range| {
            range.start_byte <= statement.span.start_byte
                && range.end_byte >= statement.span.end_byte
        }));
    }
    assert_eq!(analysis.coverage.requested_lines, 6);
}

#[test]
fn calligra_timeout_line_is_attributed_to_its_own_table() {
    let mut engine = engine();
    let analysis = engine
        .analyze_scope(request(AnalysisScopeKind::Selection, Some(16), Some(16)))
        .expect("selection");
    let build = analysis
        .blocks
        .iter()
        .find(|block| block.name == "commands.build")
        .expect("build table");
    assert!(build.span.start_line <= 16 && build.span.end_line >= 16);
    assert!(analysis.effective.iter().any(|range| {
        range.reasons.contains(&ExpansionReason::ConfigurationTable)
            && range.note.contains("commands.build")
    }));
    assert!(analysis.coverage.complete);
    assert!(
        analysis
            .tokens
            .iter()
            .any(|token| token.role == TokenRole::ConfigValue && token.text == "900")
    );
}

#[test]
fn presentation_groups_real_fields_by_table_and_marks_the_command_as_inferred() {
    use glyphibe_core::{Scale, SemanticKind};
    use glyphibe_learning::{ExplainRequest, TargetRequest};
    let mut engine = engine();
    let mut explain = |scale, line| {
        let anchor = engine
            .inspect(TargetRequest {
                path: ".codeforge.toml".into(),
                scale: Some(scale),
                line: Some(line),
                column: Some(0),
                end_line: None,
                end_column: None,
                unit: None,
                token_id: None,
                block_id: None,
            })
            .unwrap();
        engine
            .explain(ExplainRequest {
                anchor,
                depth: 1,
                language: Some("zh".into()),
            })
            .unwrap()
    };
    let file = explain(Scale::File, 1).presentation.unwrap();
    let names: Vec<_> = file
        .parts
        .iter()
        .filter(|p| p.kind == SemanticKind::Table)
        .map(|p| p.text.as_str())
        .collect();
    assert_eq!(
        names,
        ["commands.syntax", "commands.test", "commands.build"]
    );
    assert_eq!(
        file.parts
            .iter()
            .filter(|p| p.kind == SemanticKind::Entry)
            .count(),
        12
    );
    assert!(
        file.parts
            .iter()
            .any(|p| p.text == "timeout_secs = 900" && p.detail == "整数")
    );
    assert!(
        file.parts
            .iter()
            .any(|p| p.text == "program = \"python\"" && p.detail == "字符串")
    );
    let answer = explain(Scale::Token, 3);
    for expected in [
        "commands.syntax",
        "args",
        "字符串数组",
        "scripts/verify_web.py",
        "typecheck",
        "可能",
        "Python",
    ] {
        assert!(answer.summary.contains(expected), "{}", answer.summary);
    }
    let doc = answer.presentation.unwrap();
    assert!(
        doc.parts
            .iter()
            .any(|p| p.kind == SemanticKind::Context && p.span.start_line == 2)
    );
    assert!(
        doc.uncertainties
            .iter()
            .any(|s| s.contains("不执行命令") && s.contains("未核实路径"))
    );
    let test = explain(Scale::Line, 9);
    assert!(test.summary.contains("commands.test") && !test.summary.contains("syntax"));
}
