// SPDX-License-Identifier: MPL-2.0
//! Contracts for learning with no repository graph, including ambiguous and
//! incomplete scope evidence. All fixtures are original in-memory source.
use glyphibe_core::{AnalysisScopeKind, AnalysisScopeRequest, CoordinateUnit, Scale};
use glyphibe_learning::{ExplainRequest, LearningEngine, RegisterSource, TargetRequest};

fn engine(path: &str, source: &str) -> LearningEngine {
    LearningEngine::for_source(
        "fixture",
        "rev",
        RegisterSource {
            path: path.into(),
            source: source.into(),
            snapshot: None,
        },
    )
    .unwrap()
}

fn token(path: &str, source: &str, needle: &str) -> glyphibe_core::LearningAnchor {
    let byte = source.rfind(needle).unwrap();
    let line = source[..byte].bytes().filter(|b| *b == b'\n').count() + 1;
    let column = source[..byte]
        .rsplit('\n')
        .next()
        .unwrap()
        .encode_utf16()
        .count();
    engine(path, source)
        .inspect(TargetRequest {
            path: path.into(),
            scale: Some(Scale::Token),
            line: Some(line),
            column: Some(column),
            end_line: None,
            end_column: None,
            unit: Some(CoordinateUnit::Utf16CodeUnit),
            token_id: None,
            block_id: None,
        })
        .unwrap()
}

#[test]
fn lexical_declarations_outside_the_requested_line_need_scoped_evidence() {
    for (path, source) in [
        (
            "a.py",
            "def decoy():\n    base = 0\n\ndef read():\n    base = 5\n    return base\n",
        ),
        (
            "a.rs",
            "fn decoy() { let base = 0; }\nfn read() -> i32 {\n    let base = 5;\n    return base;\n}\n",
        ),
        (
            "a.js",
            "function decoy(){ const base = 0; }\nfunction read(){\n  const base = 5;\n  return base;\n}\n",
        ),
        (
            "a.ts",
            "function decoy(){ const base = 0; }\nfunction read():number {\n  const base = 5;\n  return base;\n}\n",
        ),
        (
            "a.tsx",
            "function Decoy(){ const base = 0; }\nfunction Read(){\n  const base = 5;\n  return <p>{base}</p>;\n}\n",
        ),
    ] {
        let anchor = token(path, source, "base");
        let declaration = anchor.symbol.and_then(|s| s.span).expect(path);
        assert_eq!(
            declaration.start_byte,
            source.find("base = 5").unwrap(),
            "{path}"
        );
    }
}

#[test]
fn calls_require_a_unique_lexical_binding() {
    let source = "def helper():\n    return 1\n\ndef read():\n    return helper()\n";
    let anchor = token("read.py", source, "helper");
    assert_eq!(anchor.symbol.unwrap().span.unwrap().start_line, 1);
    for (path, source) in [
        (
            "a.py",
            "def helper(): pass\ndef helper(): pass\ndef read():\n    return helper()\n",
        ),
        (
            "a.py",
            "def helper(): pass\ndef read(helper):\n    return helper()\n",
        ),
        (
            "a.ts",
            "function helper(){}\nconst f = (helper: Function) => helper();\n",
        ),
        (
            "a.rs",
            "fn helper() {}\nfn run(helper: fn()) { helper(); }\n",
        ),
    ] {
        assert!(
            token(path, source, "helper").symbol.is_none(),
            "{path}: {source}"
        );
    }
    // A module declaration is distinct from an imported symbol on the next line.
    let source = "mod helper;\nuse helper::double;\nfn read() { double(); }\n";
    let mut e = engine("a.rs", source);
    let result = e
        .analyze_scope(AnalysisScopeRequest {
            path: "a.rs".into(),
            scope: AnalysisScopeKind::LineRange,
            start_line: Some(1),
            end_line: Some(1),
            start_column: None,
            end_column: None,
            unit: None,
        })
        .unwrap();
    assert!(
        result
            .tokens
            .iter()
            .find(|t| t.span.start_line == 1 && t.text == "helper")
            .unwrap()
            .symbol
            .is_none()
    );
}

#[test]
fn a_small_selection_in_a_large_function_extracts_only_its_token_and_statement() {
    let mut source = "function run(p: number) {\n".to_owned();
    for i in 0..1000 {
        source.push_str(&format!("  const value{i} = p + {i};\n"));
    }
    source.push_str("  return value999;\n}\n");
    let mut e = engine("a.ts", &source);
    let request = AnalysisScopeRequest {
        path: "a.ts".into(),
        scope: AnalysisScopeKind::Selection,
        start_line: Some(1002),
        end_line: Some(1002),
        start_column: Some(9),
        end_column: Some(17),
        unit: None,
    };
    let range = e.analyze_scope(request.clone()).unwrap();
    assert!(!e.last_range_cache_hit());
    assert_eq!(range.tokens.len(), 1);
    assert_eq!(range.tokens[0].text, "value999");
    assert_eq!(range.statements.len(), 1);
    assert!(range.coverage.effective_lines < 10);
    let anchor = range
        .anchors
        .iter()
        .find(|a| a.scale == Scale::Token)
        .unwrap()
        .clone();
    let explanation = e
        .explain(ExplainRequest {
            anchor,
            depth: 2,
            language: None,
        })
        .unwrap();
    assert_eq!(explanation.title, "value999");
    assert_eq!(range, e.analyze_scope(request).unwrap());
    assert!(e.last_range_cache_hit());
}

#[test]
fn omitted_end_column_and_explicit_zero_do_not_share_cache_entries() {
    let mut e = engine("a.py", "value = 5\n");
    let mut request = AnalysisScopeRequest {
        path: "a.py".into(),
        scope: AnalysisScopeKind::Selection,
        start_line: Some(1),
        end_line: Some(1),
        start_column: Some(0),
        end_column: None,
        unit: None,
    };
    let inferred = e.analyze_scope(request.clone()).unwrap();
    request.end_column = Some(0);
    let explicit = e.analyze_scope(request.clone()).unwrap();
    assert!(!e.last_range_cache_hit());
    assert_eq!(inferred.requested.end_column, 5);
    assert_eq!(explicit.requested.end_column, 0);
    assert_eq!(explicit, e.analyze_scope(request).unwrap());
    assert!(e.last_range_cache_hit());
}

#[test]
fn full_views_are_retained_only_after_an_explicit_file_request() {
    let mut e = engine("a.py", "def read():\n    return 1\n");
    let inspect = |scale| TargetRequest {
        path: "a.py".into(),
        scale: Some(scale),
        line: Some(2),
        column: None,
        end_line: None,
        end_column: None,
        unit: None,
        token_id: None,
        block_id: None,
    };
    assert_eq!(e.cache_counts(), (0, 0, 0));
    e.inspect(inspect(Scale::Line)).unwrap();
    assert_eq!(e.cache_counts(), (1, 1, 0));
    let original = e.inspect(inspect(Scale::File)).unwrap();
    assert_eq!(e.cache_counts().1, 1);
    e.inspect(inspect(Scale::Line)).unwrap();
    assert_eq!(e.cache_counts().1, 2);
    assert_eq!(original, e.inspect(inspect(Scale::File)).unwrap());
    assert_eq!(e.cache_counts().1, 1);
}

#[test]
fn incorrect_syntax_never_proves_an_enclosing_block_or_complete_coverage() {
    for (path, source) in [
        ("bad.py", "def broken(:\n"),
        ("bad.rs", "fn broken( {\n"),
        ("bad.js", "function broken( {\n"),
        ("bad.ts", "function broken( {\n"),
        ("bad.tsx", "function Broken( {\n"),
    ] {
        let mut e = engine(path, source);
        let range = e
            .analyze_scope(AnalysisScopeRequest {
                path: path.into(),
                scope: AnalysisScopeKind::EnclosingBlock,
                start_line: Some(1),
                end_line: None,
                start_column: None,
                end_column: None,
                unit: None,
            })
            .unwrap();
        assert!(!range.coverage.complete, "{path}");
        assert!(
            range
                .coverage
                .notes
                .iter()
                .any(|n| n.contains("No enclosing block was proven")),
            "{path}"
        );
    }
}

#[test]
fn same_line_nested_blocks_use_the_selected_utf8_offset() {
    let source = "function first(){return '😀';} function second(){return 2;}\n";
    let mut e = engine("a.js", source);
    let caret = source.find("return 2").unwrap();
    let anchor = e
        .inspect(TargetRequest {
            path: "a.js".into(),
            scale: Some(Scale::Block),
            line: Some(1),
            column: Some(caret),
            end_line: None,
            end_column: None,
            unit: Some(CoordinateUnit::Utf8Byte),
            token_id: None,
            block_id: None,
        })
        .unwrap();
    assert_eq!(
        &source[anchor.primary.start_byte..anchor.primary.end_byte],
        "function second(){return 2;}"
    );
}
