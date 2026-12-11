// SPDX-License-Identifier: MPL-2.0
//! Manual assurance performance harness. Ignored by default because timings are
//! environment-bound. Run with:
//! `cargo test -p glyphibe-learning --release --test performance -- --ignored --nocapture`
//!
//! Targets under review: cold file analysis <= 500 ms on a local machine and
//! token/line/block queries p95 <= 150 ms. Process startup and browser/WASM
//! paths are outside this harness and are reported separately.
use glyphibe_core::{CoordinateUnit, Scale};
use glyphibe_learning::{ExplainRequest, LearningEngine, RegisterSource, TargetRequest};
use glyphibe_parser::{AnalyzeOptions, SourceFile};
use std::time::{Duration, Instant};

fn corpus(lines: usize) -> String {
    let mut source = String::new();
    let mut index = 0;
    while source.lines().count() < lines {
        source.push_str(&format!(
            "def helper_{index}(param):\n    value = param + {index}\n    return value\n\n"
        ));
        index += 1;
    }
    source
}

fn percentile(samples: &[Duration], fraction: f64) -> f64 {
    let mut sorted: Vec<f64> = samples
        .iter()
        .map(|sample| sample.as_secs_f64() * 1000.0)
        .collect();
    sorted.sort_by(|left, right| left.partial_cmp(right).expect("finite timing"));
    if sorted.is_empty() {
        return 0.0;
    }
    let index = ((sorted.len() - 1) as f64 * fraction).round() as usize;
    sorted[index]
}

fn stats(label: &str, samples: &[Duration]) -> f64 {
    let max = samples
        .iter()
        .copied()
        .max()
        .unwrap_or_default()
        .as_secs_f64()
        * 1000.0;
    let p50 = percentile(samples, 0.5);
    let p95 = percentile(samples, 0.95);
    eprintln!(
        "{label}: p50={p50:.2}ms p95={p95:.2}ms max={max:.2}ms samples={}",
        samples.len()
    );
    p95
}

fn measure(lines: usize) {
    let source = corpus(lines);
    let actual_lines = source.lines().count();
    let files = vec![SourceFile {
        path: "bench.py".into(),
        source: source.clone(),
        crate_root: None,
    }];
    let cold = Instant::now();
    let (graph, resolver) = glyphibe_parser::analyze_sources_with_resolver(
        "acme/bench",
        "rev-bench",
        &files,
        &AnalyzeOptions::default(),
    )
    .expect("benchmark analysis");
    let mut engine = LearningEngine::new(
        "acme/bench",
        "rev-bench",
        resolver,
        &graph,
        vec![RegisterSource {
            path: "bench.py".into(),
            source: source.clone(),
            snapshot: None,
        }],
    )
    .expect("benchmark engine");
    let analyzed = cold.elapsed();

    let first = Instant::now();
    let token = engine
        .inspect(TargetRequest {
            path: "bench.py".into(),
            scale: Some(Scale::Token),
            line: Some(2),
            column: Some(4),
            end_line: None,
            end_column: None,
            unit: Some(CoordinateUnit::Utf16CodeUnit),
            token_id: None,
            block_id: None,
        })
        .expect("token anchor");
    let first_learning = first.elapsed();
    engine
        .explain(ExplainRequest {
            anchor: token.clone(),
            depth: 2,
            language: Some("en".into()),
        })
        .expect("explain");

    let samples = 30;
    let mut tokens = Vec::with_capacity(samples);
    let mut lines_ = Vec::with_capacity(samples);
    let mut blocks = Vec::with_capacity(samples);
    for sample in 0..samples {
        let line = 2 + (sample * 3) % (actual_lines.max(3) - 2);
        let started = Instant::now();
        engine
            .inspect(TargetRequest {
                path: "bench.py".into(),
                scale: Some(Scale::Token),
                line: Some(line),
                column: Some(4),
                end_line: None,
                end_column: None,
                unit: Some(CoordinateUnit::Utf16CodeUnit),
                token_id: None,
                block_id: None,
            })
            .expect("token sample");
        tokens.push(started.elapsed());
        let started = Instant::now();
        engine
            .inspect(TargetRequest {
                path: "bench.py".into(),
                scale: Some(Scale::Line),
                line: Some(line),
                column: None,
                end_line: None,
                end_column: None,
                unit: None,
                token_id: None,
                block_id: None,
            })
            .expect("line sample");
        lines_.push(started.elapsed());
        let started = Instant::now();
        engine
            .inspect(TargetRequest {
                path: "bench.py".into(),
                scale: Some(Scale::Block),
                line: Some(line),
                column: Some(4),
                end_line: None,
                end_column: None,
                unit: Some(CoordinateUnit::Utf16CodeUnit),
                token_id: None,
                block_id: None,
            })
            .expect("block sample");
        blocks.push(started.elapsed());
    }
    eprintln!(
        "file lines={lines} actual={actual_lines} cold_analysis={:.2}ms cold_learning={:.2}ms",
        analyzed.as_secs_f64() * 1000.0,
        first_learning.as_secs_f64() * 1000.0
    );
    stats("  token", &tokens);
    stats("  line", &lines_);
    stats("  block", &blocks);
}

#[test]
#[ignore = "manual timing evidence; environment-bound"]
fn performance_profile() {
    for lines in [100usize, 1_000, 5_000, 20_000] {
        measure(lines);
    }
}
