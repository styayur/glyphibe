// SPDX-License-Identifier: MPL-2.0
//! Cold measurements use a new OS thread for each sample because the parser's
//! content-addressed cache is thread-local. Timers exclude corpus construction
//! and thread startup. Run in release mode with --ignored --nocapture.
use glyphibe_core::{AnalysisScopeKind, AnalysisScopeRequest, Scale, SourceSnapshot};
use glyphibe_learning::{ExplainRequest, LearningEngine, RegisterSource, TargetRequest};
use glyphibe_parser::{LearningSyntax, RangeOptions, SymbolResolver};
use std::{sync::Arc, time::Instant};

const PATH: &str = "bench.py";
const SAMPLES: usize = 30;

fn engine(source: &str) -> LearningEngine {
    LearningEngine::for_source(
        "acme/bench",
        "rev-bench",
        RegisterSource {
            path: PATH.into(),
            source: source.into(),
            snapshot: None,
        },
    )
    .unwrap()
}

fn target(scale: Scale) -> TargetRequest {
    TargetRequest {
        path: PATH.into(),
        scale: Some(scale),
        line: Some(2),
        column: Some(4),
        end_line: None,
        end_column: None,
        unit: None,
        token_id: None,
        block_id: None,
    }
}

fn range(scope: AnalysisScopeKind) -> AnalysisScopeRequest {
    AnalysisScopeRequest {
        path: PATH.into(),
        scope,
        start_line: Some(2),
        start_column: None,
        end_line: Some(21),
        end_column: None,
        unit: None,
    }
}

fn timed<T>(operation: impl FnOnce() -> T) -> (T, f64) {
    let start = Instant::now();
    let result = operation();
    (result, start.elapsed().as_secs_f64() * 1000.)
}

#[test]
#[ignore = "release-mode in-process performance measurement"]
fn focus_kernel() {
    for lines in [100, 1000, 5000, 20000] {
        let source: Arc<str> = (0..lines / 4)
            .map(|i| {
                format!("def helper_{i}(param):\n    value = param + {i}\n    return value\n\n")
            })
            .collect::<String>()
            .into();
        let labels = [
            "cold_syntax",
            "cold_range_extraction",
            "cold_first_20_lines",
            "range_cache_hit",
            "token_hot",
            "line_hot",
            "block_hot",
            "switch_token_line_block",
            "block_cfg_on_demand",
            "full_file_after_syntax",
        ];
        let mut timings = vec![Vec::new(); labels.len()];
        for _ in 0..SAMPLES {
            let bytes = source.clone();
            let (syntax_ms, extract_ms) = std::thread::spawn(move || {
                let snapshot = SourceSnapshot::new("acme/bench", "rev-bench", PATH, &bytes);
                let (syntax, parse) = timed(|| LearningSyntax::parse(bytes, snapshot).unwrap());
                let (_, extract) = timed(|| {
                    syntax
                        .extract(
                            &SymbolResolver::default(),
                            RangeOptions {
                                first_line: 2,
                                last_line: 21,
                                bytes: None,
                                enclosing_block: false,
                                include_control_flow: false,
                                include_imports: true,
                            },
                        )
                        .unwrap()
                });
                (parse, extract)
            })
            .join()
            .unwrap();
            let bytes = source.clone();
            let rest = std::thread::spawn(move || {
                let mut engine = engine(&bytes);
                let (_, cold) = timed(|| {
                    engine
                        .analyze_scope(range(AnalysisScopeKind::LineRange))
                        .unwrap()
                });
                let (_, hit) = timed(|| {
                    engine
                        .analyze_scope(range(AnalysisScopeKind::LineRange))
                        .unwrap()
                });
                assert!(engine.last_range_cache_hit());
                let mut hot = [0.; 3];
                for (out, scale) in hot
                    .iter_mut()
                    .zip([Scale::Token, Scale::Line, Scale::Block])
                {
                    engine.inspect(target(scale)).unwrap();
                    *out = timed(|| engine.inspect(target(scale)).unwrap()).1;
                }
                let (_, switching) = timed(|| {
                    for scale in [Scale::Token, Scale::Line, Scale::Block] {
                        engine.inspect(target(scale)).unwrap();
                    }
                });
                let anchor = engine.inspect(target(Scale::Block)).unwrap();
                let (_, cfg) = timed(|| {
                    engine
                        .explain(ExplainRequest {
                            anchor,
                            depth: 3,
                            language: None,
                        })
                        .unwrap()
                });
                let (_, full) = timed(|| {
                    engine
                        .analyze_scope(range(AnalysisScopeKind::File))
                        .unwrap()
                });
                [cold, hit, hot[0], hot[1], hot[2], switching, cfg, full]
            })
            .join()
            .unwrap();
            for (list, ms) in timings
                .iter_mut()
                .zip([syntax_ms, extract_ms].into_iter().chain(rest))
            {
                list.push(ms);
            }
        }
        for (label, mut times) in labels.iter().zip(timings) {
            times.sort_by(f64::total_cmp);
            eprintln!(
                "focus lines={lines} {label} n={SAMPLES} p50={:.3} p95={:.3} max={:.3} ms",
                times[15], times[28], times[29]
            );
        }
    }
}

#[test]
#[ignore = "release-mode in-process TOML structure timing"]
fn cold_config_structure() {
    let mut times = Vec::new();
    let mut explanations = Vec::new();
    let config = "[commands.syntax]\nprogram = \"python\"\nargs = [\"scripts/verify_web.py\", \"typecheck\"]\ncwd = \".\"\ntimeout_secs = 600\n\n[commands.test]\nprogram = \"python\"\nargs = [\"-m\", \"pytest\", \"-q\"]\ncwd = \"apps/api\"\ntimeout_secs = 600\n\n[commands.build]\nprogram = \"python\"\nargs = [\"scripts/verify_web.py\", \"build\"]\ncwd = \".\"\ntimeout_secs = 900\n";
    for _ in 0..SAMPLES {
        let mut engine = LearningEngine::for_source(
            "styayur/calligra",
            "583590dd6e3c2ca010de9d54a616dae46b917a55",
            RegisterSource {
                path: ".codeforge.toml".into(),
                source: config.into(),
                snapshot: None,
            },
        )
        .unwrap();
        let mut request = range(AnalysisScopeKind::File);
        request.path = ".codeforge.toml".into();
        let (structure, ms) = timed(|| engine.analyze_scope(request).unwrap());
        assert_eq!(structure.coverage.parsed_lines, 17);
        assert_eq!(structure.statements.len(), 16);
        times.push(ms);
        let anchor = structure.anchors[0].clone();
        explanations.push(
            timed(|| {
                engine
                    .explain(ExplainRequest {
                        anchor,
                        depth: 2,
                        language: None,
                    })
                    .unwrap()
            })
            .1,
        );
    }
    for (label, mut samples) in [
        ("cold_toml_file", times),
        ("first_toml_explanation", explanations),
    ] {
        samples.sort_by(f64::total_cmp);
        eprintln!(
            "focus lines=17 {label} n={SAMPLES} p50={:.3} p95={:.3} max={:.3} ms",
            samples[15], samples[28], samples[29]
        );
    }
}
