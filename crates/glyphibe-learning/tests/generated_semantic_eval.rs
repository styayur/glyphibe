// SPDX-License-Identifier: MPL-2.0
//! Generated (machine-authored) semantic evaluation for the learning engine.
//!
//! PROVENANCE: the cases below are produced by a deterministic template
//! generator written by an agent, not human-labeled ground truth. They are
//! labelled `generated` in their names and must not be reported as a
//! human-reviewed benchmark. Every template mirrors a shape that the authored
//! corpus already exercises; the generator only varies identifiers and
//! constants so that each case is an independent file and snapshot.
//!
//! Each case runs five checks: declaration symbol resolution, complete line
//! anchor, enclosing block, explanation naming the block, and declared language
//! capabilities. The summary reports pass/error/unknown/partial counts so that
//! coverage cannot be inflated by skipping failures.
use glyphibe_core::{AnchorStatus, BlockKind, CoordinateUnit, Scale};
use glyphibe_learning::{ExplainRequest, LearningEngine, RegisterSource, TargetRequest};
use glyphibe_parser::{AnalyzeOptions, SourceFile};

struct Case {
    name: String,
    path: String,
    source: String,
    probe: String,
    kind: BlockKind,
    block_name: String,
    language: &'static str,
}

#[allow(clippy::too_many_arguments)]
fn push(
    cases: &mut Vec<Case>,
    language: &'static str,
    shape: &str,
    index: usize,
    extension: &str,
    source: String,
    probe: &str,
    kind: BlockKind,
    block_name: &str,
) {
    cases.push(Case {
        name: format!("generated-{language}-{shape}-{index}"),
        path: format!("gen/{language}/{shape}_{index}.{extension}"),
        source,
        probe: probe.to_owned(),
        kind,
        block_name: block_name.to_owned(),
        language,
    });
}

fn generated_cases() -> Vec<Case> {
    const VARIANTS: usize = 11;
    let mut cases = Vec::new();

    for i in 0..VARIANTS {
        let n = i + 1;
        let name = format!("py_arith_{i}");
        push(
            &mut cases,
            "python",
            "arith",
            i,
            "py",
            format!("def {name}(value):\n    result = value + {n}\n    return result\n"),
            "value",
            BlockKind::Function,
            &name,
        );

        let name = format!("py_guard_{i}");
        push(
            &mut cases,
            "python",
            "guard",
            i,
            "py",
            format!(
                "def {name}(flag_value):\n    if flag_value:\n        return {n}\n    return {n}\n"
            ),
            "flag_value",
            BlockKind::Function,
            &name,
        );

        let name = format!("py_loop_{i}");
        push(
            &mut cases,
            "python",
            "loop",
            i,
            "py",
            format!(
                "def {name}(items):\n    total = 0\n    for item in items:\n        total += item\n    return total + {n}\n"
            ),
            "items",
            BlockKind::Function,
            &name,
        );

        let class = format!("Counter{i}");
        let name = format!("step_{i}");
        push(
            &mut cases,
            "python",
            "method",
            i,
            "py",
            format!("class {class}:\n    def {name}(self, amount):\n        return amount + {n}\n"),
            "amount",
            BlockKind::Method,
            &name,
        );

        let name = format!("py_nested_{i}");
        push(
            &mut cases,
            "python",
            "nested",
            i,
            "py",
            format!(
                "def {name}(seed):\n    def inner(step):\n        return seed + step\n    return inner({n})\n"
            ),
            "step",
            BlockKind::Function,
            "inner",
        );
    }

    for i in 0..VARIANTS {
        let n = i + 1;
        let name = format!("rs_arith_{i}");
        push(
            &mut cases,
            "rust",
            "arith",
            i,
            "rs",
            format!("fn {name}(value: i32) -> i32 {{\n    value + {n}\n}}\n"),
            "value",
            BlockKind::Function,
            &name,
        );

        let name = format!("rs_guard_{i}");
        push(
            &mut cases,
            "rust",
            "guard",
            i,
            "rs",
            format!(
                "fn {name}(flag_value: bool) -> i32 {{\n    if flag_value {{\n        {n}\n    }} else {{\n        {n}\n    }}\n}}\n"
            ),
            "flag_value",
            BlockKind::Function,
            &name,
        );

        let name = format!("rs_match_{i}");
        push(
            &mut cases,
            "rust",
            "match",
            i,
            "rs",
            format!(
                "fn {name}(code: i32) -> &'static str {{\n    match code {{\n        {n} => \"one\",\n        _ => \"other\",\n    }}\n}}\n"
            ),
            "code",
            BlockKind::Function,
            &name,
        );

        let class = format!("Point{i}");
        let name = format!("shift_{i}");
        push(
            &mut cases,
            "rust",
            "method",
            i,
            "rs",
            format!(
                "struct {class} {{\n    x: i32,\n}}\n\nimpl {class} {{\n    fn {name}(&self, amount: i32) -> i32 {{\n        self.x + amount + {n}\n    }}\n}}\n"
            ),
            "amount",
            BlockKind::Method,
            &name,
        );

        let name = format!("rs_loop_{i}");
        push(
            &mut cases,
            "rust",
            "loop",
            i,
            "rs",
            format!(
                "fn {name}(start: i32) -> i32 {{\n    let mut value = start;\n    while value > 0 {{\n        value -= 1;\n    }}\n    value + {n}\n}}\n"
            ),
            "start",
            BlockKind::Function,
            &name,
        );
    }

    for i in 0..VARIANTS {
        let n = i + 1;
        let name = format!("js_arith_{i}");
        push(
            &mut cases,
            "javascript",
            "arith",
            i,
            "js",
            format!(
                "function {name}(value) {{\n  const result = value + {n};\n  return result;\n}}\n"
            ),
            "value",
            BlockKind::Function,
            &name,
        );

        let name = format!("js_guard_{i}");
        push(
            &mut cases,
            "javascript",
            "guard",
            i,
            "js",
            format!(
                "function {name}(flagValue) {{\n  if (flagValue) {{\n    return {n};\n  }}\n  return {n};\n}}\n"
            ),
            "flagValue",
            BlockKind::Function,
            &name,
        );

        let name = format!("js_loop_{i}");
        push(
            &mut cases,
            "javascript",
            "loop",
            i,
            "js",
            format!(
                "function {name}(items) {{\n  let total = {n};\n  for (const item of items) {{\n    total += item;\n  }}\n  return total;\n}}\n"
            ),
            "items",
            BlockKind::Function,
            &name,
        );

        let class = format!("Counter{i}");
        let name = format!("step_{i}");
        push(
            &mut cases,
            "javascript",
            "method",
            i,
            "js",
            format!("class {class} {{\n  {name}(amount) {{\n    return amount + {n};\n  }}\n}}\n"),
            "amount",
            BlockKind::Method,
            &name,
        );

        let name = format!("js_try_{i}");
        push(
            &mut cases,
            "javascript",
            "try",
            i,
            "js",
            format!(
                "function {name}(text) {{\n  try {{\n    return text.length + {n};\n  }} catch (error) {{\n    return {n};\n  }}\n}}\n"
            ),
            "text",
            BlockKind::Function,
            &name,
        );
    }

    for i in 0..VARIANTS {
        let n = i + 1;
        let name = format!("ts_arith_{i}");
        push(
            &mut cases,
            "typescript",
            "arith",
            i,
            "ts",
            format!(
                "function {name}(leftOperand: number, rightOperand: number): number {{\n  return leftOperand + rightOperand + {n};\n}}\n"
            ),
            "leftOperand",
            BlockKind::Function,
            &name,
        );

        let name = format!("ts_generic_{i}");
        push(
            &mut cases,
            "typescript",
            "generic",
            i,
            "ts",
            format!(
                "function {name}<T>(values: T[]): T | undefined {{\n  return values[{n}];\n}}\n"
            ),
            "values",
            BlockKind::Function,
            &name,
        );

        let class = format!("Counter{i}");
        let name = format!("step_{i}");
        push(
            &mut cases,
            "typescript",
            "method",
            i,
            "ts",
            format!(
                "class {class} {{\n  {name}(amount: number): number {{\n    return amount + {n};\n  }}\n}}\n"
            ),
            "amount",
            BlockKind::Method,
            &name,
        );

        let name = format!("ts_async_{i}");
        push(
            &mut cases,
            "typescript",
            "async",
            i,
            "ts",
            format!(
                "async function {name}(url: string): Promise<string> {{\n  return url + \"{n}\";\n}}\n"
            ),
            "url",
            BlockKind::Function,
            &name,
        );

        let interface = format!("Record{i}");
        let name = format!("ts_label_{i}");
        push(
            &mut cases,
            "typescript",
            "interface",
            i,
            "ts",
            format!(
                "interface {interface} {{\n  title: string;\n}}\n\nfunction {name}(record: {interface}): string {{\n  return record.title + \"{n}\";\n}}\n"
            ),
            "record",
            BlockKind::Function,
            &name,
        );
    }

    for i in 0..VARIANTS {
        let n = i + 1;
        let name = format!("TsxPlain{i}");
        push(
            &mut cases,
            "tsx",
            "plain",
            i,
            "tsx",
            format!(
                "export function {name}(props: {{ name: string }}) {{\n  return <span>{{props.name}}</span>;\n}}\n"
            ),
            "props",
            BlockKind::Function,
            &name,
        );

        let name = format!("TsxConditional{i}");
        push(
            &mut cases,
            "tsx",
            "conditional",
            i,
            "tsx",
            format!(
                "export function {name}(props: {{ active: boolean }}) {{\n  return <b>{{props.active ? '{n}' : 'off'}}</b>;\n}}\n"
            ),
            "props",
            BlockKind::Function,
            &name,
        );

        let name = format!("TsxNested{i}");
        push(
            &mut cases,
            "tsx",
            "nested",
            i,
            "tsx",
            format!(
                "export function {name}(props: {{ label: string }}) {{\n  return <div><span>{{props.label}}</span><em>{n}</em></div>;\n}}\n"
            ),
            "props",
            BlockKind::Function,
            &name,
        );

        let name = format!("TsxButton{i}");
        push(
            &mut cases,
            "tsx",
            "button",
            i,
            "tsx",
            format!(
                "export function {name}(props: {{ onPress: () => void }}) {{\n  return <button onClick={{props.onPress}}>{n}</button>;\n}}\n"
            ),
            "props",
            BlockKind::Function,
            &name,
        );

        let name = format!("TsxPair{i}");
        push(
            &mut cases,
            "tsx",
            "fragment",
            i,
            "tsx",
            format!(
                "export function {name}(props: {{ left: string; right: string }}) {{\n  return <><span>{{props.left}}</span><span>{{props.right}}</span></>;\n}}\n"
            ),
            "props",
            BlockKind::Function,
            &name,
        );
    }

    cases
}

fn engine(case: &Case) -> anyhow::Result<LearningEngine> {
    let files = vec![SourceFile {
        path: case.path.clone(),
        source: case.source.clone(),
        crate_root: None,
    }];
    let (graph, resolver) = glyphibe_parser::analyze_sources_with_resolver(
        "acme/generated",
        "rev-generated",
        &files,
        &AnalyzeOptions::default(),
    )?;
    LearningEngine::new(
        "acme/generated",
        "rev-generated",
        resolver,
        &graph,
        vec![RegisterSource {
            path: case.path.clone(),
            source: case.source.clone(),
            snapshot: None,
        }],
    )
}

#[test]
fn generated_semantic_eval_corpus() {
    let cases = generated_cases();
    let mut by_language = std::collections::BTreeMap::new();
    let mut pass = 0usize;
    let mut failed: Vec<String> = Vec::new();
    let mut errors: Vec<String> = Vec::new();
    let mut unknown = 0usize;
    let mut partial = 0usize;

    let mut check = |case: &Case, ok: bool, label: &str| {
        if ok {
            pass += 1;
        } else {
            failed.push(format!("{}: {label}", case.name));
        }
    };

    for case in &cases {
        *by_language.entry(case.language).or_insert(0usize) += 1;
        let mut engine = match engine(case) {
            Ok(engine) => engine,
            Err(error) => {
                errors.push(format!("{}: {error}", case.name));
                continue;
            }
        };
        let probe_start = case
            .source
            .match_indices(&case.probe)
            .next()
            .map(|(index, _)| index)
            .expect("generated probe is present");
        let line = case.source[..probe_start].matches('\n').count() + 1;
        let line_start = case.source[..probe_start]
            .rfind('\n')
            .map_or(0, |value| value + 1);
        let column = case.source[line_start..probe_start].encode_utf16().count();
        let request = TargetRequest {
            path: case.path.clone(),
            scale: Some(Scale::Token),
            line: Some(line),
            column: Some(column),
            end_line: None,
            end_column: None,
            unit: Some(CoordinateUnit::Utf16CodeUnit),
            token_id: None,
            block_id: None,
        };
        let token = match engine.inspect(request) {
            Ok(anchor) => anchor,
            Err(error) => {
                errors.push(format!("{}: {error}", case.name));
                continue;
            }
        };
        check(
            case,
            token.status == AnchorStatus::Complete
                && token
                    .symbol
                    .as_ref()
                    .is_some_and(|symbol| symbol.name == case.probe && symbol.resolved),
            "declaration symbol resolves",
        );

        let line_anchor = match engine.inspect(TargetRequest {
            path: case.path.clone(),
            scale: Some(Scale::Line),
            line: Some(line),
            column: None,
            end_line: None,
            end_column: None,
            unit: None,
            token_id: None,
            block_id: None,
        }) {
            Ok(anchor) => anchor,
            Err(error) => {
                errors.push(format!("{}: {error}", case.name));
                continue;
            }
        };
        if line_anchor.status == AnchorStatus::Partial {
            partial += 1;
        }
        if line_anchor.status == AnchorStatus::Unknown {
            unknown += 1;
        }
        check(
            case,
            line_anchor.status == AnchorStatus::Complete,
            "line anchor is complete",
        );

        let block = match engine.inspect(TargetRequest {
            path: case.path.clone(),
            scale: Some(Scale::Block),
            line: Some(line),
            column: Some(column),
            end_line: None,
            end_column: None,
            unit: Some(CoordinateUnit::Utf16CodeUnit),
            token_id: None,
            block_id: None,
        }) {
            Ok(anchor) => anchor,
            Err(error) => {
                errors.push(format!("{}: {error}", case.name));
                continue;
            }
        };
        if block.status == AnchorStatus::Partial {
            partial += 1;
        }
        if block.status == AnchorStatus::Unknown {
            unknown += 1;
        }
        check(
            case,
            block.scale == Scale::Block
                && block.primary.start_byte <= token.primary.start_byte
                && block.primary.end_byte >= token.primary.end_byte,
            "block encloses the token",
        );

        let explanation = match engine.explain(ExplainRequest {
            anchor: block,
            depth: 1,
            language: Some("en".into()),
        }) {
            Ok(explanation) => explanation,
            Err(error) => {
                errors.push(format!("{}: {error}", case.name));
                continue;
            }
        };
        let narrative = format!(
            "{}\n{}",
            explanation.summary,
            explanation
                .sections
                .iter()
                .map(|section| section.body.as_str())
                .collect::<Vec<_>>()
                .join("\n")
        )
        .to_lowercase();
        let kind_label = match case.kind {
            BlockKind::Function => "function",
            BlockKind::Method => "method",
            _ => "",
        };
        check(
            case,
            narrative.contains(&case.block_name.to_lowercase()) && narrative.contains(kind_label),
            "explanation names the block",
        );

        match engine.capabilities(glyphibe_learning::CapabilityRequest {
            path: case.path.clone(),
        }) {
            Ok(capabilities) => check(
                case,
                capabilities.language == case.language && capabilities.token && capabilities.line,
                "capabilities match the language",
            ),
            Err(error) => errors.push(format!("{}: {error}", case.name)),
        }
    }

    let total_checks = pass + failed.len();
    eprintln!(
        "generated semantic eval: {total_checks} checks, {pass} passed, {} failed, {} errors, {unknown} unknown, {partial} partial; cases by language: {:?}",
        failed.len(),
        errors.len(),
        by_language
    );
    assert!(errors.is_empty(), "engine errors: {errors:#?}");
    assert!(failed.is_empty(), "failed checks: {failed:#?}");
    assert!(
        unknown == 0 && partial == 0,
        "generated snapshots must be complete"
    );
    assert!(
        cases.len() >= 250,
        "expected at least 250 cases, got {}",
        cases.len()
    );
    for (language, count) in &by_language {
        assert!(*count >= 50, "{language} has only {count} cases");
    }
}
