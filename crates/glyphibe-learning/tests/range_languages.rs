// SPDX-License-Identifier: MPL-2.0
//! Acceptance: selection, line range and enclosing block behave the same way
//! across the supported languages, without inflating the requested range.
use glyphibe_core::{
    AnalysisProfile, AnalysisScopeKind, AnalysisScopeRequest, CoordinateUnit, ExpansionReason,
};
use glyphibe_learning::{LearningEngine, RegisterSource};
use glyphibe_parser::{AnalyzeOptions, SourceFile};

struct Case {
    path: &'static str,
    source: &'static str,
    range: (usize, usize),
    block: &'static str,
}

const CASES: &[Case] = &[
    Case {
        path: "app/main.py",
        source: "from pathlib import Path\n\ndef load(name):\n    base = Path(name)\n    text = base.read_text()\n    return text\n",
        range: (5, 5),
        block: "load",
    },
    Case {
        path: "src/main.rs",
        source: "use std::fs;\n\nfn read(name: &str) -> String {\n    let text = fs::read_to_string(name).unwrap();\n    text\n}\n",
        range: (4, 4),
        block: "read",
    },
    Case {
        path: "src/main.js",
        source: "import fs from \"node:fs\";\n\nexport function read(name) {\n  const text = fs.readFileSync(name, \"utf8\");\n  return text;\n}\n",
        range: (4, 4),
        block: "read",
    },
    Case {
        path: "src/main.ts",
        source: "import fs from \"node:fs\";\n\nexport function read(name: string): string {\n  const text = fs.readFileSync(name, \"utf8\");\n  return text;\n}\n",
        range: (4, 4),
        block: "read",
    },
    Case {
        path: "src/View.tsx",
        source: "import React from \"react\";\n\nexport function View({ label }: { label: string }) {\n  const text = label.trim();\n  return <span>{text}</span>;\n}\n",
        range: (4, 4),
        block: "View",
    },
];

fn engine(case: &Case) -> LearningEngine {
    let files = vec![SourceFile {
        path: case.path.into(),
        source: case.source.into(),
        crate_root: None,
    }];
    let (graph, resolver) = glyphibe_parser::analyze_sources_with_resolver(
        "acme/range",
        "sha-range",
        &files,
        &AnalyzeOptions::default(),
    )
    .expect("fixture analysis");
    LearningEngine::new(
        "acme/range",
        "sha-range",
        resolver,
        &graph,
        vec![RegisterSource {
            path: case.path.into(),
            source: case.source.into(),
            snapshot: None,
        }],
    )
    .expect("fixture registration")
}

fn request(case: &Case, scope: AnalysisScopeKind, range: (usize, usize)) -> AnalysisScopeRequest {
    AnalysisScopeRequest {
        path: case.path.into(),
        scope,
        start_line: Some(range.0),
        start_column: None,
        end_line: Some(range.1),
        end_column: None,
        unit: Some(CoordinateUnit::Utf16CodeUnit),
    }
}

#[test]
fn every_language_keeps_the_requested_range_separate_from_context() {
    for case in CASES {
        let mut engine = engine(case);
        let analysis = engine
            .analyze_scope(request(case, AnalysisScopeKind::LineRange, case.range))
            .expect(case.path);
        assert_eq!(analysis.profile, AnalysisProfile::Focused, "{}", case.path);
        assert_eq!(analysis.requested.start_line, case.range.0, "{}", case.path);
        assert_eq!(analysis.requested.end_line, case.range.1, "{}", case.path);
        assert_eq!(
            analysis.coverage.requested_lines,
            case.range.1 - case.range.0 + 1,
            "{}",
            case.path
        );
        assert!(analysis.coverage.complete, "{}", case.path);
        assert!(
            analysis.effective.iter().any(|range| {
                range.reasons.contains(&ExpansionReason::EnclosingBlock)
                    && range.note.contains(case.block)
            }),
            "{} misses enclosing block {}",
            case.path,
            case.block
        );
        assert!(
            analysis
                .effective
                .iter()
                .any(|range| range.reasons.contains(&ExpansionReason::ImportContext)),
            "{} misses import context",
            case.path
        );
        assert!(!analysis.tokens.is_empty(), "{}", case.path);
        assert!(!analysis.statements.is_empty(), "{}", case.path);
        for token in &analysis.tokens {
            assert!(
                analysis.effective.iter().any(|range| {
                    range.start_byte <= token.span.start_byte
                        && range.end_byte >= token.span.end_byte
                }),
                "{} returned a token outside the effective ranges",
                case.path
            );
        }
        for statement in &analysis.statements {
            assert!(
                analysis.effective.iter().any(|range| {
                    range.start_byte <= statement.span.start_byte
                        && range.end_byte >= statement.span.end_byte
                }),
                "{} returned a statement outside the effective ranges",
                case.path
            );
        }
    }
}

#[test]
fn enclosing_block_scope_resolves_the_function_name_per_language() {
    for case in CASES {
        let mut engine = engine(case);
        let analysis = engine
            .analyze_scope(request(case, AnalysisScopeKind::EnclosingBlock, case.range))
            .expect(case.path);
        assert!(
            analysis.effective.iter().any(|range| {
                range.reasons.contains(&ExpansionReason::EnclosingBlock)
                    && range.note.contains(case.block)
            }),
            "{} did not resolve {} as its enclosing block",
            case.path,
            case.block
        );
        assert!(
            !analysis
                .coverage
                .notes
                .iter()
                .any(|note| note.contains("No enclosing block")),
            "{} reported a fallback despite a proven block",
            case.path
        );
    }
}

#[test]
fn selection_scope_keeps_columns_and_does_not_claim_the_whole_line() {
    let case = &CASES[1];
    let mut engine = engine(case);
    let mut selection = request(case, AnalysisScopeKind::Selection, (4, 4));
    selection.start_column = Some(8);
    selection.end_column = Some(12);
    let analysis = engine.analyze_scope(selection).expect("selection");
    assert_eq!(analysis.requested.start_column, 8);
    assert_eq!(analysis.requested.end_column, 12);
    assert_eq!(analysis.coverage.requested_lines, 1);
    assert!(analysis.effective.iter().any(|range| {
        range
            .reasons
            .contains(&ExpansionReason::OtherExplicitReason)
    }));
}
