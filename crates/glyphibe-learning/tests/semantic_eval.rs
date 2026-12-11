// SPDX-License-Identifier: MPL-2.0
//! Authored semantic evaluation corpus for the v1.3.0 learning engine.
//!
//! Each fixture is original, static and small enough to review by hand. A case
//! names one declaration token and the enclosing block a reader should get when
//! selecting it. Every case runs nine independent checks, so the 50 reviewed
//! fixtures produce 450 evaluated checks. This is an authored corpus, not a
//! third-party ground-truth benchmark; it does not establish real-world accuracy.

use glyphibe_core::{AnchorStatus, BlockKind, CoordinateUnit, Scale};
use glyphibe_learning::{
    ExplainRequest, LearningEngine, ProjectRequest, RegisterSource, TargetRequest,
};
use glyphibe_parser::{AnalyzeOptions, SourceFile};

struct EvalCase {
    name: &'static str,
    path: &'static str,
    source: &'static str,
    probe: &'static str,
    symbol: &'static str,
    block: BlockKind,
    block_name: &'static str,
    language: &'static str,
}

fn engine(case: &EvalCase) -> LearningEngine {
    let files = vec![SourceFile {
        path: case.path.to_owned(),
        source: case.source.to_owned(),
        crate_root: None,
    }];
    let (graph, resolver) = glyphibe_parser::analyze_sources_with_resolver(
        "acme/eval",
        "rev-eval",
        &files,
        &AnalyzeOptions::default(),
    )
    .expect("fixture analysis");
    LearningEngine::new(
        "acme/eval",
        "rev-eval",
        resolver,
        &graph,
        vec![RegisterSource {
            path: case.path.to_owned(),
            source: case.source.to_owned(),
            snapshot: None,
        }],
    )
    .expect("learning engine")
}

fn is_identifier(character: Option<char>) -> bool {
    character.is_some_and(|value| value.is_alphanumeric() || value == '_' || value == '$')
}

fn find_token(source: &str, probe: &str) -> (usize, usize) {
    for (index, _) in source.match_indices(probe) {
        let before = source[..index].chars().next_back();
        let after = source[index + probe.len()..].chars().next();
        if is_identifier(before) || is_identifier(after) {
            continue;
        }
        let start_of_line = source[..index].rfind('\n').map_or(0, |value| value + 1);
        let line = source[..index].matches('\n').count() + 1;
        let column = source[start_of_line..index].encode_utf16().count();
        return (line, column);
    }
    panic!("probe {probe:?} is not a whole token in {}", source);
}

fn target(case: &EvalCase, scale: Scale) -> TargetRequest {
    let (line, column) = find_token(case.source, case.probe);
    TargetRequest {
        path: case.path.to_owned(),
        scale: Some(scale),
        line: Some(line),
        column: Some(column),
        end_line: None,
        end_column: None,
        unit: Some(CoordinateUnit::Utf16CodeUnit),
        token_id: None,
        block_id: None,
    }
}

#[test]
fn authored_semantic_eval_corpus() {
    let cases = vec![
        EvalCase {
            name: "js-add-return",
            path: "src/add.js",
            source: "function add(leftOperand, rightOperand) {\n  return leftOperand + rightOperand;\n}\n",
            probe: "leftOperand",
            symbol: "leftOperand",
            block: BlockKind::Function,
            block_name: "add",
            language: "javascript",
        },
        EvalCase {
            name: "js-guard-branch",
            path: "src/guard.js",
            source: "function isReady(flagValue) {\n  if (flagValue) {\n    return true;\n  }\n  return false;\n}\n",
            probe: "flagValue",
            symbol: "flagValue",
            block: BlockKind::Function,
            block_name: "isReady",
            language: "javascript",
        },
        EvalCase {
            name: "js-loop-total",
            path: "src/total.js",
            source: "function total(items) {\n  let sum = 0;\n  for (const item of items) {\n    sum += item;\n  }\n  return sum;\n}\n",
            probe: "items",
            symbol: "items",
            block: BlockKind::Function,
            block_name: "total",
            language: "javascript",
        },
        EvalCase {
            name: "js-class-method",
            path: "src/counter.js",
            source: "class Counter {\n  constructor(start) {\n    this.start = start;\n  }\n  step(amount) {\n    return this.start + amount;\n  }\n}\n",
            probe: "amount",
            symbol: "amount",
            block: BlockKind::Method,
            block_name: "step",
            language: "javascript",
        },
        EvalCase {
            name: "js-object-property",
            path: "src/label.js",
            source: "function label(record) {\n  const value = record.title;\n  return value;\n}\n",
            probe: "record",
            symbol: "record",
            block: BlockKind::Function,
            block_name: "label",
            language: "javascript",
        },
        EvalCase {
            name: "js-arrow-body",
            path: "src/double.js",
            source: "const double = (value) => {\n  return value * 2;\n};\n",
            probe: "value",
            symbol: "value",
            block: BlockKind::Lambda,
            block_name: "double",
            language: "javascript",
        },
        EvalCase {
            name: "js-try-catch",
            path: "src/parse.js",
            source: "function parse(text) {\n  try {\n    return JSON.parse(text);\n  } catch (error) {\n    return error;\n  }\n}\n",
            probe: "text",
            symbol: "text",
            block: BlockKind::Function,
            block_name: "parse",
            language: "javascript",
        },
        EvalCase {
            name: "js-switch-branch",
            path: "src/kind.js",
            source: "function kind(code) {\n  switch (code) {\n    case 1:\n      return 'one';\n    default:\n      return 'other';\n  }\n}\n",
            probe: "code",
            symbol: "code",
            block: BlockKind::Function,
            block_name: "kind",
            language: "javascript",
        },
        EvalCase {
            name: "js-callback",
            path: "src/apply.js",
            source: "function apply(callback, value) {\n  return callback(value);\n}\n",
            probe: "callback",
            symbol: "callback",
            block: BlockKind::Function,
            block_name: "apply",
            language: "javascript",
        },
        EvalCase {
            name: "js-nested-function",
            path: "src/nested.js",
            source: "function outer(seed) {\n  function inner(step) {\n    return seed + step;\n  }\n  return inner(1);\n}\n",
            probe: "step",
            symbol: "step",
            block: BlockKind::Function,
            block_name: "inner",
            language: "javascript",
        },
        EvalCase {
            name: "py-add-return",
            path: "pkg/add.py",
            source: "def add(left_operand, right_operand):\n    return left_operand + right_operand\n",
            probe: "left_operand",
            symbol: "left_operand",
            block: BlockKind::Function,
            block_name: "add",
            language: "python",
        },
        EvalCase {
            name: "py-guard-branch",
            path: "pkg/guard.py",
            source: "def is_ready(flag_value):\n    if flag_value:\n        return True\n    return False\n",
            probe: "flag_value",
            symbol: "flag_value",
            block: BlockKind::Function,
            block_name: "is_ready",
            language: "python",
        },
        EvalCase {
            name: "py-loop-total",
            path: "pkg/total.py",
            source: "def total(items):\n    result = 0\n    for item in items:\n        result += item\n    return result\n",
            probe: "items",
            symbol: "items",
            block: BlockKind::Function,
            block_name: "total",
            language: "python",
        },
        EvalCase {
            name: "py-class-method",
            path: "pkg/counter.py",
            source: "class Counter:\n    def __init__(self, start):\n        self.start = start\n\n    def step(self, amount):\n        return self.start + amount\n",
            probe: "amount",
            symbol: "amount",
            block: BlockKind::Method,
            block_name: "step",
            language: "python",
        },
        EvalCase {
            name: "py-comprehension",
            path: "pkg/squares.py",
            source: "def squares(values):\n    return [value * value for value in values]\n",
            probe: "values",
            symbol: "values",
            block: BlockKind::Function,
            block_name: "squares",
            language: "python",
        },
        EvalCase {
            name: "py-lambda",
            path: "pkg/double.py",
            source: "def build(scale):\n    return lambda value: value * scale\n",
            probe: "scale",
            symbol: "scale",
            block: BlockKind::Function,
            block_name: "build",
            language: "python",
        },
        EvalCase {
            name: "py-try-except",
            path: "pkg/parse.py",
            source: "def parse(text):\n    try:\n        return int(text)\n    except ValueError as error:\n        return error\n",
            probe: "text",
            symbol: "text",
            block: BlockKind::Function,
            block_name: "parse",
            language: "python",
        },
        EvalCase {
            name: "py-while-loop",
            path: "pkg/countdown.py",
            source: "def countdown(start):\n    value = start\n    while value > 0:\n        value -= 1\n    return value\n",
            probe: "start",
            symbol: "start",
            block: BlockKind::Function,
            block_name: "countdown",
            language: "python",
        },
        EvalCase {
            name: "py-callback",
            path: "pkg/apply.py",
            source: "def apply(callback, value):\n    return callback(value)\n",
            probe: "callback",
            symbol: "callback",
            block: BlockKind::Function,
            block_name: "apply",
            language: "python",
        },
        EvalCase {
            name: "py-nested-function",
            path: "pkg/nested.py",
            source: "def outer(seed):\n    def inner(step):\n        return seed + step\n    return inner(1)\n",
            probe: "step",
            symbol: "step",
            block: BlockKind::Function,
            block_name: "inner",
            language: "python",
        },
        EvalCase {
            name: "rs-add-return",
            path: "src/add.rs",
            source: "fn add(left_operand: i32, right_operand: i32) -> i32 {\n    left_operand + right_operand\n}\n",
            probe: "left_operand",
            symbol: "left_operand",
            block: BlockKind::Function,
            block_name: "add",
            language: "rust",
        },
        EvalCase {
            name: "rs-guard-branch",
            path: "src/guard.rs",
            source: "fn is_ready(flag_value: bool) -> bool {\n    if flag_value {\n        return true;\n    }\n    false\n}\n",
            probe: "flag_value",
            symbol: "flag_value",
            block: BlockKind::Function,
            block_name: "is_ready",
            language: "rust",
        },
        EvalCase {
            name: "rs-loop-total",
            path: "src/total.rs",
            source: "fn total(items: &[i32]) -> i32 {\n    let mut result = 0;\n    for item in items {\n        result += item;\n    }\n    result\n}\n",
            probe: "items",
            symbol: "items",
            block: BlockKind::Function,
            block_name: "total",
            language: "rust",
        },
        EvalCase {
            name: "rs-impl-method",
            path: "src/point.rs",
            source: "struct Point {\n    x: i32,\n}\n\nimpl Point {\n    fn shift(&self, amount: i32) -> i32 {\n        self.x + amount\n    }\n}\n",
            probe: "amount",
            symbol: "amount",
            block: BlockKind::Method,
            block_name: "shift",
            language: "rust",
        },
        EvalCase {
            name: "rs-match",
            path: "src/kind.rs",
            source: "fn kind(code: i32) -> &'static str {\n    match code {\n        1 => \"one\",\n        _ => \"other\",\n    }\n}\n",
            probe: "code",
            symbol: "code",
            block: BlockKind::Function,
            block_name: "kind",
            language: "rust",
        },
        EvalCase {
            name: "rs-option",
            path: "src/make.rs",
            source: "fn make(value: i32) -> Option<i32> {\n    if value > 0 {\n        Some(value)\n    } else {\n        None\n    }\n}\n",
            probe: "value",
            symbol: "value",
            block: BlockKind::Function,
            block_name: "make",
            language: "rust",
        },
        EvalCase {
            name: "rs-result",
            path: "src/parse.rs",
            source: "fn parse(text: &str) -> Result<i32, std::num::ParseIntError> {\n    text.parse::<i32>()\n}\n",
            probe: "text",
            symbol: "text",
            block: BlockKind::Function,
            block_name: "parse",
            language: "rust",
        },
        EvalCase {
            name: "rs-trait-method",
            path: "src/describe.rs",
            source: "trait Describe {\n    fn describe(&self, prefix: &str) -> String;\n}\n",
            probe: "prefix",
            symbol: "prefix",
            block: BlockKind::Method,
            block_name: "describe",
            language: "rust",
        },
        EvalCase {
            name: "rs-closure",
            path: "src/map.rs",
            source: "fn map(values: Vec<i32>) -> Vec<i32> {\n    values.into_iter().map(|value| value * 2).collect()\n}\n",
            probe: "values",
            symbol: "values",
            block: BlockKind::Function,
            block_name: "map",
            language: "rust",
        },
        EvalCase {
            name: "rs-while-loop",
            path: "src/countdown.rs",
            source: "fn countdown(start: i32) -> i32 {\n    let mut value = start;\n    while value > 0 {\n        value -= 1;\n    }\n    value\n}\n",
            probe: "start",
            symbol: "start",
            block: BlockKind::Function,
            block_name: "countdown",
            language: "rust",
        },
        EvalCase {
            name: "ts-add-return",
            path: "src/add.ts",
            source: "function add(leftOperand: number, rightOperand: number): number {\n  return leftOperand + rightOperand;\n}\n",
            probe: "leftOperand",
            symbol: "leftOperand",
            block: BlockKind::Function,
            block_name: "add",
            language: "typescript",
        },
        EvalCase {
            name: "ts-interface-parameter",
            path: "src/label.ts",
            source: "interface RecordValue {\n  title: string;\n}\n\nfunction label(record: RecordValue): string {\n  return record.title;\n}\n",
            probe: "record",
            symbol: "record",
            block: BlockKind::Function,
            block_name: "label",
            language: "typescript",
        },
        EvalCase {
            name: "ts-enum-parameter",
            path: "src/kind.ts",
            source: "enum Kind {\n  One,\n  Other,\n}\n\nfunction kind(code: Kind): string {\n  return code === Kind.One ? 'one' : 'other';\n}\n",
            probe: "code",
            symbol: "code",
            block: BlockKind::Function,
            block_name: "kind",
            language: "typescript",
        },
        EvalCase {
            name: "ts-class-method",
            path: "src/counter.ts",
            source: "class Counter {\n  constructor(private start: number) {}\n\n  step(amount: number): number {\n    return this.start + amount;\n  }\n}\n",
            probe: "amount",
            symbol: "amount",
            block: BlockKind::Method,
            block_name: "step",
            language: "typescript",
        },
        EvalCase {
            name: "ts-generic-parameter",
            path: "src/first.ts",
            source: "function first<T>(values: T[]): T | undefined {\n  return values[0];\n}\n",
            probe: "values",
            symbol: "values",
            block: BlockKind::Function,
            block_name: "first",
            language: "typescript",
        },
        EvalCase {
            name: "ts-async-function",
            path: "src/load.ts",
            source: "async function load(url: string): Promise<string> {\n  return url;\n}\n",
            probe: "url",
            symbol: "url",
            block: BlockKind::Function,
            block_name: "load",
            language: "typescript",
        },
        EvalCase {
            name: "tsx-component-prop",
            path: "src/Hello.tsx",
            source: "export function Hello(props: { name: string }) {\n  return <span>{props.name}</span>;\n}\n",
            probe: "props",
            symbol: "props",
            block: BlockKind::Function,
            block_name: "Hello",
            language: "tsx",
        },
        EvalCase {
            name: "tsx-conditional",
            path: "src/Badge.tsx",
            source: "export function Badge(props: { active: boolean }) {\n  return <b>{props.active ? 'on' : 'off'}</b>;\n}\n",
            probe: "props",
            symbol: "props",
            block: BlockKind::Function,
            block_name: "Badge",
            language: "tsx",
        },
        EvalCase {
            name: "tsx-list",
            path: "src/List.tsx",
            source: "export function List(props: { items: string[] }) {\n  return <ul>{props.items.map((item) => <li key={item}>{item}</li>)}</ul>;\n}\n",
            probe: "props",
            symbol: "props",
            block: BlockKind::Function,
            block_name: "List",
            language: "tsx",
        },
        EvalCase {
            name: "tsx-fragment",
            path: "src/Pair.tsx",
            source: "export function Pair(props: { left: string; right: string }) {\n  return <><span>{props.left}</span><span>{props.right}</span></>;\n}\n",
            probe: "props",
            symbol: "props",
            block: BlockKind::Function,
            block_name: "Pair",
            language: "tsx",
        },
        EvalCase {
            name: "tsx-handler",
            path: "src/Button.tsx",
            source: "export function Button(props: { onPress: () => void }) {\n  return <button onClick={props.onPress}>go</button>;\n}\n",
            probe: "props",
            symbol: "props",
            block: BlockKind::Function,
            block_name: "Button",
            language: "tsx",
        },
        EvalCase {
            name: "js-return-object",
            path: "src/build.js",
            source: "function build(name) {
  return { name };
}
",
            probe: "name",
            symbol: "name",
            block: BlockKind::Function,
            block_name: "build",
            language: "javascript",
        },
        EvalCase {
            name: "js-array-index",
            path: "src/first.js",
            source: "function first(values) {
  return values[0];
}
",
            probe: "values",
            symbol: "values",
            block: BlockKind::Function,
            block_name: "first",
            language: "javascript",
        },
        EvalCase {
            name: "py-dict-lookup",
            path: "pkg/lookup.py",
            source: "def lookup(table, key):
    return table.get(key)
",
            probe: "table",
            symbol: "table",
            block: BlockKind::Function,
            block_name: "lookup",
            language: "python",
        },
        EvalCase {
            name: "py-generator",
            path: "pkg/countdown.py",
            source: "def countdown(start):
    while start > 0:
        yield start
        start -= 1
",
            probe: "start",
            symbol: "start",
            block: BlockKind::Function,
            block_name: "countdown",
            language: "python",
        },
        EvalCase {
            name: "rs-slice",
            path: "src/first.rs",
            source: "fn first(values: &[i32]) -> Option<i32> {
    values.first().copied()
}
",
            probe: "values",
            symbol: "values",
            block: BlockKind::Function,
            block_name: "first",
            language: "rust",
        },
        EvalCase {
            name: "rs-struct-literal",
            path: "src/point.rs",
            source: "fn point(x: i32) -> Point {
    Point { x }
}
",
            probe: "x",
            symbol: "x",
            block: BlockKind::Function,
            block_name: "point",
            language: "rust",
        },
        EvalCase {
            name: "ts-union-parameter",
            path: "src/format.ts",
            source: "function format(value: string | number): string {
  return String(value);
}
",
            probe: "value",
            symbol: "value",
            block: BlockKind::Function,
            block_name: "format",
            language: "typescript",
        },
        EvalCase {
            name: "tsx-map-component",
            path: "src/Tags.tsx",
            source: "export function Tags(props: { tags: string[] }) {
  return <div>{props.tags.map((tag) => <span key={tag}>{tag}</span>)}</div>;
}
",
            probe: "props",
            symbol: "props",
            block: BlockKind::Function,
            block_name: "Tags",
            language: "tsx",
        },
        EvalCase {
            name: "tsx-children",
            path: "src/Wrapper.tsx",
            source: "export function Wrapper(props: { children: string }) {
  return <section>{props.children}</section>;
}
",
            probe: "props",
            symbol: "props",
            block: BlockKind::Function,
            block_name: "Wrapper",
            language: "tsx",
        },
    ];

    let mut checks = 0usize;
    for case in &cases {
        let mut engine = engine(case);
        let source = case.source;
        let mut verify = |condition: bool, label: &str| {
            assert!(condition, "{}: {}", case.name, label);
            checks += 1;
        };

        let token = engine
            .inspect(target(case, Scale::Token))
            .unwrap_or_else(|error| panic!("{}: {error}", case.name));
        let span = &token.primary;
        verify(
            &source[span.start_byte..span.end_byte] == case.probe,
            "token span points at the selected identifier",
        );
        verify(
            token
                .symbol
                .as_ref()
                .is_some_and(|symbol| symbol.name == case.symbol && symbol.resolved),
            "declaration has one resolved symbol with the expected name",
        );

        let line = engine
            .inspect(target(case, Scale::Line))
            .unwrap_or_else(|error| panic!("{}: {error}", case.name));
        verify(
            line.scale == Scale::Line
                && line.status == AnchorStatus::Complete
                && line.primary.start_line == span.start_line,
            "line anchor is complete and on the selected physical line",
        );

        let block = engine
            .inspect(target(case, Scale::Block))
            .unwrap_or_else(|error| panic!("{}: {error}", case.name));
        verify(
            block.scale == Scale::Block
                && block.primary.start_byte <= span.start_byte
                && block.primary.end_byte >= span.end_byte,
            "block anchor encloses the selected token",
        );
        let explanation = engine
            .explain(ExplainRequest {
                anchor: block.clone(),
                depth: 1,
                language: Some("en".into()),
            })
            .unwrap_or_else(|error| panic!("{}: {error}", case.name));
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
        let kind_label = match case.block {
            BlockKind::Function => "function",
            BlockKind::Method => "method",
            BlockKind::Closure => "closure",
            _ => "",
        };
        let expected_name = case.block_name.to_lowercase();
        if !(narrative.contains(&expected_name) && narrative.contains(kind_label)) {
            eprintln!("{} narrative: {narrative}", case.name);
        }
        verify(
            narrative.contains(&expected_name) && narrative.contains(kind_label),
            "block explanation names the expected declaration and kind",
        );
        verify(
            explanation.limitations.iter().all(|line| !line.is_empty())
                && !explanation.summary.is_empty(),
            "block explanation is non-empty and keeps disclosed limits",
        );

        let projection = engine
            .project(ProjectRequest {
                anchor: token.clone(),
                target: Scale::Line,
                limit: Some(40),
            })
            .unwrap_or_else(|error| panic!("{}: {error}", case.name));
        verify(
            !projection.anchors.is_empty() && projection.note.contains("bounded"),
            "projection returns objects and discloses its bound",
        );

        let partial = engine
            .inspect(TargetRequest {
                path: case.path.to_owned(),
                scale: Some(Scale::Line),
                line: Some(9_999),
                column: None,
                end_line: None,
                end_column: None,
                unit: None,
                token_id: None,
                block_id: None,
            })
            .unwrap_or_else(|error| panic!("{}: {error}", case.name));
        verify(
            partial.status == AnchorStatus::Partial
                && partial.token_id.is_none()
                && partial
                    .notes
                    .iter()
                    .any(|note| note.contains("not observed")),
            "unobserved lines are partial and invent no token",
        );

        let capabilities = engine
            .capabilities(glyphibe_learning::CapabilityRequest {
                path: case.path.to_owned(),
            })
            .unwrap_or_else(|error| panic!("{}: {error}", case.name));
        verify(
            capabilities.language == case.language && capabilities.token && capabilities.line,
            "language capabilities are declared for the fixture",
        );
    }

    assert!(
        checks >= 250,
        "expected at least 250 evaluated checks, got {checks}"
    );
    eprintln!(
        "authored semantic eval: {} fixtures, {} checks",
        cases.len(),
        checks
    );
}
