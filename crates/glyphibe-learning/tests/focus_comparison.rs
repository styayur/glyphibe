// SPDX-License-Identifier: MPL-2.0
//! Common v1.3.2/v1.3.3 benchmark. The driver launches this ignored test in
//! a fresh process for each observation, alternating version order. It uses
//! only public APIs present in both releases and excludes source registration.
use glyphibe_core::{AnalysisScopeKind, AnalysisScopeRequest, Graph};
use glyphibe_learning::{LearningEngine, RegisterSource};
use glyphibe_parser::SymbolResolver;
use std::time::Instant;

#[test]
#[ignore = "single cold process observation for paired release comparisons"]
fn cold_scope_sample() {
    let lines: usize = std::env::var("GLYPHIBE_BENCH_LINES")
        .unwrap_or_else(|_| "20000".into())
        .parse()
        .unwrap();
    assert!([100, 1000, 5000, 20000].contains(&lines));
    let source = (0..lines / 4)
        .map(|i| format!("def helper_{i}(param):\n    value = param + {i}\n    return value\n\n"))
        .collect::<String>();
    let graph = Graph::new("acme/bench", "rev-bench");
    let mut engine = LearningEngine::new(
        "acme/bench",
        "rev-bench",
        SymbolResolver::default(),
        &graph,
        vec![RegisterSource {
            path: "bench.py".into(),
            source,
            snapshot: None,
        }],
    )
    .unwrap();
    let start = Instant::now();
    let analysis = engine
        .analyze_scope(AnalysisScopeRequest {
            path: "bench.py".into(),
            scope: AnalysisScopeKind::LineRange,
            start_line: Some(2),
            end_line: Some(21),
            start_column: None,
            end_column: None,
            unit: None,
        })
        .unwrap();
    let ms = start.elapsed().as_secs_f64() * 1000.;
    assert_eq!(analysis.coverage.requested_lines, 20);
    assert!(analysis.coverage.complete && !analysis.tokens.is_empty());
    println!("cold_scope_ms={ms:.6}");
}
