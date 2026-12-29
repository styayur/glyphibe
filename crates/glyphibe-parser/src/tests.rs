// SPDX-License-Identifier: MPL-2.0
use super::*;
use glyphibe_core::EvidenceKind;
fn tempdir() -> std::io::Result<tempfile::TempDir> {
    tempfile::tempdir_in(std::env::temp_dir().canonicalize()?)
}

fn fixture(language: &str) -> Graph {
    analyze(
        &Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../tests/fixtures")
            .join(language),
        &AnalyzeOptions::default(),
    )
    .unwrap()
}
fn pairs(graph: &Graph) -> BTreeSet<(String, String)> {
    graph
        .edges
        .iter()
        .filter(|e| e.relation == Relation::Calls && !e.stale)
        .map(|e| {
            (
                graph.nodes[&e.source].label.clone(),
                graph.nodes[&e.target].label.clone(),
            )
        })
        .collect()
}
fn expected(language: &str) -> BTreeSet<(String, String)> {
    serde_json::from_str(
        &fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../tests/fixtures")
                .join(language)
                .join("calls.expected.json"),
        )
        .unwrap(),
    )
    .unwrap()
}
fn write(root: &Path, name: &str, source: &str) {
    fs::write(root.join(name), source).unwrap();
}

#[test]
fn learning_flow_is_lazy_and_reuses_the_cached_tree() {
    let source = "def target(flag):\n    if flag:\n        return 1\n    return 0\n";
    let files = vec![SourceFile {
        path: "src/main.py".into(),
        source: source.into(),
        crate_root: None,
    }];
    let (_, resolver) =
        analyze_sources_with_resolver("acme/lazy", "rev-lazy", &files, &AnalyzeOptions::default())
            .unwrap();
    let snapshot =
        glyphibe_core::SourceSnapshot::new("acme/lazy", "rev-lazy", "src/main.py", source);
    let file = parse_learning_file_with(
        "acme/lazy",
        "rev-lazy",
        "src/main.py",
        source,
        &resolver,
        Some(snapshot.clone()),
        LearningOptions {
            include_control_flow: false,
        },
    )
    .unwrap();
    assert!(file.control_flow.is_empty());
    let flow = parse_learning_flow(
        "acme/lazy",
        "rev-lazy",
        "src/main.py",
        source,
        &resolver,
        Some(snapshot),
    )
    .unwrap();
    assert!(!flow.is_empty());
}

#[test]
fn annotated_python_calls_classes_blocks_and_uncertainty() {
    let g = fixture("python");
    g.validate().unwrap();
    assert_eq!(pairs(&g), expected("python"));
    assert!(
        g.nodes
            .values()
            .any(|n| n.kind == NodeKind::Class && n.label == "Counter")
    );
    assert!(g.nodes.values().any(|n| n.kind == NodeKind::Block));
    assert!(g.nodes.values().any(|n| n.level == 6));
    assert!(
        g.diagnostics
            .iter()
            .any(|d| d.code == "unresolved_call" && d.message.contains("callback"))
    );
    assert!(
        g.edges
            .iter()
            .filter(|e| e.relation == Relation::Calls)
            .all(|e| e.evidence.kind == EvidenceKind::Inferred)
    );
}
#[test]
fn annotated_rust_import_alias_call() {
    let g = fixture("rust");
    assert_eq!(pairs(&g), expected("rust"));
    assert!(g.edges.iter().any(|e| e.relation == Relation::Imports));
}
#[test]
fn annotated_javascript_arrow_and_alias() {
    let g = fixture("javascript");
    assert_eq!(pairs(&g), expected("javascript"));
    assert!(
        g.nodes
            .values()
            .any(|n| n.label == "calculate" && n.kind == NodeKind::Function)
    );
}
#[test]
fn annotated_typescript_tsx_cross_file() {
    let g = fixture("typescript");
    assert_eq!(pairs(&g), expected("typescript"));
    assert!(
        g.nodes
            .values()
            .any(|n| n.language.as_deref() == Some("tsx"))
    );
    assert!(
        g.nodes
            .values()
            .find(|n| n.label == "calculate")
            .unwrap()
            .tags
            .iter()
            .any(|t| t.starts_with("input:"))
    );
}
#[test]
fn no_global_name_guess_or_parameter_shadow_edge() {
    let dir = tempdir().unwrap();
    write(dir.path(), "a.py", "def target():\n    return 1\n");
    write(
        dir.path(),
        "b.py",
        "def caller(target):\n    return target()\n\ndef unknown():\n    return target()\n",
    );
    let g = analyze(dir.path(), &AnalyzeOptions::default()).unwrap();
    assert!(pairs(&g).is_empty());
    assert_eq!(
        g.diagnostics
            .iter()
            .filter(|d| d.code == "unresolved_call")
            .count(),
        2
    );
}
#[test]
fn local_assignment_shadows_import_and_dynamic_member_is_unresolved() {
    let dir = tempdir().unwrap();
    write(dir.path(), "a.py", "def target():\n    return 1\n");
    write(
        dir.path(),
        "b.py",
        "from a import target\ndef caller(obj):\n    target = obj\n    return target() + obj.target()\n",
    );
    let g = analyze(dir.path(), &AnalyzeOptions::default()).unwrap();
    assert!(pairs(&g).is_empty());
}
#[test]
fn cache_invalidation_move_and_rebuild_calls() {
    let dir = tempdir().unwrap();
    let cache = tempdir().unwrap();
    let options = AnalyzeOptions {
        cache: Some(cache.path().join("index.sqlite")),
        ..Default::default()
    };
    write(dir.path(), "a.py", "def target():\n    return 7\n");
    write(
        dir.path(),
        "main.py",
        "from a import target\ndef caller():\n    return target()\n",
    );
    let first = analyze(dir.path(), &options).unwrap();
    let target = first
        .nodes
        .values()
        .find(|n| n.label == "target")
        .unwrap()
        .id
        .clone();
    let second = analyze(dir.path(), &options).unwrap();
    assert_eq!(second.stats.cached_files, 2);
    assert_eq!(second.stats.parsed_files, 0);
    assert_eq!(pairs(&first), pairs(&second));
    fs::rename(dir.path().join("a.py"), dir.path().join("renamed.py")).unwrap();
    let moved = analyze(dir.path(), &options).unwrap();
    assert!(
        moved
            .nodes
            .get(&target)
            .is_some_and(|n| n.source.as_ref().unwrap().path == "renamed.py")
    );
    assert!(pairs(&moved).is_empty());
    assert!(
        moved
            .edges
            .iter()
            .any(|e| e.relation == Relation::Calls && e.stale)
    );
    write(
        dir.path(),
        "main.py",
        "from renamed import target\ndef caller():\n    return target()\n",
    );
    let updated = analyze(dir.path(), &options).unwrap();
    assert_eq!(updated.stats.parsed_files, 1);
    assert_eq!(pairs(&updated), pairs(&first));
}
#[test]
fn function_rename_preserves_unique_body_identity() {
    let dir = tempdir().unwrap();
    let cache = tempdir().unwrap();
    let options = AnalyzeOptions {
        cache: Some(cache.path().join("index.sqlite")),
        ..Default::default()
    };
    write(dir.path(), "a.py", "def original():\n    return 713\n");
    let a = analyze(dir.path(), &options).unwrap();
    let id = a
        .nodes
        .values()
        .find(|n| n.label == "original")
        .unwrap()
        .id
        .clone();
    write(dir.path(), "a.py", "def renamed():\n    return 713\n");
    let b = analyze(dir.path(), &options).unwrap();
    assert_eq!(b.nodes[&id].label, "renamed");
}
#[test]
fn malformed_binary_oversized_ignored_and_empty() {
    let dir = tempdir().unwrap();
    let empty = analyze(dir.path(), &AnalyzeOptions::default()).unwrap();
    assert!(empty.nodes.is_empty());
    write(dir.path(), "broken.py", "def broken(:\n    nope(\n");
    write(dir.path(), ".gitignore", "ignored.py\n");
    write(dir.path(), "ignored.py", "def hidden(): pass\n");
    fs::write(dir.path().join("binary.rs"), [0xff, 0xfe]).unwrap();
    let g = analyze(dir.path(), &AnalyzeOptions::default()).unwrap();
    assert_eq!(g.stats.discovered_files, 2);
    assert!(g.diagnostics.iter().any(|d| d.code == "syntax_error"));
    assert!(g.diagnostics.iter().any(|d| d.code == "invalid_utf8"));
    let bounded = analyze(
        dir.path(),
        &AnalyzeOptions {
            max_file_bytes: 4,
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(bounded.stats.skipped_files, 2);
}
#[test]
fn cancellation_limits_and_cache_pollution_rejected() {
    let dir = tempdir().unwrap();
    write(dir.path(), "a.py", "pass");
    assert!(
        analyze(
            dir.path(),
            &AnalyzeOptions {
                cancel: Some(Arc::new(AtomicBool::new(true))),
                ..Default::default()
            }
        )
        .is_err()
    );
    assert!(
        analyze(
            dir.path(),
            &AnalyzeOptions {
                cache: Some(dir.path().join("polluting.sqlite")),
                ..Default::default()
            }
        )
        .is_err()
    );
    assert!(
        analyze(
            dir.path(),
            &AnalyzeOptions {
                max_files: 0,
                ..Default::default()
            }
        )
        .is_err()
    );
}
#[test]
fn progress_is_real_and_never_reparses_for_queries() {
    let dir = tempdir().unwrap();
    write(dir.path(), "a.py", "def f():\n    return 1\n");
    let events = Arc::new(std::sync::Mutex::new(vec![]));
    let output = events.clone();
    let options = AnalyzeOptions {
        progress: Some(Arc::new(move |event| output.lock().unwrap().push(event))),
        ..Default::default()
    };
    let g = analyze(dir.path(), &options).unwrap();
    let events = events.lock().unwrap();
    assert_eq!(events[0].phase, "discovered");
    assert_eq!(events.last().unwrap().completed, 1);
    assert_eq!(g.stats.parsed_files, 1);
}

#[test]
fn cumulative_and_extraction_memory_budgets_fail_explicitly() {
    let dir = tempdir().unwrap();
    write(dir.path(), "a.py", "def a():\n    return 1\n");
    write(dir.path(), "b.py", "def b():\n    return 2\n");
    let error = analyze(
        dir.path(),
        &AnalyzeOptions {
            max_total_bytes: 30,
            ..Default::default()
        },
    )
    .unwrap_err();
    assert!(error.to_string().contains("cumulative"));
    let error = analyze(
        dir.path(),
        &AnalyzeOptions {
            max_graph_nodes: 2,
            ..Default::default()
        },
    )
    .unwrap_err();
    assert!(error.to_string().contains("budget"));
}

#[test]
fn fingerprints_preserve_literal_whitespace_but_ignore_formatting() {
    let a = parse_source(
        "a.py",
        "def a():\n    return 'a b'\n",
        &AnalyzeOptions::default(),
    )
    .unwrap();
    let b = parse_source(
        "a.py",
        "def b():\n    return 'ab'\n",
        &AnalyzeOptions::default(),
    )
    .unwrap();
    let c = parse_source(
        "a.py",
        "def c():\n    return    'a b'   \n",
        &AnalyzeOptions::default(),
    )
    .unwrap();
    assert_ne!(a.facts[0].body, b.facts[0].body);
    assert_eq!(a.facts[0].body, c.facts[0].body);
}

#[test]
fn deeply_nested_malformed_source_uses_iterative_traversal() {
    let source = format!(
        "def nested():\n    return {}1{}\n",
        "(".repeat(1_000),
        ")".repeat(999)
    );
    let result = parse_source("deep.py", &source, &AnalyzeOptions::default());
    assert!(
        result.is_err()
            || result
                .unwrap()
                .diagnostics
                .iter()
                .any(|d| d.code == "syntax_error")
    );
}

#[test]
fn cyclic_imports_remain_real_edges() {
    let dir = tempdir().unwrap();
    write(dir.path(), "a.py", "import b\ndef a(): return 1\n");
    write(dir.path(), "b.py", "import a\ndef b(): return 2\n");
    let g = analyze(dir.path(), &AnalyzeOptions::default()).unwrap();
    assert_eq!(
        g.edges
            .iter()
            .filter(|e| e.relation == Relation::Imports)
            .count(),
        2
    );
}

#[test]
fn class_members_do_not_become_bare_lexical_bindings() {
    let dir = tempdir().unwrap();
    write(
        dir.path(),
        "a.py",
        "class Counter:\n    def value(self): return 1\n    def bad(self): return value()\n    def good(self): return self.value()\n",
    );
    let g = analyze(dir.path(), &AnalyzeOptions::default()).unwrap();
    assert_eq!(pairs(&g), BTreeSet::from([("good".into(), "value".into())]));
}

#[test]
fn javascript_import_requires_export_and_python_attributes_are_not_global_references() {
    let dir = tempdir().unwrap();
    write(dir.path(), "helper.js", "function hidden() { return 1; }\n");
    write(
        dir.path(),
        "main.js",
        "import {hidden} from './helper';\nfunction caller() { return hidden(); }\n",
    );
    let g = analyze(dir.path(), &AnalyzeOptions::default()).unwrap();
    assert!(pairs(&g).is_empty());
    let python = tempdir().unwrap();
    write(
        python.path(),
        "a.py",
        "def target(): return 1\ndef caller(obj): return obj.target()\n",
    );
    let g = analyze(python.path(), &AnalyzeOptions::default()).unwrap();
    let caller = g.nodes.values().find(|n| n.label == "caller").unwrap();
    let target = g.nodes.values().find(|n| n.label == "target").unwrap();
    assert!(
        !g.edges
            .iter()
            .any(|e| e.source == caller.id && e.target == target.id && e.relation.is_dependency())
    );
}

#[test]
fn explicit_rust_trait_and_typescript_interface_implementations() {
    let dir = tempdir().unwrap();
    write(
        dir.path(),
        "lib.rs",
        "pub trait Value { fn value(&self)->i32; }\npub struct Counter;\nimpl Value for Counter {fn value(&self)->i32 {2}}\n",
    );
    let g = analyze(dir.path(), &AnalyzeOptions::default()).unwrap();
    let implementations: Vec<_> = g
        .edges
        .iter()
        .filter(|e| e.relation == Relation::Implements)
        .collect();
    assert_eq!(implementations.len(), 1);
    assert_eq!(g.nodes[&implementations[0].source].label, "Counter");
    assert_eq!(g.nodes[&implementations[0].target].label, "Value");
    assert_eq!(implementations[0].evidence.kind, EvidenceKind::Observed);
    let ts = tempdir().unwrap();
    write(
        ts.path(),
        "types.ts",
        "interface Value { value():number; }\nclass Base {}\nclass Counter extends Base implements Value {value():number{return 2;}}\n",
    );
    let g = analyze(ts.path(), &AnalyzeOptions::default()).unwrap();
    assert!(g.edges.iter().any(|e| e.relation == Relation::Implements
        && g.nodes[&e.source].label == "Counter"
        && g.nodes[&e.target].label == "Value"));
    assert!(g.edges.iter().any(|e| e.relation == Relation::References
        && g.nodes[&e.source].label == "Counter"
        && g.nodes[&e.target].label == "Base"));
}

#[test]
fn python_base_class_is_evidence_and_dynamic_base_is_unresolved() {
    let dir = tempdir().unwrap();
    write(
        dir.path(),
        "a.py",
        "class Base: pass\nclass Child(Base): pass\nclass Dynamic(factory()): pass\n",
    );
    let g = analyze(dir.path(), &AnalyzeOptions::default()).unwrap();
    assert!(g.edges.iter().any(|e| e.relation == Relation::References
        && g.nodes[&e.source].label == "Child"
        && g.nodes[&e.target].label == "Base"));
    assert!(
        g.diagnostics
            .iter()
            .any(|d| d.code == "unresolved_type_relation")
    );
}

#[test]
fn nested_rust_module_paths_do_not_resolve_to_sibling_files() {
    let dir = tempdir().unwrap();
    fs::create_dir(dir.path().join("outer")).unwrap();
    write(dir.path(), "lib.rs", "mod outer;\n");
    write(
        dir.path(),
        "outer.rs",
        "mod child;\nfn caller()->i32 {child::target()}\n",
    );
    write(dir.path(), "outer/child.rs", "pub fn target()->i32 {1}\n");
    write(dir.path(), "child.rs", "pub fn unrelated()->i32 {9}\n");
    let g = analyze(dir.path(), &AnalyzeOptions::default()).unwrap();
    assert_eq!(
        pairs(&g),
        BTreeSet::from([("caller".into(), "target".into())])
    );
}

#[test]
fn rust_crate_paths_are_bound_to_nearest_package_in_workspace() {
    let dir = tempdir().unwrap();
    for package in ["one", "two"] {
        let root = dir.path().join("crates").join(package);
        fs::create_dir_all(root.join("src")).unwrap();
        fs::write(
            root.join("Cargo.toml"),
            format!("[package]\nname='{package}'\nversion='0.1.0'\n"),
        )
        .unwrap();
        fs::write(
            root.join("src/helper.rs"),
            format!("pub fn {package}()->i32{{1}}\n"),
        )
        .unwrap();
        fs::write(
            root.join("src/lib.rs"),
            format!("mod helper;\nfn caller_{package}()->i32{{crate::helper::{package}()}}\n"),
        )
        .unwrap();
    }
    let g = analyze(dir.path(), &AnalyzeOptions::default()).unwrap();
    assert_eq!(
        pairs(&g),
        BTreeSet::from([
            ("caller_one".into(), "one".into()),
            ("caller_two".into(), "two".into())
        ])
    );
}

#[test]
fn imported_typescript_implements_and_javascript_base_relations() {
    let dir = tempdir().unwrap();
    write(
        dir.path(),
        "types.ts",
        "export interface Value {value():number;}\n",
    );
    write(
        dir.path(),
        "main.ts",
        "import {Value as Contract} from './types';\nexport class Counter implements Contract {value():number{return 2;}}\n",
    );
    let g = analyze(dir.path(), &AnalyzeOptions::default()).unwrap();
    assert!(
        g.edges
            .iter()
            .any(|e| e.relation == Relation::Implements && g.nodes[&e.target].label == "Value")
    );
    let js = tempdir().unwrap();
    write(
        js.path(),
        "main.js",
        "class Base {}\nclass Child extends Base {}\n",
    );
    let g = analyze(js.path(), &AnalyzeOptions::default()).unwrap();
    assert!(g.edges.iter().any(|e| e.relation == Relation::References
        && g.nodes[&e.source].label == "Child"
        && g.nodes[&e.target].label == "Base"));
}

#[test]
fn bounded_reader_never_reads_past_limit_plus_one_and_supports_cancellation() {
    use std::io::{Cursor, Read};
    let mut input = Cursor::new(vec![b'x'; 100_000]);
    assert!(bounded_read(&mut input, 19, &AnalyzeOptions::default()).is_err());
    assert_eq!(input.position(), 20);
    let mut input = Cursor::new(vec![b'x'; 100_000]);
    let options = AnalyzeOptions {
        cancel: Some(Arc::new(AtomicBool::new(true))),
        ..Default::default()
    };
    assert!(bounded_read(&mut input, 100, &options).is_err());
    assert_eq!(input.position(), 0);
    assert_eq!(
        bounded_read(Cursor::new(b"abc"), 3, &AnalyzeOptions::default()).unwrap(),
        b"abc"
    );
    let mut buffer = [0u8; 1];
    assert_eq!(input.read(&mut buffer).unwrap(), 1);
}

#[test]
fn nested_declarations_fail_explicitly_at_scope_budget() {
    let mut source = String::new();
    for i in 0..260 {
        source.push_str(&format!("function f{i}() {{\n"));
    }
    source.push_str("return 1;\n");
    source.push_str(&"}\n".repeat(260));
    let error = parse_source("nested.js", &source, &AnalyzeOptions::default())
        .err()
        .expect("nested declaration scope must be bounded");
    assert!(error.to_string().contains("scope safety budget"));
}

#[test]
fn loop_inputs_are_only_extracted_from_real_for_loop_syntax() {
    let options = AnalyzeOptions::default();
    let cases = [
        (
            "main.py",
            "def sample(items):\n    x = 1\n    for item in items:\n        x = x + 1\n    return x\n",
            "for_statement",
        ),
        (
            "lib.rs",
            "fn sample(items: &[i32]) { let x = 1; for item in items { let y = x + 1; } }",
            "for_expression",
        ),
        (
            "main.js",
            "function sample(items) { const x = 1; for (const item of items) { const y = x + 1; } }",
            "for_in_statement",
        ),
        (
            "main.ts",
            "function sample(items: number[]) { const x = 1; for (const item of items) { const y = x + 1; } }",
            "for_in_statement",
        ),
    ];
    for (path, source, syntax) in cases {
        let parsed = parse_source(path, source, &options).unwrap();
        assert!(parsed.diagnostics.is_empty());
        let loops: Vec<_> = parsed
            .facts
            .iter()
            .filter(|f| f.tags.contains(&format!("syntax:{syntax}")))
            .collect();
        assert_eq!(loops.len(), 1, "{path}");
        assert_eq!(loops[0].kind, "block");
        assert!(loops[0].tags.iter().any(|tag| tag == "iterator:items"));
        for fact in &parsed.facts {
            if fact.tags.iter().any(|tag| tag.starts_with("iterator:")) {
                assert!(
                    fact.tags.contains(&format!("syntax:{syntax}")),
                    "non-loop must not acquire iterator meaning: {}",
                    fact.summary
                );
            }
        }
        assert!(
            parsed
                .facts
                .iter()
                .any(|f| f.tags.iter().any(|tag| tag == "binding:x")
                    && f.tags.iter().any(|tag| tag == "value:1"))
        );
    }
    let parsed = parse_source("main.js", "for (const key in obj) { key; }", &options).unwrap();
    assert!(
        parsed
            .facts
            .iter()
            .any(|fact| fact.kind == "block" && fact.tags.contains(&"iterator:obj".into()))
    );
}

#[test]
fn python_receiver_inference_requires_bound_first_parameter_without_rebinding() {
    let dir = tempdir().unwrap();
    write(
        dir.path(),
        "main.py",
        r#"class Other:
    def value(self): return 1
self = Other()
cls = Other()
class Counter:
    def value(self): return 2
    def instance(self): return self.value()
    def alternate(this): return this.value()
    @classmethod
    def class_call(cls): return cls.value()
    def global_self(this): return self.value()
    def global_cls(this): return cls.value()
    def rebound(self):
        self = Other()
        return self.value()
    def unpacked(self):
        self, other = (Other(), Other())
        return self.value()
    def loop_bound(self, items):
        for self in items:
            self.value()
    def outer(self):
        def inner(self): return self.value()
        return inner
    @staticmethod
    def static_call(self): return self.value()
    def variadic(*self): return self.value()
"#,
    );
    let graph = analyze(dir.path(), &AnalyzeOptions::default()).unwrap();
    let value_calls: BTreeSet<_> = pairs(&graph)
        .into_iter()
        .filter(|(_, target)| target == "value")
        .collect();
    assert_eq!(
        value_calls,
        BTreeSet::from([
            ("instance".into(), "value".into()),
            ("alternate".into(), "value".into()),
            ("class_call".into(), "value".into())
        ])
    );
    assert!(
        graph
            .diagnostics
            .iter()
            .filter(|d| d.code == "unresolved_call"
                && (d.message.contains("self.value") || d.message.contains("cls.value")))
            .count()
            >= 8
    );
}

#[test]
fn javascript_global_self_and_rust_self_namespace_are_not_instance_receivers() {
    let dir = tempdir().unwrap();
    write(
        dir.path(),
        "main.js",
        "const self = { value() { return 1; } }; class Counter { value() { return 2; } valid() { return this.value(); } invalid() { return self.value(); } }",
    );
    let graph = analyze(dir.path(), &AnalyzeOptions::default()).unwrap();
    let value_calls: BTreeSet<_> = pairs(&graph)
        .into_iter()
        .filter(|(_, target)| target == "value")
        .collect();
    assert_eq!(
        value_calls,
        BTreeSet::from([("valid".into(), "value".into())])
    );
    let rust = tempdir().unwrap();
    write(
        rust.path(),
        "lib.rs",
        "fn target()->i32{1}\nstruct Counter;\nimpl Counter {fn target()->i32{2} fn valid()->i32{Self::target()} fn namespace()->i32{self::target()}}\n",
    );
    let graph = analyze(rust.path(), &AnalyzeOptions::default()).unwrap();
    assert!(pairs(&graph).contains(&("valid".into(), "target".into())));
    assert!(
        !graph
            .edges
            .iter()
            .any(|edge| edge.relation == Relation::Calls
                && graph.nodes[&edge.source].label == "namespace"
                && graph.nodes[&edge.target].summary.contains("{2}"))
    );
}

fn spectrum_graph(files: &[(&str, &str)]) -> Graph {
    let sources = files
        .iter()
        .map(|(path, source)| SourceFile {
            path: path.to_string(),
            source: source.to_string(),
            crate_root: None,
        })
        .collect::<Vec<_>>();
    analyze_sources("spectrum", "fixed", &sources, &AnalyzeOptions::default()).unwrap()
}

#[test]
fn named_forwarding_preserves_definition_and_rejects_ambiguity() {
    for ext in ["js", "ts", "tsx"] {
        let entry = format!("entry.{ext}");
        let files = [
            (
                entry.as_str(),
                "import { api as run } from './bridge'; function entry(){return run()} function callback(){return run} function hidden(run){return run()}",
            ),
            ("bridge.ts", "export {real as api} from './impl';"),
            ("impl.ts", "export function real(){return 1}"),
            ("decoy.ts", "export function real(){return 0}"),
        ];
        let graph = spectrum_graph(&files);
        assert_eq!(
            pairs(&graph),
            BTreeSet::from([("entry".into(), "real".into())])
        );
        assert!(
            graph
                .edges
                .iter()
                .any(|e| e.relation == Relation::References
                    && graph.nodes[&e.source].label == "callback"
                    && graph.nodes[&e.target].source.as_ref().unwrap().path == "impl.ts")
        );
        let mut ambiguous = files.to_vec();
        ambiguous.push(("bridge.js", "export function api(){}"));
        let missing = spectrum_graph(&ambiguous);
        assert!(pairs(&missing).is_empty());
        assert!(
            missing
                .diagnostics
                .iter()
                .any(|d| d.code == "unresolved_import")
        );
    }
    for (entry, bridge, leaf, duplicate) in [
        (
            (
                "main.py",
                "from pkg import api as run\ndef entry(): return run()\n",
            ),
            ("pkg/__init__.py", "from .impl import real as api\n"),
            ("pkg/impl.py", "def real(): return 1\n"),
            ("pkg.py", "def api(): return 0\n"),
        ),
        (
            (
                "lib.rs",
                "mod bridge; mod leaf; use crate::bridge::api as run; fn entry(){run()}",
            ),
            ("bridge.rs", "pub use crate::leaf::real as api;"),
            ("leaf.rs", "pub fn real(){}"),
            ("bridge/mod.rs", "pub fn api(){}"),
        ),
    ] {
        assert_eq!(
            pairs(&spectrum_graph(&[entry, bridge, leaf])),
            BTreeSet::from([("entry".into(), "real".into())])
        );
        assert!(pairs(&spectrum_graph(&[entry, bridge, leaf, duplicate])).is_empty());
    }
}

#[test]
fn forwarding_cycles_and_private_bindings_never_invent_calls() {
    let graph = spectrum_graph(&[
        ("a.ts", "export {run} from './b';"),
        ("b.ts", "export {run} from './a';"),
        (
            "main.ts",
            "import * as m from './a'; function entry(k){m.run();m[k]()}",
        ),
        (
            "lib.rs",
            "mod util; use crate::util::run; fn entry(){run()}",
        ),
        ("util.rs", "fn run(){}"),
    ]);
    assert!(pairs(&graph).is_empty());
    assert!(
        graph
            .diagnostics
            .iter()
            .filter(|d| d.code == "unresolved_call")
            .count()
            >= 3
    );
}

#[test]
fn spectrum_preserves_call_direction_sites_and_limits() {
    let files = [
        (
            "entry.py",
            "from middle import step as run\ndef start(): return run()\n",
        ),
        (
            "middle.py",
            "from leaf import read\ndef step(): return read().setting\n",
        ),
        (
            "leaf.py",
            "def read():\n    return 1\ndef unrelated(): return 2\n",
        ),
        ("dynamic.py", "def unknown(obj): return obj.read()\n"),
    ];
    let graph = spectrum_graph(&files);
    let query = |h| graph.spectrum(Some("leaf.py"), Some(2), None, h).unwrap();
    let first = query(1);
    assert!(
        first["coverage"]["limits"]
            .as_array()
            .unwrap()
            .contains(&serde_json::json!("hop_limit"))
    );
    assert_eq!(first["upstream"][0]["from"]["name"], "step");
    assert_eq!(first["upstream"][0]["sites"][0]["use"], "field:setting");
    let full = query(3);
    assert_eq!(full, query(3));
    assert_eq!(full["routes"][0]["chain"][0]["name"], "start");
    assert_eq!(full["routes"][0]["chain"][2]["name"], "read");
    assert_eq!(full["routes"][0]["sites"][0]["start_line"], 2);
    assert_eq!(full["coverage"]["reasons"]["unresolved_call"], 1);
    let patch = "--- a/leaf.py\n+++ b/leaf.py\n@@ -2,2 +2,2 @@\n-private_payload\n+    return 1\n def unrelated(): return 2\n";
    let review = graph.spectrum(None, None, Some(patch), 3).unwrap();
    assert_eq!(
        review["summaries"][0]["definitions"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(review["suggestions"][0]["kind"], "proposed");
    assert!(!review.to_string().contains("private_payload"));
    assert!(!review.to_string().contains("dynamic.py\",\"start_line"));
    assert!(
        spectrum_graph(&files[..2])
            .spectrum(Some("leaf.py"), None, None, 3)
            .is_err()
    );
    let cycle = spectrum_graph(&[
        ("a.py", "from b import b\ndef a(): return b()\n"),
        ("b.py", "from a import a\ndef b(): return a()\n"),
    ]);
    assert!(
        cycle.spectrum(Some("a.py"), Some(2), None, 6).unwrap()["upstream"]
            .as_array()
            .unwrap()
            .len()
            <= 4
    );
}

#[test]
fn spectrum_explains_distinct_operations_and_prefers_the_selected_site() {
    let graph = spectrum_graph(&[
        (
            "main.ts",
            "import { convert } from './lib';\nfunction write(x) { let out; out = convert(x); }\nfunction compute(x) {\n  const first = convert(x);\n  return Math.sign(x) * convert(first);\n}",
        ),
        ("lib.ts", "export function convert(x){return x}"),
    ]);
    let report = |line| graph.spectrum(Some("main.ts"), line, None, 2).unwrap();
    let summary = &report(None)["summaries"][0];
    assert_eq!(
        summary["operation"]["en"],
        "compute multiplies the result of convert by the result of Math.sign."
    );
    assert_eq!(summary["operation"]["site"]["start_line"], 5);
    assert_eq!(
        summary["anotherOperation"]["en"],
        "write stores the result of convert."
    );
    assert_eq!(summary["anotherOperation"]["definition"]["path"], "lib.ts");
    let specific = &report(Some(4))["summaries"][0];
    assert_eq!(specific["operation"]["site"]["start_line"], 4);
    assert_eq!(
        specific["operation"]["en"],
        "compute stores the result of convert."
    );
    assert!(specific.get("anotherOperation").is_none());
}

#[test]
fn spectrum_missing_files_do_not_turn_into_guesses() {
    let files = [
        SourceFile {
            path: "a.py".into(),
            source: "from b import run\ndef first(): return run()\n".into(),
            crate_root: None,
        },
        SourceFile {
            path: "b.py".into(),
            source: "def run(): return 2\n".into(),
            crate_root: None,
        },
    ];
    let g = analyze_sources(
        "budget",
        "fixed",
        &files,
        &AnalyzeOptions {
            max_total_bytes: files[0].source.len() as u64,
            ..Default::default()
        },
    )
    .unwrap();
    let r = g.spectrum(Some("a.py"), None, None, 2).unwrap();
    assert_eq!(r["coverage"]["admitted"], 1);
    assert_eq!(r["coverage"]["omitted"], 1);
    assert_eq!(r["coverage"]["reasons"]["coverage_limit"], 1);
    assert_eq!(r["coverage"]["reasons"]["unresolved_import"], 1);
    assert!(r["relations"].as_array().unwrap().is_empty());
}

#[test]
fn module_callbacks_type_only_imports_and_wildcards() {
    let g = spectrum_graph(&[
        ("api.ts", "export function run(){return 1}"),
        (
            "cb.ts",
            "import { run as cb } from './api'; const callback = cb; const f = cb => cb();",
        ),
        (
            "only.ts",
            "import type { run } from './api'; function f(){return run()}",
        ),
        ("api.py", "def run(): return 1\n"),
        (
            "script.py",
            "from api import run\nfrom plugin import *\ndef caller(): return run()\n",
        ),
    ]);
    assert!(pairs(&g).is_empty());
    assert!(g.edges.iter().any(|e| e.relation == Relation::References
        && g.nodes[&e.source].label == "cb.ts"
        && g.nodes[&e.target].label == "run"));
}

#[test]
fn final_graph_publication_preserves_last_snapshot_on_cancellation_or_invalid_enrichment() {
    let dir = tempdir().unwrap();
    let root = dir.path().join("project");
    fs::create_dir(&root).unwrap();
    let index = dir.path().join("outside.sqlite");
    let cancel = Arc::new(AtomicBool::new(false));
    let options = AnalyzeOptions {
        cache: Some(index.clone()),
        cancel: Some(cancel.clone()),
        ..Default::default()
    };
    write(&root, "test.py", "def before(): return 0\n");
    let first = analyze_and_finish(&root, &options, |graph| {
        graph.diagnostics.push(Diagnostic {
            code: "completed".into(),
            message: "ready".into(),
            path: None,
        });
    })
    .unwrap();
    let read = || {
        IndexStore::open(&index)
            .unwrap()
            .load_graph()
            .unwrap()
            .unwrap()
    };
    let expected = serde_json::to_value(&first).unwrap();
    assert_eq!(serde_json::to_value(read()).unwrap(), expected);
    write(&root, "test.py", "def after(): return 1\n");
    assert!(analyze_and_finish(&root, &options, |_| cancel.store(true, Ordering::SeqCst)).is_err());
    assert_eq!(serde_json::to_value(read()).unwrap(), expected);
    cancel.store(false, Ordering::SeqCst);
    assert!(analyze_and_finish(&root, &options, |g| g.schema_version = 0).is_err());
    assert_eq!(serde_json::to_value(read()).unwrap(), expected);
    let retry = analyze(&root, &options).unwrap();
    assert!(retry.nodes.values().any(|n| n.label == "after"));
    assert_eq!(
        serde_json::to_value(read()).unwrap(),
        serde_json::to_value(retry).unwrap()
    );
}
