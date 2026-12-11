// SPDX-License-Identifier: MPL-2.0
//! Manual assurance performance harness. Ignored by default because timings are
//! environment-bound. Run with:
//! `cargo test -p glyphibe-learning --release --test performance -- --ignored --nocapture`
//!
//! Targets under review: cold file analysis <= 500 ms on a local machine and
//! token/line/block queries p95 <= 150 ms. Process startup and browser/WASM
//! paths are outside this harness and are reported separately.
use glyphibe_core::{
    AnalysisScopeKind, AnalysisScopeRequest, CoordinateUnit, Scale, SourceSnapshot,
};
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
        measure_ranges(lines);
    }
    measure_toml();
}

fn range_request(
    path: &str,
    scope: AnalysisScopeKind,
    start: usize,
    end: Option<usize>,
) -> AnalysisScopeRequest {
    AnalysisScopeRequest {
        path: path.into(),
        scope,
        start_line: Some(start),
        start_column: None,
        end_line: end,
        end_column: None,
        unit: Some(CoordinateUnit::Utf16CodeUnit),
    }
}

fn measure_ranges(lines: usize) {
    let source = corpus(lines);
    let actual_lines = source.lines().count();
    let files = vec![SourceFile {
        path: "bench.py".into(),
        source: source.clone(),
        crate_root: None,
    }];
    let (graph, resolver) = glyphibe_parser::analyze_sources_with_resolver(
        "acme/bench",
        "rev-bench",
        &files,
        &AnalyzeOptions::default(),
    )
    .expect("range benchmark analysis");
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
    .expect("range benchmark engine");

    let cold_started = Instant::now();
    engine
        .analyze_scope(range_request(
            "bench.py",
            AnalysisScopeKind::LineRange,
            2,
            Some(21),
        ))
        .expect("cold range");
    let cold = cold_started.elapsed();
    for warm in 0..5 {
        let line = 2 + warm * 11;
        engine
            .analyze_scope(range_request(
                "bench.py",
                AnalysisScopeKind::LineRange,
                line,
                Some((line + 19).min(actual_lines)),
            ))
            .expect("warm-up range");
    }

    let samples = 50;
    let mut twenty = Vec::with_capacity(samples);
    let mut hundred = Vec::with_capacity(samples);
    let mut full = Vec::with_capacity(samples);
    let mut switch = Vec::with_capacity(samples);
    for sample in 0..samples {
        // Distinct starts exercise the syntax cache without hitting the range cache.
        let max_start = actual_lines.saturating_sub(120).max(1);
        let start = 2 + (sample * 37) % max_start;
        let started = Instant::now();
        engine
            .analyze_scope(range_request(
                "bench.py",
                AnalysisScopeKind::LineRange,
                start,
                Some((start + 19).min(actual_lines)),
            ))
            .expect("20-line range");
        twenty.push(started.elapsed());
        let started = Instant::now();
        engine
            .analyze_scope(range_request(
                "bench.py",
                AnalysisScopeKind::LineRange,
                start,
                Some((start + 99).min(actual_lines)),
            ))
            .expect("100-line range");
        hundred.push(started.elapsed());
        let started = Instant::now();
        engine
            .analyze_scope(range_request(
                "bench.py",
                AnalysisScopeKind::EnclosingBlock,
                (start + 1).min(actual_lines),
                None,
            ))
            .expect("block range");
        switch.push(started.elapsed());
    }
    for sample in 0..samples {
        let started = Instant::now();
        engine
            .analyze_scope(range_request(
                "bench.py",
                AnalysisScopeKind::File,
                1,
                Some(actual_lines),
            ))
            .expect("full file range");
        full.push(started.elapsed());
        let _ = sample;
    }
    eprintln!(
        "range lines={lines} actual={actual_lines} cold_20line={:.2}ms",
        cold.as_secs_f64() * 1000.0
    );
    stats("  range20", &twenty);
    stats("  range100", &hundred);
    stats("  scale_switch", &switch);
    stats("  full_file_hot", &full);
}

fn measure_toml() {
    const TOML: &str = "[commands.syntax]\nprogram = \"python\"\nargs = [\"scripts/verify_web.py\", \"typecheck\"]\ncwd = \".\"\ntimeout_secs = 600\n\n[commands.test]\nprogram = \"python\"\nargs = [\"-m\", \"pytest\", \"-q\"]\ncwd = \"apps/api\"\ntimeout_secs = 600\n\n[commands.build]\nprogram = \"python\"\nargs = [\"scripts/verify_web.py\", \"build\"]\ncwd = \".\"\ntimeout_secs = 900\n";
    let files = vec![SourceFile {
        path: ".codeforge.toml".into(),
        source: TOML.into(),
        crate_root: None,
    }];
    let (graph, resolver) = glyphibe_parser::analyze_sources_with_resolver(
        "styayur/calligra",
        "bench-toml",
        &files,
        &AnalyzeOptions::default(),
    )
    .expect("toml benchmark analysis");
    let mut engine = LearningEngine::new(
        "styayur/calligra",
        "bench-toml",
        resolver,
        &graph,
        vec![RegisterSource {
            path: ".codeforge.toml".into(),
            source: TOML.into(),
            snapshot: Some(SourceSnapshot::new(
                "styayur/calligra",
                "bench-toml",
                ".codeforge.toml",
                TOML,
            )),
        }],
    )
    .expect("toml benchmark engine");
    let cold = Instant::now();
    let analysis = engine
        .analyze_scope(range_request(
            ".codeforge.toml",
            AnalysisScopeKind::Selection,
            5,
            None,
        ))
        .expect("toml first range");
    let cold_elapsed = cold.elapsed();
    let explanation = Instant::now();
    let anchor = analysis.anchors.first().expect("toml anchor").clone();
    engine
        .explain(ExplainRequest {
            anchor,
            depth: 2,
            language: Some("en".into()),
        })
        .expect("toml explanation");
    let explain_elapsed = explanation.elapsed();
    let samples = 30;
    let mut hot = Vec::with_capacity(samples);
    for line in (1..=17).cycle().take(samples) {
        let started = Instant::now();
        engine
            .analyze_scope(range_request(
                ".codeforge.toml",
                AnalysisScopeKind::LineRange,
                line,
                Some(line.min(17)),
            ))
            .expect("toml hot range");
        hot.push(started.elapsed());
    }
    eprintln!(
        "toml lines=17 cold_range={:.2}ms first_explain={:.2}ms",
        cold_elapsed.as_secs_f64() * 1000.0,
        explain_elapsed.as_secs_f64() * 1000.0
    );
    stats("  toml_hot", &hot);
}
