// SPDX-License-Identifier: MPL-2.0
//! Bounded, non-executing Tree-sitter analysis. Unresolved calls stay diagnostics.
mod learning_extract;
use anyhow::{Context, Result, bail};
#[cfg(feature = "fs")]
use glyphibe_core::IndexStore;
use glyphibe_core::{
    ChangeStatus, Diagnostic, Evidence, Graph, Node, NodeKind, Plane, Relation, SourceSpan,
    SymbolKind, SymbolRef, fingerprint, stable_id,
};
#[cfg(feature = "fs")]
use ignore::WalkBuilder;
pub use learning_extract::{
    LearningOptions, LearningSyntax, RangeOptions, capabilities as learning_capabilities,
    config_language, parse_learning_file, parse_learning_file_with, parse_learning_flow,
    toml_overview,
};
use serde::{Deserialize, Serialize};
#[cfg(feature = "fs")]
use std::process::Command;
use std::{
    cell::RefCell,
    collections::{BTreeMap, BTreeSet, VecDeque},
    ops::ControlFlow,
    path::{Component, Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};
#[cfg(feature = "fs")]
use std::{fs, time::Instant};
pub use tree_sitter::Node as SyntaxNode;
use tree_sitter::{Language, Node as Syntax, ParseOptions, Parser, Tree};

/// Bumped when extraction changes; part of range-cache identities.
pub const PARSER_VERSION: &str = "parser-14";
#[cfg(feature = "fs")]
const CACHE_VERSION: &str = PARSER_VERSION;
const TREE_CACHE_ENTRIES: usize = 4;
const TREE_CACHE_BYTES: usize = 64 * 1024 * 1024;
const AST_BUDGET: usize = 150_000;
const MAX_SCOPE_BYTES: usize = 16 * 1024;
const MAX_DECLARATION_DEPTH: usize = 256;
// Deeply nested expressions make per-node source positions cost O(depth); the
// walk stops descending rather than turning one hostile line into quadratic work.
const MAX_AST_DEPTH: usize = 1024;

#[derive(Clone)]
pub struct AnalyzeOptions {
    pub cache: Option<PathBuf>,
    pub max_file_bytes: u64,
    pub max_files: usize,
    pub max_total_bytes: u64,
    pub max_graph_nodes: usize,
    pub cancel: Option<Arc<AtomicBool>>,
    pub progress: Option<Arc<dyn Fn(ScanProgress) + Send + Sync>>,
}
#[derive(Clone, Serialize)]
pub struct ScanProgress {
    pub phase: String,
    pub completed: usize,
    pub total: usize,
    pub path: Option<String>,
}
impl Default for AnalyzeOptions {
    fn default() -> Self {
        Self {
            cache: None,
            max_file_bytes: 2 * 1024 * 1024,
            max_files: 20_000,
            max_total_bytes: 256 * 1024 * 1024,
            max_graph_nodes: 250_000,
            cancel: None,
            progress: None,
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
struct Fact {
    key: String,
    label: String,
    kind: String,
    parent: String,
    span: SourceSpan,
    summary: String,
    body: String,
    scope: String,
    tags: Vec<String>,
}
#[derive(Clone, Serialize, Deserialize)]
struct Import {
    module: String,
    bindings: Vec<(String, String)>,
    scope: String,
    span: SourceSpan,
}
#[derive(Clone, Serialize, Deserialize)]
struct Forward {
    public: String,
    local: String,
    module: Option<String>,
}
#[derive(Clone, Serialize, Deserialize)]
struct Call {
    owner: String,
    scope: String,
    spelling: String,
    usage: String,
    span: SourceSpan,
}
#[derive(Clone, Serialize, Deserialize)]
struct Reference {
    owner: String,
    scope: String,
    name: String,
    span: SourceSpan,
}
#[derive(Clone, Serialize, Deserialize)]
struct TypeRelation {
    source_key: String,
    source_name: String,
    target_name: String,
    scope: String,
    span: SourceSpan,
    implements: bool,
}
#[derive(Clone, Serialize, Deserialize)]
struct ParsedFile {
    path: String,
    language: String,
    facts: Vec<Fact>,
    imports: Vec<Import>,
    forwards: Vec<Forward>,
    calls: Vec<Call>,
    references: Vec<Reference>,
    type_relations: Vec<TypeRelation>,
    shadows: BTreeMap<String, BTreeSet<String>>,
    rebindings: BTreeMap<String, BTreeSet<String>>,
    diagnostics: Vec<Diagnostic>,
    file_span: SourceSpan,
    source_hash: String,
    crate_root: Option<String>,
}
#[cfg(feature = "fs")]
fn conventional_crate_root(root: &Path, path: &Path) -> Option<String> {
    for parent in path.parent()?.ancestors() {
        if !parent.starts_with(root) {
            break;
        }
        let manifest = parent.join("Cargo.toml");
        if fs::symlink_metadata(manifest).is_ok_and(|m| m.is_file() && !m.file_type().is_symlink())
        {
            let source = parent.join("src");
            if path.starts_with(&source) {
                return Some(
                    source
                        .strip_prefix(root)
                        .ok()?
                        .to_string_lossy()
                        .replace('\\', "/"),
                );
            }
            return None;
        }
    }
    None
}

fn cancelled(options: &AnalyzeOptions) -> bool {
    options
        .cancel
        .as_ref()
        .is_some_and(|x| x.load(Ordering::Relaxed))
}
#[cfg(feature = "fs")]
fn bounded_read(
    reader: impl std::io::Read,
    limit: u64,
    options: &AnalyzeOptions,
) -> Result<Vec<u8>> {
    use std::io::Read;
    let mut reader = reader.take(limit.saturating_add(1));
    let mut output = vec![];
    let mut buffer = [0u8; 8192];
    loop {
        if cancelled(options) {
            bail!("analysis cancelled");
        }
        let read = reader.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        output.extend_from_slice(&buffer[..read]);
        if output.len() as u64 > limit {
            bail!("source file or cumulative byte budget exceeded while reading");
        }
    }
    Ok(output)
}
fn language(path: &str) -> Option<(&'static str, Language)> {
    match Path::new(path).extension()?.to_str()? {
        "py" => Some(("python", tree_sitter_python::LANGUAGE.into())),
        "rs" => Some(("rust", tree_sitter_rust::LANGUAGE.into())),
        "js" | "mjs" | "cjs" | "jsx" => {
            Some(("javascript", tree_sitter_javascript::LANGUAGE.into()))
        }
        "ts" | "mts" | "cts" => Some((
            "typescript",
            tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into(),
        )),
        "tsx" => Some(("tsx", tree_sitter_typescript::LANGUAGE_TSX.into())),
        _ => None,
    }
}
fn text<'a>(node: Syntax<'_>, source: &'a str) -> &'a str {
    source.get(node.byte_range()).unwrap_or("")
}

struct CachedTree {
    grammar: Language,
    parser_version: &'static str,
    language: String,
    hash: String,
    bytes: usize,
    tree: Tree,
}

thread_local! {
    /// In-process parse reuse. Browser file analysis and learning extraction
    /// otherwise parse the same source twice; the key is the content hash, so
    /// different accounts, revisions or edits can never share a tree.
    static TREE_CACHE: RefCell<VecDeque<CachedTree>> = const { RefCell::new(VecDeque::new()) };
}

fn cached_tree(language: &str, grammar: &Language, hash: &str) -> Option<Tree> {
    TREE_CACHE.with(|cache| {
        let mut cache = cache.borrow_mut();
        let position = cache.iter().position(|entry| {
            entry.language == language
                && entry.grammar == *grammar
                && entry.parser_version == PARSER_VERSION
                && entry.hash == hash
        })?;
        let entry = cache.remove(position)?;
        let tree = entry.tree.clone();
        cache.push_front(entry);
        Some(tree)
    })
}

fn remember_tree(language: &str, grammar: &Language, hash: &str, bytes: usize, tree: &Tree) {
    TREE_CACHE.with(|cache| {
        let mut cache = cache.borrow_mut();
        cache.retain(|entry| !(entry.language == language && entry.hash == hash));
        while cache.len() >= TREE_CACHE_ENTRIES
            || cache.iter().map(|entry| entry.bytes).sum::<usize>() + bytes > TREE_CACHE_BYTES
        {
            if cache.pop_back().is_none() {
                break;
            }
        }
        cache.push_front(CachedTree {
            grammar: grammar.clone(),
            parser_version: PARSER_VERSION,
            language: language.to_owned(),
            hash: hash.to_owned(),
            bytes,
            tree: tree.clone(),
        });
    });
}

/// Parses with a bounded content-keyed tree cache and returns the source hash
/// used for the key, so callers do not hash the same source again.
fn parse_cached(
    language: &str,
    grammar: &Language,
    source: &str,
    options: Option<&AnalyzeOptions>,
) -> Result<(Tree, String)> {
    let hash = fingerprint(source);
    if let Some(tree) = cached_tree(language, grammar, &hash) {
        return Ok((tree, hash));
    }
    if options.is_some_and(cancelled) {
        bail!("analysis cancelled");
    }
    let mut parser = Parser::new();
    parser.set_language(grammar)?;
    let tree = if let Some(options) = options {
        let mut progress = |_: &tree_sitter::ParseState| {
            if cancelled(options) {
                ControlFlow::Break(())
            } else {
                ControlFlow::Continue(())
            }
        };
        parser
            .parse_with_options(
                &mut |offset, _| &source.as_bytes()[offset..],
                None,
                Some(ParseOptions::new().progress_callback(&mut progress)),
            )
            .context("parsing cancelled")?
    } else {
        parser.parse(source, None).context("parser failed")?
    };
    if source.len() <= TREE_CACHE_BYTES {
        remember_tree(language, grammar, &hash, source.len(), &tree);
    }
    Ok((tree, hash))
}
pub fn span(node: Syntax<'_>, path: &str) -> SourceSpan {
    let start = node.start_position();
    let end = node.end_position();
    SourceSpan {
        path: path.to_owned(),
        start_line: start.row + 1,
        start_column: start.column + 1,
        end_line: end.row + 1,
        end_column: end.column + 1,
        start_byte: node.start_byte(),
        end_byte: node.end_byte(),
    }
}
fn compact(value: &str) -> String {
    value
        .split_whitespace()
        .flat_map(|word| word.chars().chain(std::iter::once(' ')))
        .take(240)
        .collect::<String>()
        .trim_end()
        .to_owned()
}
fn syntax_fingerprints(
    root: Syntax<'_>,
    source: &str,
    options: &AnalyzeOptions,
) -> Result<BTreeMap<usize, String>> {
    let mut hashes = BTreeMap::new();
    let mut stack = vec![(root, false)];
    let mut visited = 0usize;
    while let Some((node, ready)) = stack.pop() {
        if cancelled(options) {
            bail!("analysis cancelled");
        }
        if ready {
            let mut cursor = node.walk();
            let children: Vec<_> = node
                .children(&mut cursor)
                .filter(|n| !matches!(n.kind(), "comment" | "line_comment" | "block_comment"))
                .collect();
            let hash = if children.is_empty() {
                stable_id(&[node.kind(), text(node, source)])
            } else {
                let parts: Vec<_> = std::iter::once(node.kind())
                    .chain(
                        children
                            .iter()
                            .filter_map(|child| hashes.get(&child.id()).map(String::as_str)),
                    )
                    .collect();
                stable_id(&parts)
            };
            hashes.insert(node.id(), hash);
        } else {
            visited += 1;
            if visited > AST_BUDGET {
                bail!("AST safety budget exceeded ({AST_BUDGET} nodes)");
            }
            stack.push((node, true));
            let mut cursor = node.walk();
            for child in node.children(&mut cursor) {
                stack.push((child, false));
            }
        }
    }
    Ok(hashes)
}
fn export_context(node: Syntax<'_>) -> Option<Syntax<'_>> {
    let mut parent = node.parent();
    for _ in 0..4 {
        let value = parent?;
        if value.kind() == "export_statement" {
            return Some(value);
        }
        if matches!(
            value.kind(),
            "program" | "statement_block" | "function_definition" | "class_body"
        ) {
            return None;
        }
        parent = value.parent();
    }
    None
}
fn node_kind(kind: &str) -> NodeKind {
    match kind {
        "class" => NodeKind::Class,
        "function" => NodeKind::Function,
        "block" => NodeKind::Block,
        "statement" => NodeKind::Statement,
        _ => NodeKind::Expression,
    }
}
struct NodeDraft {
    id: String,
    label: String,
    kind: NodeKind,
    level: u8,
    source: Option<SourceSpan>,
    summary: String,
    hash: String,
    language: Option<String>,
    tags: Vec<String>,
}
fn new_node(graph: &Graph, draft: NodeDraft) -> Node {
    let NodeDraft {
        id,
        label,
        kind,
        level,
        source,
        summary,
        hash,
        language,
        tags,
    } = draft;
    let sources = source.iter().cloned().collect();
    Node {
        id,
        label,
        kind,
        level,
        plane: Plane::Architecture,
        repository: graph.repository.clone(),
        revision: graph.revision.clone(),
        language,
        source,
        summary,
        evidence: Evidence::observed("tree-sitter syntax", sources),
        fingerprint: hash,
        tags,
        knowledge: vec![],
        change: ChangeStatus::Added,
    }
}

#[cfg(feature = "fs")]
fn repository_walk(root: &Path) -> WalkBuilder {
    let mut walk = WalkBuilder::new(root);
    walk.follow_links(false)
        .hidden(false)
        .git_ignore(true)
        .git_global(false)
        .git_exclude(true)
        .require_git(false);
    walk.filter_entry(|entry| !excluded_directory(entry.file_name()));
    walk
}

#[cfg(feature = "fs")]
fn excluded_directory(name: &std::ffi::OsStr) -> bool {
    matches!(
        name.to_str(),
        Some(
            ".git"
                | "node_modules"
                | "target"
                | "dist"
                | "build"
                | "venv"
                | ".venv"
                | "__pycache__"
                | ".cache"
                | ".next"
                | "coverage"
        )
    )
}

/// Load one file under the same symlink, ignore and directory boundaries as discovery.
#[cfg(feature = "fs")]
pub fn read_learning_source(root: &Path, relative: &str, max_bytes: u64) -> Result<String> {
    glyphibe_core::validate_source_path(relative)?;
    if supported_language(relative).is_none() && config_language(relative).is_none() {
        bail!("unsupported learning source");
    }
    let root = root.canonicalize()?;
    let target = root.join(relative);
    let mut walk = repository_walk(&root);
    let selected = target.clone();
    walk.filter_entry(move |entry| {
        selected.starts_with(entry.path()) && !excluded_directory(entry.file_name())
    });
    if !walk.build().any(|entry| {
        entry.is_ok_and(|entry| {
            entry.path() == target && entry.file_type().is_some_and(|kind| kind.is_file())
        })
    }) {
        bail!("source is missing or excluded from this repository");
    }
    glyphibe_core::read_source_path(&root, relative, max_bytes)
}

/// Identity for the already canonicalized repository root, shared by scoped and full analysis.
#[cfg(feature = "fs")]
pub fn repository_identity(root: &Path) -> (String, String) {
    let revision = installed_git(root, std::env::var_os("PATH").as_deref())
        .and_then(|git| {
            Command::new(&git)
                .current_dir(git.parent()?)
                .args(["--no-optional-locks", "-C"])
                .arg(root)
                .args(["rev-parse", "--verify", "HEAD"])
                .output()
                .ok()
        })
        .filter(|x| x.status.success())
        .map(|x| String::from_utf8_lossy(&x.stdout).trim().to_owned())
        .filter(|revision| {
            matches!(revision.len(), 40 | 64) && revision.bytes().all(|b| b.is_ascii_hexdigit())
        })
        .unwrap_or_else(|| "unversioned".into());
    // Never publish absolute user paths: repository identity is hashed canonical path.
    let repository = stable_id(&["repository", &root.to_string_lossy()]);
    (repository, revision)
}

/// Analyze regular files only. Never follows symlinks, runs project code or writes inside root.
#[cfg(feature = "fs")]
pub fn analyze(root: &Path, options: &AnalyzeOptions) -> Result<Graph> {
    analyze_and_finish(root, options, |_| {})
}

/// Apply enrichment before publishing the validated snapshot. A cancelled scan
/// can populate content-addressed parse entries, but never replaces the last
/// completed graph with an intermediate, unenriched result.
#[cfg(feature = "fs")]
pub fn analyze_and_finish(
    root: &Path,
    options: &AnalyzeOptions,
    finish: impl FnOnce(&mut Graph),
) -> Result<Graph> {
    analyze_internal(root, options, false, finish).map(|(graph, _, _)| graph)
}

/// Scans a repository and also returns the shared resolver and source units
/// needed for snapshot-bound token, line and block learning.
#[cfg(feature = "fs")]
pub fn analyze_with_learning(
    root: &Path,
    options: &AnalyzeOptions,
) -> Result<(Graph, SymbolResolver, Vec<SourceFile>)> {
    analyze_internal(root, options, true, |_| {})
}

#[cfg(feature = "fs")]
fn analyze_internal(
    root: &Path,
    options: &AnalyzeOptions,
    keep_sources: bool,
    finish: impl FnOnce(&mut Graph),
) -> Result<(Graph, SymbolResolver, Vec<SourceFile>)> {
    let started = Instant::now();
    let root = root
        .canonicalize()
        .context("analysis root does not exist")?;
    if !root.is_dir() {
        bail!("analysis root must be a directory");
    }
    if options.max_files == 0
        || options.max_file_bytes == 0
        || options.max_total_bytes == 0
        || options.max_graph_nodes == 0
    {
        bail!("scan limits must be positive");
    }
    if let Some(cache) = &options.cache {
        let absolute = if cache.is_absolute() {
            cache.clone()
        } else {
            std::env::current_dir()?.join(cache)
        };
        let mut existing = absolute.as_path();
        while !existing.exists() {
            existing = existing
                .parent()
                .context("cache path has no existing ancestor")?;
        }
        if existing.canonicalize()?.starts_with(&root) {
            bail!("index cache must be outside analyzed project");
        }
    }
    let (repository, revision) = repository_identity(&root);
    let mut graph = Graph::new(repository.clone(), revision);
    let mut store = options
        .cache
        .as_ref()
        .map(|p| IndexStore::open(p))
        .transpose()?;
    if let Some(store) = store.as_mut() {
        store.bind_repository(&root)?;
    }
    let previous = store
        .as_ref()
        .map(|s| s.load_graph())
        .transpose()?
        .flatten()
        .filter(|g| g.repository == repository);
    let walk = repository_walk(&root);
    let mut files = vec![];
    for entry in walk.build() {
        if cancelled(options) {
            bail!("analysis cancelled");
        }
        match entry {
            Ok(entry) if entry.file_type().is_some_and(|t| t.is_file()) => {
                let path = entry.path();
                let relative = path
                    .strip_prefix(&root)?
                    .to_string_lossy()
                    .replace('\\', "/");
                if language(&relative).is_some() {
                    files.push((relative, path.to_owned()));
                }
                if files.len() > options.max_files {
                    bail!("file limit exceeded ({})", options.max_files);
                }
            }
            Ok(_) => {}
            Err(_) => graph.diagnostics.push(Diagnostic {
                code: "discovery_error".into(),
                message: "A directory entry could not be read".into(),
                path: None,
            }),
        }
    }
    files.sort();
    graph.stats.discovered_files = files.len();
    if let Some(progress) = &options.progress {
        progress(ScanProgress {
            phase: "discovered".into(),
            completed: 0,
            total: files.len(),
            path: None,
        });
    }
    let mut parsed = vec![];
    let mut sources = Vec::new();
    let mut extracted_items = 0usize;
    let mut cached_paths = BTreeSet::new();
    for (index, (relative, path)) in files.into_iter().enumerate() {
        if cancelled(options) {
            bail!("analysis cancelled");
        }
        // Re-check canonical containment and regular type immediately before opening.
        let metadata = fs::symlink_metadata(&path)?;
        if !metadata.is_file()
            || !path.canonicalize()?.starts_with(&root)
            || metadata.len() > options.max_file_bytes
        {
            graph.stats.skipped_files += 1;
            graph.diagnostics.push(Diagnostic {
                code: "file_skipped".into(),
                message: "File is outside scan safety or size limits".into(),
                path: Some(relative),
            });
            continue;
        }
        if graph.stats.source_bytes.saturating_add(metadata.len()) > options.max_total_bytes {
            bail!(
                "cumulative source byte budget exceeded ({})",
                options.max_total_bytes
            );
        }
        let remaining = options
            .max_total_bytes
            .saturating_sub(graph.stats.source_bytes);
        let bytes = bounded_read(
            fs::File::open(&path)?,
            options.max_file_bytes.min(remaining),
            options,
        )?;
        if bytes.len() as u64 > options.max_file_bytes {
            bail!("file grew beyond scan size limit");
        }
        graph.stats.source_bytes += bytes.len() as u64;
        if graph.stats.source_bytes > options.max_total_bytes {
            bail!("cumulative source byte budget exceeded");
        }
        let source = match std::str::from_utf8(&bytes) {
            Ok(s) => s,
            Err(_) => {
                graph.stats.skipped_files += 1;
                graph.diagnostics.push(Diagnostic {
                    code: "invalid_utf8".into(),
                    message: "Source is not UTF-8".into(),
                    path: Some(relative),
                });
                continue;
            }
        };
        let crate_root = if relative.ends_with(".rs") {
            conventional_crate_root(&root, &path)
        } else {
            None
        };
        if keep_sources {
            sources.push(SourceFile {
                path: relative.clone(),
                source: source.to_owned(),
                crate_root: crate_root.clone(),
            });
        }
        let hash = fingerprint(&format!(
            "{CACHE_VERSION}\0{}\0{source}",
            crate_root.as_deref().unwrap_or("")
        ));
        let cache_key = format!("{repository}/{relative}");
        cached_paths.insert(cache_key.clone());
        let cached = store
            .as_ref()
            .map(|s| s.load_file(&cache_key, &hash))
            .transpose()?
            .flatten();
        let result =
            if let Some(data) = cached.and_then(|s| serde_json::from_str::<ParsedFile>(&s).ok()) {
                graph.stats.cached_files += 1;
                data
            } else {
                let mut data = parse_source(&relative, source, options)?;
                data.crate_root = crate_root;
                graph.stats.parsed_files += 1;
                if let Some(store) = store.as_mut() {
                    store.save_file(&cache_key, &hash, &serde_json::to_string(&data)?)?;
                }
                data
            };
        graph.diagnostics.extend(result.diagnostics.clone());
        extracted_items += 1 + result.facts.len() + result.calls.len() + result.references.len();
        if extracted_items > options.max_graph_nodes {
            bail!(
                "graph and extraction item budget exceeded ({})",
                options.max_graph_nodes
            );
        }
        parsed.push(result);
        if let Some(progress) = &options.progress {
            progress(ScanProgress {
                phase: "parse".into(),
                completed: index + 1,
                total: graph.stats.discovered_files,
                path: Some(relative),
            });
        }
    }
    let resolver = build_graph(&mut graph, &parsed, options)?;
    graph.stats.elapsed_ms = started.elapsed().as_millis() as u64;
    drop(parsed);
    if let Some(previous) = previous {
        graph.reconcile(&previous)?;
    } else {
        graph.validate()?;
    }
    if cancelled(options) {
        bail!("analysis cancelled");
    }
    finish(&mut graph);
    if cancelled(options) {
        bail!("analysis cancelled");
    }
    if graph.repository != repository {
        bail!("cannot change repository during analysis");
    }
    if let Some(store) = store.as_mut() {
        store.prune_files(&cached_paths)?;
        // save_graph validates the final graph before any replacement.
        store.save_graph(&graph)?;
    } else {
        graph.validate()?;
    }
    Ok((graph, resolver, sources))
}

/// Resolve an installed executable without Windows' implicit current-directory
/// search. Relative PATH entries and executables inside the scanned root are
/// untrusted. Git is optional: absence leaves ordinary directory analysis usable.
#[cfg(feature = "fs")]
fn installed_git(root: &Path, path: Option<&std::ffi::OsStr>) -> Option<PathBuf> {
    let root = root.canonicalize().ok()?;
    let executable = if cfg!(windows) { "git.exe" } else { "git" };
    for directory in std::env::split_paths(path?) {
        if !directory.is_absolute() {
            continue;
        }
        let Ok(candidate) = directory.join(executable).canonicalize() else {
            continue;
        };
        if candidate.is_file() && !candidate.starts_with(&root) {
            return Some(candidate);
        }
    }
    None
}

#[cfg(all(test, feature = "fs"))]
mod executable_boundary_tests {
    use super::*;
    #[test]
    fn project_and_relative_path_git_shadows_are_never_executed() {
        let project = tempfile::tempdir().unwrap();
        let installed = tempfile::tempdir().unwrap();
        let name = if cfg!(windows) { "git.exe" } else { "git" };
        fs::write(
            project.path().join(name),
            "untrusted executable placeholder",
        )
        .unwrap();
        fs::write(
            installed.path().join(name),
            "trusted path selection fixture; never executed",
        )
        .unwrap();
        let only_project = std::env::join_paths([project.path(), Path::new(".")]).unwrap();
        assert!(installed_git(project.path(), Some(&only_project)).is_none());
        let mixed = std::env::join_paths([project.path(), installed.path()]).unwrap();
        assert_eq!(
            installed_git(project.path(), Some(&mixed)),
            Some(installed.path().join(name).canonicalize().unwrap())
        );
    }
}

fn parse_source(path: &str, source: &str, options: &AnalyzeOptions) -> Result<ParsedFile> {
    let (lang, grammar) = language(path).context("unsupported language")?;
    let (tree, source_hash) = parse_cached(lang, &grammar, source, Some(options))?;
    let mut out = ParsedFile {
        path: path.into(),
        language: lang.into(),
        facts: vec![],
        imports: vec![],
        forwards: vec![],
        calls: vec![],
        references: vec![],
        type_relations: vec![],
        shadows: BTreeMap::new(),
        rebindings: BTreeMap::new(),
        diagnostics: vec![],
        file_span: span(tree.root_node(), path),
        source_hash,
        crate_root: None,
    };
    let hashes = syntax_fingerprints(tree.root_node(), source, options)?;
    if tree.root_node().has_error() {
        out.diagnostics.push(Diagnostic {
            code: "syntax_error".into(),
            message: "Tree-sitter recovered malformed syntax; affected calls remain uncertain"
                .into(),
            path: Some(path.into()),
        });
    }
    let mut stack = vec![(
        tree.root_node(),
        String::new(),
        String::new(),
        String::new(),
        false,
        0usize,
    )];
    let mut occurrences: BTreeMap<String, usize> = BTreeMap::new();
    let mut visited = 0;
    let mut depth_reported = false;
    while let Some((node, mut parent, mut scope, mut owner, in_parameters, depth)) = stack.pop() {
        if depth > MAX_AST_DEPTH {
            if !depth_reported {
                depth_reported = true;
                out.diagnostics.push(Diagnostic {
                    code: "ast_depth".into(),
                    message: "Syntax nesting budget exceeded; deeper nodes omitted".into(),
                    path: Some(path.into()),
                });
            }
            continue;
        }
        if scope.len() > MAX_SCOPE_BYTES
            || scope.match_indices("::").count() >= MAX_DECLARATION_DEPTH
        {
            bail!("declaration scope safety budget exceeded");
        }
        visited += 1;
        if visited > AST_BUDGET {
            out.diagnostics.push(Diagnostic {
                code: "ast_limit".into(),
                message: "AST budget exceeded; remaining syntax omitted".into(),
                path: Some(path.into()),
            });
            break;
        }
        if visited % 256 == 0 && cancelled(options) {
            bail!("analysis cancelled");
        }
        let kind = node.kind();
        if matches!(
            kind,
            "import_statement" | "import_from_statement" | "use_declaration" | "mod_item"
        ) {
            let start = out.imports.len();
            extract_imports(node, source, path, &scope, lang, &mut out.imports);
            if matches!(lang, "typescript" | "tsx")
                && kind == "import_statement"
                && node.child(1).is_some_and(|n| n.kind() == "type")
            {
                for import in &out.imports[start..] {
                    for (local, _) in &import.bindings {
                        out.shadows
                            .entry(scope.clone())
                            .or_default()
                            .insert(local.clone());
                    }
                }
            }
            if lang == "python"
                && kind == "import_from_statement"
                && named_children(node)
                    .iter()
                    .any(|c| c.kind() == "wildcard_import")
            {
                out.diagnostics.push(Diagnostic {
                    code: "unresolved_import".into(),
                    message: "Wildcard import may replace existing names".into(),
                    path: Some(path.into()),
                });
                out.shadows
                    .entry(scope.clone())
                    .or_default()
                    .insert("*".into());
            }
            if scope.is_empty()
                && kind == "use_declaration"
                && named_children(node)
                    .iter()
                    .any(|n| n.kind() == "visibility_modifier")
            {
                for import in &out.imports[start..] {
                    for (local, _) in &import.bindings {
                        out.forwards.push(Forward {
                            public: local.clone(),
                            local: local.clone(),
                            module: None,
                        });
                    }
                }
            }
        }
        if kind == "export_statement" && scope.is_empty() {
            let module = node
                .child_by_field_name("source")
                .map(|n| clean_string(text(n, source)));
            if let Some(module) = &module {
                out.imports.push(Import {
                    module: module.clone(),
                    bindings: vec![],
                    scope: String::new(),
                    span: span(node, path),
                });
            }
            for child in named_children(node) {
                if child.kind() == "export_clause" {
                    for spec in named_children(child) {
                        if let Some(name) = spec.child_by_field_name("name") {
                            out.forwards.push(Forward {
                                public: text(
                                    spec.child_by_field_name("alias").unwrap_or(name),
                                    source,
                                )
                                .into(),
                                local: text(name, source).into(),
                                module: module.clone(),
                            });
                        }
                    }
                } else if child.kind() == "identifier"
                    && node.child_by_field_name("value") == Some(child)
                {
                    out.forwards.push(Forward {
                        public: "default".into(),
                        local: text(child, source).into(),
                        module: None,
                    });
                }
            }
            if module.is_some()
                && !named_children(node)
                    .iter()
                    .any(|n| n.kind() == "export_clause")
            {
                out.diagnostics.push(Diagnostic {
                    code: "unresolved_export".into(),
                    message: "Wildcard or namespace re-export has no unique named binding".into(),
                    path: Some(path.into()),
                });
            }
        }
        let declaration = match kind {
            "function_definition"
            | "function_item"
            | "function_signature_item"
            | "function_declaration"
            | "generator_function_declaration"
            | "method_definition"
            | "method_signature" => Some("function"),
            "class_definition"
            | "class_declaration"
            | "struct_item"
            | "enum_item"
            | "trait_item"
            | "interface_declaration"
            | "type_alias_declaration" => Some("class"),
            "arrow_function" | "function_expression" | "generator_function" => Some("function"),
            _ => None,
        };
        let mut declaration_name = node
            .child_by_field_name("name")
            .map(|n| text(n, source).to_owned());
        if declaration.is_some() && declaration_name.is_none() {
            declaration_name = node
                .parent()
                .and_then(|p| p.child_by_field_name("name"))
                .map(|n| text(n, source).to_owned());
        }
        let is_block = matches!(
            kind,
            "if_statement"
                | "if_expression"
                | "for_statement"
                | "for_expression"
                | "for_in_statement"
                | "while_statement"
                | "while_expression"
                | "loop_expression"
                | "try_statement"
                | "except_clause"
                | "catch_clause"
                | "match_expression"
                | "impl_item"
        );
        let is_statement = matches!(
            kind,
            "return_statement"
                | "return_expression"
                | "let_declaration"
                | "assignment"
                | "variable_declarator"
                | "expression_statement"
                | "throw_statement"
                | "raise_statement"
                | "break_statement"
                | "continue_statement"
        );
        let is_expression = matches!(
            kind,
            "binary_expression"
                | "binary_operator"
                | "comparison_operator"
                | "boolean_operator"
                | "conditional_expression"
                | "await_expression"
                | "call"
                | "call_expression"
                | "new_expression"
        );
        if declaration.is_some() || is_block || is_statement || is_expression {
            let entity = declaration.unwrap_or(if is_block {
                "block"
            } else if is_statement {
                "statement"
            } else {
                "expression"
            });
            let label = declaration_name.unwrap_or_else(|| {
                if kind == "impl_item" {
                    node.child_by_field_name("type")
                        .map(|n| format!("impl {}", text(n, source)))
                        .unwrap_or_else(|| "impl".into())
                } else {
                    compact(text(node, source))
                }
            });
            let base = format!(
                "{scope}/{entity}/{}",
                if declaration.is_some() {
                    label.as_str()
                } else {
                    kind
                }
            );
            let occurrence = occurrences.entry(base.clone()).or_default();
            let key = format!("{base}#{occurrence}");
            *occurrence += 1;
            let body_node = node.child_by_field_name("body").unwrap_or(node);
            let body = hashes.get(&body_node.id()).cloned().unwrap_or_default();
            let mut tags = vec![format!("syntax:{kind}")];
            if lang == "python" && kind == "function_definition" {
                tags.extend(python_receiver_tags(node, source));
            }
            if declaration.is_some() {
                out.rebindings
                    .entry(scope.clone())
                    .or_default()
                    .insert(label.clone());
            }
            if declaration.is_some()
                && (named_children(node)
                    .iter()
                    .any(|n| n.kind() == "visibility_modifier")
                    || export_context(node).is_some())
            {
                tags.push("exported".into());
            }
            if matches!(kind, "interface_declaration" | "trait_item") {
                tags.push("interface".into());
            }
            if entity == "function"
                && (label.starts_with("test_")
                    || node.prev_named_sibling().is_some_and(|p| {
                        p.kind() == "attribute_item"
                            && (text(p, source).contains("#[test]")
                                || text(p, source).contains("#[tokio::test"))
                    }))
            {
                tags.push("test".into());
            }
            if export_context(node)
                .is_some_and(|p| text(p, source).trim_start().starts_with("export default"))
            {
                tags.push("export-default".into());
            }
            for (field, tag) in [
                ("parameters", "input"),
                ("return_type", "output"),
                ("condition", "condition"),
                ("value", "value"),
            ] {
                if let Some(value) = node.child_by_field_name(field) {
                    tags.push(format!("{tag}:{}", compact(text(value, source))));
                }
            }
            if matches!(
                kind,
                "for_statement" | "for_expression" | "for_in_statement"
            ) {
                let iterator = if kind == "for_expression" {
                    node.child_by_field_name("value")
                } else {
                    node.child_by_field_name("right")
                };
                if let Some(iterator) = iterator {
                    tags.push(format!("iterator:{}", compact(text(iterator, source))));
                }
            }
            if matches!(
                kind,
                "assignment" | "let_declaration" | "variable_declarator"
            ) {
                if let Some(left) = node
                    .child_by_field_name("left")
                    .or_else(|| node.child_by_field_name("name"))
                    .or_else(|| node.child_by_field_name("pattern"))
                {
                    tags.push(format!("binding:{}", compact(text(left, source))));
                }
                if let Some(right) = node.child_by_field_name("right") {
                    tags.push(format!("value:{}", compact(text(right, source))));
                }
            }
            if node.has_error() {
                tags.push("syntax-error".into());
            }
            out.facts.push(Fact {
                key: key.clone(),
                label: label.clone(),
                kind: entity.into(),
                parent: parent.clone(),
                span: span(node, path),
                summary: compact(text(node, source)),
                body,
                scope: scope.clone(),
                tags,
            });
            if entity == "class" {
                if let Some(bases) = node.child_by_field_name("superclasses") {
                    for base in named_children(bases) {
                        out.type_relations.push(TypeRelation {
                            source_key: key.clone(),
                            source_name: String::new(),
                            target_name: type_name(base, source),
                            scope: scope.clone(),
                            span: span(base, path),
                            implements: false,
                        });
                    }
                }
                for heritage in named_children(node)
                    .into_iter()
                    .filter(|n| matches!(n.kind(), "class_heritage" | "extends_type_clause"))
                {
                    for clause in named_children(heritage) {
                        let is_clause =
                            matches!(clause.kind(), "extends_clause" | "implements_clause");
                        let targets = if is_clause {
                            named_children(clause)
                        } else {
                            vec![clause]
                        };
                        for target in targets.into_iter().filter(|n| n.kind() != "type_arguments") {
                            out.type_relations.push(TypeRelation {
                                source_key: key.clone(),
                                source_name: String::new(),
                                target_name: type_name(target, source),
                                scope: scope.clone(),
                                span: span(target, path),
                                implements: clause.kind() == "implements_clause",
                            });
                        }
                    }
                }
            }
            if kind == "impl_item"
                && let (Some(trait_node), Some(type_node)) = (
                    node.child_by_field_name("trait"),
                    node.child_by_field_name("type"),
                )
            {
                out.type_relations.push(TypeRelation {
                    source_key: String::new(),
                    source_name: type_name(type_node, source),
                    target_name: type_name(trait_node, source),
                    scope: scope.clone(),
                    span: span(node, path),
                    implements: true,
                });
            }
            parent = key.clone();
            if declaration.is_some() || kind == "impl_item" {
                scope = if scope.is_empty() {
                    label.clone()
                } else {
                    format!("{scope}::{label}")
                };
                if scope.len() > MAX_SCOPE_BYTES
                    || scope.match_indices("::").count() >= MAX_DECLARATION_DEPTH
                {
                    bail!("declaration scope safety budget exceeded");
                }
                if entity == "function" {
                    owner = key;
                }
            }
        }
        if matches!(kind, "call" | "call_expression" | "new_expression")
            && let Some(function) = node
                .child_by_field_name("function")
                .or_else(|| node.child_by_field_name("constructor"))
        {
            out.calls.push(Call {
                owner: owner.clone(),
                scope: scope.clone(),
                spelling: text(function, source).to_owned(),
                usage: call_usage(node, source),
                span: span(node, path),
            });
        }
        let params = in_parameters || matches!(kind, "parameters" | "formal_parameters");
        if matches!(
            kind,
            "assignment"
                | "augmented_assignment"
                | "named_expression"
                | "for_statement"
                | "let_declaration"
                | "variable_declarator"
        ) && let Some(target) = node
            .child_by_field_name("left")
            .or_else(|| node.child_by_field_name("pattern"))
            .or_else(|| node.child_by_field_name("name"))
        {
            let mut targets = vec![target];
            while let Some(target) = targets.pop() {
                if target.kind() == "identifier" {
                    out.rebindings
                        .entry(scope.clone())
                        .or_default()
                        .insert(text(target, source).into());
                } else if matches!(
                    target.kind(),
                    "pattern_list" | "tuple_pattern" | "list_pattern" | "tuple" | "list"
                ) {
                    targets.extend(named_children(target));
                }
            }
        }
        if matches!(
            kind,
            "assignment"
                | "let_declaration"
                | "variable_declarator"
                | "assignment_expression"
                | "augmented_assignment_expression"
        ) {
            let left = node
                .child_by_field_name("left")
                .or_else(|| node.child_by_field_name("pattern"))
                .or_else(|| node.child_by_field_name("name"));
            let right = node
                .child_by_field_name("right")
                .or_else(|| node.child_by_field_name("value"));
            if !right.is_some_and(|r| {
                matches!(
                    r.kind(),
                    "arrow_function" | "function_expression" | "generator_function"
                )
            }) && let Some(left) = left.filter(|n| n.kind() == "identifier")
            {
                out.shadows
                    .entry(scope.clone())
                    .or_default()
                    .insert(text(left, source).into());
            }
        }
        if (params
            || node.parent().is_some_and(|p| {
                p.kind() == "arrow_function" && p.child_by_field_name("parameter") == Some(node)
            }))
            && matches!(kind, "identifier" | "shorthand_property_identifier_pattern")
        {
            // A parameter shadows any same-named global declaration/import.
            out.shadows
                .entry(scope.clone())
                .or_default()
                .insert(text(node, source).into());
        }
        if matches!(
            kind,
            "member_expression" | "attribute" | "scoped_identifier"
        ) && !owner.is_empty()
            && !params
        {
            out.references.push(Reference {
                owner: owner.clone(),
                scope: scope.clone(),
                name: text(node, source).into(),
                span: span(node, path),
            });
        }
        let module_value = owner.is_empty()
            && node.parent().is_some_and(|p| {
                matches!(
                    p.kind(),
                    "assignment" | "variable_declarator" | "let_declaration"
                ) && (p.child_by_field_name("right") == Some(node)
                    || p.child_by_field_name("value") == Some(node))
            });
        if matches!(kind, "identifier" | "type_identifier")
            && (!owner.is_empty() || module_value)
            && !params
        {
            let is_member_name = node.parent().is_some_and(|p| {
                (p.kind() == "scoped_identifier"
                    || (p.kind() == "attribute"
                        && p.child_by_field_name("attribute") == Some(node)))
                    || (p.kind() == "keyword_argument"
                        && p.child_by_field_name("name") == Some(node))
            });
            if !is_member_name {
                out.references.push(Reference {
                    owner: owner.clone(),
                    scope: scope.clone(),
                    name: text(node, source).into(),
                    span: span(node, path),
                });
            }
        }
        let mut cursor = node.walk();
        let children: Vec<_> = node.named_children(&mut cursor).collect();
        for child in children.into_iter().rev() {
            stack.push((
                child,
                parent.clone(),
                scope.clone(),
                owner.clone(),
                params,
                depth + 1,
            ));
        }
    }
    Ok(out)
}

// Keep structural hints, never argument values or source snippets.
fn call_usage(node: Syntax<'_>, source: &str) -> String {
    let Some(parent) = node.parent() else {
        return String::new();
    };
    match parent.kind() {
        "return_statement" | "return_expression" => "returned".into(),
        "arguments" | "argument_list" => "argument".into(),
        "assignment" | "assignment_expression" | "variable_declarator" | "let_declaration"
            if parent.child_by_field_name("left") != Some(node) =>
        {
            "assigned".into()
        }
        "binary_expression" | "binary_operator"
            if parent
                .child_by_field_name("operator")
                .is_some_and(|op| op.kind() == "*") =>
        {
            // Describe the syntax of the sibling operand, never its runtime identity.
            let opposite = if parent.child_by_field_name("left") == Some(node) {
                "right"
            } else {
                "left"
            };
            if let Some(other) = parent.child_by_field_name(opposite)
                && matches!(other.kind(), "call" | "call_expression")
                && let Some(callee) = other.child_by_field_name("function")
                && callee.end_byte() - callee.start_byte() <= 64
            {
                let label = text(callee, source);
                if label
                    .split('.')
                    .all(|s| !s.is_empty() && s.chars().all(|c| c.is_alphanumeric() || c == '_'))
                {
                    return format!("product:{label}");
                }
            }
            "factor".into()
        }
        "attribute" | "member_expression" | "field_expression" => {
            if let Some(field) = ["attribute", "property", "field"]
                .into_iter()
                .find_map(|k| parent.child_by_field_name(k))
            {
                let name = text(field, source);
                if name.len() <= 64 && name.chars().all(|c| c.is_alphanumeric() || c == '_') {
                    return format!("field:{name}");
                }
            }
            String::new()
        }
        _ => String::new(),
    }
}

fn named_children(node: Syntax<'_>) -> Vec<Syntax<'_>> {
    let mut c = node.walk();
    node.named_children(&mut c).collect()
}
fn python_receiver_tags(node: Syntax<'_>, source: &str) -> Vec<String> {
    let Some(parameters) = node.child_by_field_name("parameters") else {
        return vec![];
    };
    let Some(first) = named_children(parameters).first().copied() else {
        return vec![];
    };
    if !matches!(
        first.kind(),
        "identifier" | "typed_parameter" | "default_parameter" | "typed_default_parameter"
    ) {
        return vec![];
    }
    let name = if first.kind() == "identifier" {
        Some(first)
    } else {
        first
            .child_by_field_name("name")
            .filter(|n| n.kind() == "identifier")
            .or_else(|| {
                named_children(first).into_iter().find(|n| {
                    n.kind() == "identifier" && Some(*n) != first.child_by_field_name("type")
                })
            })
    };
    let Some(name) = name
        .map(|n| text(n, source))
        .filter(|name| matches!(*name, "self" | "cls" | "this"))
    else {
        return vec![];
    };
    let mut tags = vec![format!("receiver_parameter:{name}")];
    if let Some(parent) = node.parent().filter(|p| p.kind() == "decorated_definition") {
        let decorators: Vec<_> = named_children(parent)
            .into_iter()
            .filter(|n| n.kind() == "decorator")
            .collect();
        if decorators.len() != 1 {
            return vec![];
        }
        let decorator = text(decorators[0], source).trim().trim_start_matches('@');
        if !matches!(decorator, "classmethod" | "property") {
            return vec![];
        }
        tags.push(format!("receiver_decorator:{decorator}"));
    }
    tags
}
fn type_name(node: Syntax<'_>, source: &str) -> String {
    let value = if node.kind() == "generic_type" {
        node.child_by_field_name("type")
            .or_else(|| node.child_by_field_name("name"))
            .unwrap_or(node)
    } else {
        node
    };
    compact(text(value, source))
}
fn clean_string(value: &str) -> String {
    value.trim_matches(['\'', '"', '`']).to_owned()
}
fn extract_imports(
    node: Syntax<'_>,
    source: &str,
    path: &str,
    scope: &str,
    lang: &str,
    imports: &mut Vec<Import>,
) {
    let at = span(node, path);
    if lang == "python" {
        if node.kind() == "import_from_statement" {
            let module = node
                .child_by_field_name("module_name")
                .map(|n| text(n, source).to_owned())
                .unwrap_or_default();
            let mut bindings = vec![];
            for child in named_children(node) {
                if Some(child) == node.child_by_field_name("module_name") {
                    continue;
                }
                match child.kind() {
                    "dotted_name" => {
                        let name = text(child, source).to_owned();
                        bindings.push((name.clone(), name));
                    }
                    "aliased_import" => {
                        if let Some(name) = child.child_by_field_name("name") {
                            let original = text(name, source).to_owned();
                            let alias = child
                                .child_by_field_name("alias")
                                .map(|n| text(n, source).to_owned())
                                .unwrap_or_else(|| original.clone());
                            bindings.push((alias, original));
                        }
                    }
                    _ => {}
                }
            }
            imports.push(Import {
                module,
                bindings,
                scope: scope.into(),
                span: at,
            });
        } else if node.kind() == "import_statement" {
            for child in named_children(node) {
                let name = child.child_by_field_name("name").unwrap_or(child);
                let module = text(name, source).to_owned();
                let alias = child
                    .child_by_field_name("alias")
                    .map(|n| text(n, source).to_owned())
                    .unwrap_or_else(|| module.split('.').next().unwrap_or("").into());
                imports.push(Import {
                    module,
                    bindings: vec![(alias, "*".into())],
                    scope: scope.into(),
                    span: at.clone(),
                });
            }
        }
    } else if lang == "rust" {
        if node.kind() == "mod_item" {
            if node.child_by_field_name("body").is_none()
                && let Some(name) = node.child_by_field_name("name")
            {
                imports.push(Import {
                    module: text(name, source).into(),
                    bindings: vec![(text(name, source).into(), "*".into())],
                    scope: scope.into(),
                    span: at,
                });
            }
        } else {
            // Parse the use tree; grouped imports retain the prefix on each leaf.
            if let Some(argument) = node.child_by_field_name("argument") {
                rust_use(argument, "", source, scope, &at, imports);
            }
        }
    } else if node.kind() == "import_statement" {
        let module = node
            .child_by_field_name("source")
            .map(|n| clean_string(text(n, source)))
            .unwrap_or_default();
        let mut bindings = vec![];
        let mut todo = named_children(node);
        while let Some(child) = todo.pop() {
            match child.kind() {
                "import_specifier" => {
                    if child.child(0).is_some_and(|n| n.kind() == "type") {
                        continue;
                    }
                    if let Some(name) = child.child_by_field_name("name") {
                        let original = text(name, source).to_owned();
                        let alias = child
                            .child_by_field_name("alias")
                            .map(|n| text(n, source).to_owned())
                            .unwrap_or_else(|| original.clone());
                        bindings.push((alias, original));
                    }
                }
                "namespace_import" => {
                    if let Some(name) = named_children(child).last() {
                        bindings.push((text(*name, source).into(), "*".into()));
                    }
                }
                "identifier" if child.parent().is_some_and(|p| p.kind() == "import_clause") => {
                    bindings.push((text(child, source).into(), "default".into()))
                }
                _ => todo.extend(named_children(child)),
            }
        }
        imports.push(Import {
            module,
            bindings,
            scope: scope.into(),
            span: at,
        });
    }
}
fn rust_use(
    node: Syntax<'_>,
    prefix: &str,
    source: &str,
    scope: &str,
    at: &SourceSpan,
    out: &mut Vec<Import>,
) {
    match node.kind() {
        "scoped_use_list" => {
            let path = node
                .child_by_field_name("path")
                .map(|n| text(n, source))
                .unwrap_or("");
            let next = if prefix.is_empty() {
                path.to_owned()
            } else {
                format!("{prefix}::{path}")
            };
            if let Some(list) = node.child_by_field_name("list") {
                for child in named_children(list) {
                    rust_use(child, &next, source, scope, at, out);
                }
            }
        }
        "use_list" => {
            for child in named_children(node) {
                rust_use(child, prefix, source, scope, at, out);
            }
        }
        _ => {
            let raw = (node.kind() == "use_as_clause")
                .then(|| node.child_by_field_name("path"))
                .flatten()
                .map(|n| text(n, source))
                .unwrap_or_else(|| text(node, source));
            let full = if prefix.is_empty() {
                raw.to_owned()
            } else {
                format!("{prefix}::{raw}")
            };
            let mut parts: Vec<_> = full.split("::").collect();
            let name = parts.pop().unwrap_or("");
            let alias = node
                .child_by_field_name("alias")
                .map(|n| text(n, source))
                .unwrap_or(name);
            out.push(Import {
                module: parts.join("::"),
                bindings: vec![(alias.into(), name.into())],
                scope: scope.into(),
                span: at.clone(),
            });
        }
    }
}

fn normalized(path: &Path) -> Option<String> {
    let mut parts = vec![];
    for c in path.components() {
        match c {
            Component::Normal(p) => parts.push(p.to_string_lossy().to_string()),
            Component::ParentDir => {
                parts.pop()?;
            }
            Component::CurDir => {}
            _ => return None,
        }
    }
    Some(parts.join("/"))
}
fn resolve_module(
    language: &str,
    path: &str,
    crate_root: Option<&str>,
    module: &str,
    paths: &BTreeSet<String>,
) -> Option<String> {
    if module.is_empty() || module.contains('\\') || (module.contains(':') && language != "rust") {
        return None;
    }
    let base = Path::new(path).parent().unwrap_or(Path::new(""));
    let candidate = if language == "python" {
        let dots = module.chars().take_while(|c| *c == '.').count();
        let mut parent = if dots == 0 {
            PathBuf::new()
        } else {
            base.to_path_buf()
        };
        for _ in 1..dots {
            if !parent.pop() {
                return None;
            }
        }
        parent.join(module.trim_start_matches('.').replace('.', "/"))
    } else if language == "rust" {
        let parts: Vec<_> = module.split("::").collect();
        let mut parent = if parts.first() == Some(&"crate") {
            crate_root.map(PathBuf::from).unwrap_or_else(|| {
                if path.starts_with("src/") {
                    PathBuf::from("src")
                } else {
                    PathBuf::new()
                }
            })
        } else {
            let stem = Path::new(path)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("");
            if matches!(stem, "lib" | "main" | "mod") {
                base.to_path_buf()
            } else {
                base.join(stem)
            }
        };
        for part in parts {
            match part {
                "crate" | "self" | "" => {}
                "super" => {
                    if !parent.pop() {
                        return None;
                    }
                }
                p => parent.push(p),
            }
        }
        parent
    } else {
        if !module.starts_with('.') {
            return None;
        }
        base.join(module)
    };
    let key = normalized(&candidate)?;
    if language == "rust" && (module == "crate" || module == "super" || module == "self") {
        let prefix = if key.is_empty() {
            String::new()
        } else {
            format!("{key}/")
        };
        let mut roots = ["lib.rs", "main.rs"]
            .into_iter()
            .map(|name| format!("{prefix}{name}"))
            .filter(|p| paths.contains(p));
        if let Some(root) = roots.next() {
            return roots.next().is_none().then_some(root);
        }
    }
    let mut candidates = match language {
        "python" => vec![format!("{key}.py"), format!("{key}/__init__.py")],
        "rust" => vec![format!("{key}.rs"), format!("{key}/mod.rs")],
        _ => {
            let mut paths = vec![];
            let exts = ["ts", "tsx", "js", "jsx", "mts", "cts", "mjs", "cjs"];
            if let Some((stem, ext)) = key.rsplit_once('.')
                && exts.contains(&ext)
            {
                paths.push(key.clone());
                for alt in match ext {
                    "js" => &["ts", "tsx"][..],
                    "jsx" => &["tsx"],
                    "mjs" => &["mts"],
                    "cjs" => &["cts"],
                    _ => &[],
                } {
                    paths.push(format!("{stem}.{alt}"));
                }
            } else {
                for ext in exts {
                    paths.extend([format!("{key}.{ext}"), format!("{key}/index.{ext}")]);
                }
            }
            paths
        }
    };
    candidates.retain(|candidate| paths.contains(candidate));
    let matches: BTreeSet<_> = candidates.into_iter().collect();
    if matches.len() == 1 {
        matches.into_iter().next()
    } else {
        None
    }
}

#[derive(Clone)]
struct Declaration {
    scope: String,
    key: String,
    label: String,
    kind: String,
    span: SourceSpan,
    tags: Vec<String>,
}

#[derive(Clone)]
struct ImportBinding {
    module: String,
    imported: String,
}

#[derive(Clone, Default)]
struct ResolutionMasks {
    shadows: BTreeMap<String, BTreeSet<String>>,
    rebindings: BTreeMap<String, BTreeSet<String>>,
}

#[derive(Clone, Default)]
struct ResolutionFile {
    uncertain: bool,
    forwards: BTreeMap<String, Vec<Forward>>,
    language: String,
    crate_root: Option<String>,
    masks: ResolutionMasks,
}

/// Owned, read-only symbol index shared by graph construction and learning
/// queries. A resolver never guesses from a matching name alone.
#[derive(Clone, Default)]
pub struct SymbolResolver {
    repository: String,
    declarations: BTreeMap<(String, String, String), Vec<Declaration>>,
    imports: BTreeMap<(String, String, String), Vec<ImportBinding>>,
    class_scopes: BTreeSet<(String, String)>,
    paths: BTreeSet<String>,
    files: BTreeMap<String, ResolutionFile>,
}

impl SymbolResolver {
    fn new(repository: &str, files: &[ParsedFile]) -> Self {
        let mut resolver = Self {
            repository: repository.to_owned(),
            declarations: BTreeMap::new(),
            imports: BTreeMap::new(),
            class_scopes: BTreeSet::new(),
            paths: files.iter().map(|f| f.path.clone()).collect(),
            files: BTreeMap::new(),
        };
        for file in files {
            resolver.files.insert(
                file.path.clone(),
                ResolutionFile {
                    uncertain: file.diagnostics.iter().any(|d| {
                        matches!(
                            d.code.as_str(),
                            "syntax_error" | "ast_limit" | "depth_limit"
                        )
                    }),
                    forwards: file.forwards.iter().fold(
                        BTreeMap::<String, Vec<Forward>>::new(),
                        |mut map, item| {
                            map.entry(item.public.clone())
                                .or_default()
                                .push(item.clone());
                            map
                        },
                    ),
                    language: file.language.clone(),
                    crate_root: file.crate_root.clone(),
                    masks: ResolutionMasks {
                        shadows: file.shadows.clone(),
                        rebindings: file.rebindings.clone(),
                    },
                },
            );
            for fact in &file.facts {
                if matches!(fact.kind.as_str(), "function" | "class") {
                    let declaration = Declaration {
                        scope: fact.scope.clone(),
                        key: fact.key.clone(),
                        label: fact.label.clone(),
                        kind: fact.kind.clone(),
                        span: fact.span.clone(),
                        tags: fact.tags.clone(),
                    };
                    resolver
                        .declarations
                        .entry((file.path.clone(), fact.scope.clone(), fact.label.clone()))
                        .or_default()
                        .push(declaration.clone());
                    if fact.tags.iter().any(|t| t == "export-default") && fact.label != "default" {
                        resolver
                            .declarations
                            .entry((file.path.clone(), fact.scope.clone(), "default".into()))
                            .or_default()
                            .push(declaration);
                    }
                    if fact.kind == "class" {
                        let scope = if fact.scope.is_empty() {
                            fact.label.clone()
                        } else {
                            format!("{}::{}", fact.scope, fact.label)
                        };
                        resolver.class_scopes.insert((file.path.clone(), scope));
                    }
                }
                if fact.tags.iter().any(|t| t == "syntax:impl_item") {
                    let scope = if fact.scope.is_empty() {
                        fact.label.clone()
                    } else {
                        format!("{}::{}", fact.scope, fact.label)
                    };
                    resolver.class_scopes.insert((file.path.clone(), scope));
                }
            }
            for import in &file.imports {
                for (local, imported) in &import.bindings {
                    resolver
                        .imports
                        .entry((file.path.clone(), import.scope.clone(), local.clone()))
                        .or_default()
                        .push(ImportBinding {
                            module: import.module.clone(),
                            imported: imported.clone(),
                        });
                }
            }
        }
        resolver
    }

    pub fn paths(&self) -> &BTreeSet<String> {
        &self.paths
    }

    pub fn language(&self, path: &str) -> Option<&str> {
        self.files.get(path).map(|file| file.language.as_str())
    }

    fn declaration(
        &self,
        path: &str,
        scope: &str,
        name: &str,
        exported: bool,
    ) -> Option<&Declaration> {
        let declarations =
            self.declarations
                .get(&(path.to_owned(), scope.to_owned(), name.to_owned()))?;
        if declarations.len() != 1 {
            return None;
        }
        let result = &declarations[0];
        if exported && !result.tags.iter().any(|t| t == "exported") {
            return None;
        }
        Some(result)
    }

    /// Resolves one simple or receiver-qualified spelling to exactly one
    /// declaration, or reports that it cannot.
    pub fn resolve(&self, path: &str, scope: &str, name: &str) -> Option<SymbolRef> {
        let file = self.files.get(path)?;
        self.resolve_in(file, path, scope, name)
    }

    pub fn resolve_declaration(&self, path: &str, scope: &str, name: &str) -> Option<SymbolRef> {
        let declaration = self.declaration(path, scope, name, false)?;
        Some(self.symbol_ref(path, declaration))
    }

    fn symbol_ref(&self, path: &str, declaration: &Declaration) -> SymbolRef {
        let kind = if declaration.kind == "class" {
            SymbolKind::Class
        } else if declaration.scope.contains("::") {
            SymbolKind::Method
        } else {
            SymbolKind::Function
        };
        SymbolRef {
            id: stable_id(&[&self.repository, path, &declaration.key]),
            key: Some(declaration.key.clone()),
            name: declaration.label.clone(),
            kind,
            path: path.to_owned(),
            scope: declaration.scope.clone(),
            span: Some(declaration.span.clone()),
            resolved: true,
            note: "Unique lexical/import binding; runtime dispatch is not guaranteed.".into(),
        }
    }

    // One named binding per hop. Never search other files by basename.
    fn exported_symbol(&self, mut path: String, name: &str) -> Option<SymbolRef> {
        let mut name = name.to_owned();
        let mut visited = BTreeSet::new();
        for _ in 0..16 {
            if !visited.insert((path.clone(), name.clone())) {
                return None;
            }
            let file = self.files.get(&path)?;
            if file.uncertain {
                return None;
            }
            let mut explicit = false;
            if let Some(exports) = file.forwards.get(&name) {
                let [forward] = exports.as_slice() else {
                    return None;
                };
                if self.declaration(&path, "", &name, true).is_some() {
                    return None;
                }
                name.clone_from(&forward.local);
                if let Some(module) = &forward.module {
                    path = resolve_module(
                        &file.language,
                        &path,
                        file.crate_root.as_deref(),
                        module,
                        &self.paths,
                    )?;
                    continue;
                }
                explicit = true;
            }
            if file
                .masks
                .shadows
                .get("")
                .is_some_and(|s| s.contains(&name) || s.contains("*"))
            {
                return None;
            }
            let key = (path.clone(), String::new(), name.clone());
            if let Some(bindings) = self.imports.get(&key) {
                if (!explicit && file.language != "python") || self.declarations.contains_key(&key)
                {
                    return None;
                }
                let [binding] = bindings.as_slice() else {
                    return None;
                };
                path = resolve_module(
                    &file.language,
                    &path,
                    file.crate_root.as_deref(),
                    &binding.module,
                    &self.paths,
                )?;
                name.clone_from(&binding.imported);
                continue;
            }
            let declaration =
                self.declaration(&path, "", &name, !explicit && file.language != "python")?;
            if !explicit
                && name != "default"
                && declaration.tags.iter().any(|t| t == "export-default")
            {
                return None;
            }
            return Some(self.symbol_ref(&path, declaration));
        }
        None
    }

    fn resolve_in(
        &self,
        file: &ResolutionFile,
        path: &str,
        scope: &str,
        name: &str,
    ) -> Option<SymbolRef> {
        if name
            .chars()
            .any(|c| !c.is_alphanumeric() && !matches!(c, '_' | '.' | ':'))
        {
            return None;
        }
        let parts: Vec<_> = name.split(['.', ':']).filter(|x| !x.is_empty()).collect();
        let first = *parts.first()?;
        let receiver_syntax = match file.language.as_str() {
            "python" => matches!(first, "self" | "cls" | "this") && name.contains('.'),
            "javascript" | "typescript" | "tsx" => first == "this" && name.starts_with("this."),
            "rust" => {
                (first == "self" && name.starts_with("self."))
                    || (first == "Self" && name.starts_with("Self::"))
            }
            _ => false,
        };
        if parts.len() == 2 && receiver_syntax {
            let class_scope = scope.rsplit_once("::").map(|(s, _)| s)?;
            if self
                .class_scopes
                .contains(&(path.to_owned(), class_scope.to_owned()))
            {
                let method = scope.rsplit_once("::")?.1;
                let declaration = self.declaration(path, class_scope, method, false)?;
                if file.language == "python" {
                    if !declaration
                        .tags
                        .contains(&format!("receiver_parameter:{first}"))
                        || file
                            .masks
                            .rebindings
                            .get(scope)
                            .is_some_and(|names| names.contains(first))
                        || self.imports.contains_key(&(
                            path.to_owned(),
                            scope.to_owned(),
                            first.to_owned(),
                        ))
                    {
                        return None;
                    }
                    for decorator in declaration
                        .tags
                        .iter()
                        .filter_map(|tag| tag.strip_prefix("receiver_decorator:"))
                    {
                        if ["", class_scope].into_iter().any(|scope| {
                            file.masks
                                .shadows
                                .get(scope)
                                .is_some_and(|names| names.contains(decorator))
                                || self.declarations.contains_key(&(
                                    path.to_owned(),
                                    scope.to_owned(),
                                    decorator.to_owned(),
                                ))
                                || self.imports.contains_key(&(
                                    path.to_owned(),
                                    scope.to_owned(),
                                    decorator.to_owned(),
                                ))
                        }) {
                            return None;
                        }
                    }
                } else if matches!(file.language.as_str(), "javascript" | "typescript" | "tsx")
                    && !declaration
                        .tags
                        .contains(&"syntax:method_definition".into())
                    && !declaration.tags.contains(&"syntax:arrow_function".into())
                {
                    return None;
                }
                let target = self.declaration(path, class_scope, parts[1], false)?;
                return Some(self.symbol_ref(path, target));
            }
        }
        let mut current = scope.to_owned();
        loop {
            // Method bodies do not lexically inherit class/impl member bindings.
            if !self
                .class_scopes
                .contains(&(path.to_owned(), current.clone()))
            {
                if file
                    .masks
                    .shadows
                    .get(&current)
                    .is_some_and(|s| s.contains(first) || s.contains("*"))
                {
                    return None;
                }
                if parts.len() == 1
                    && let Some(declarations) =
                        self.declarations
                            .get(&(path.to_owned(), current.clone(), first.to_owned()))
                {
                    if declarations.len() != 1
                        || self.imports.contains_key(&(
                            path.to_owned(),
                            current.clone(),
                            first.to_owned(),
                        ))
                    {
                        return None;
                    }
                    return Some(self.symbol_ref(path, &declarations[0]));
                }
                if let Some(bindings) =
                    self.imports
                        .get(&(path.to_owned(), current.clone(), first.to_owned()))
                {
                    if bindings.len() != 1 {
                        return None;
                    }
                    let binding = &bindings[0];
                    if file.language == "rust"
                        && parts.len() == 2
                        && binding.imported != "*"
                        && !binding.module.is_empty()
                    {
                        let module = format!("{}::{}", binding.module, binding.imported);
                        let target = resolve_module(
                            "rust",
                            path,
                            file.crate_root.as_deref(),
                            &module,
                            &self.paths,
                        )?;
                        let parent = resolve_module(
                            "rust",
                            path,
                            file.crate_root.as_deref(),
                            &binding.module,
                            &self.paths,
                        )?;
                        if self.declarations.contains_key(&(
                            parent.clone(),
                            String::new(),
                            binding.imported.clone(),
                        )) {
                            return None;
                        }
                        let declarations =
                            self.imports
                                .get(&(parent, String::new(), binding.imported.clone()))?;
                        if !matches!(declarations.as_slice(),[item] if item.imported=="*") {
                            return None;
                        }
                        return self.exported_symbol(target, parts[1]);
                    }
                    if file.language == "python"
                        && binding.imported != "*"
                        && parts.len() == 2
                        && binding.module.chars().all(|c| c == '.')
                    {
                        let module = format!("{}{}", binding.module, binding.imported);
                        let target = resolve_module("python", path, None, &module, &self.paths)?;
                        return self.exported_symbol(target, parts[1]);
                    }
                    let target = resolve_module(
                        &file.language,
                        path,
                        file.crate_root.as_deref(),
                        &binding.module,
                        &self.paths,
                    )?;
                    let requested = if binding.imported == "*" {
                        if file.language == "python"
                            && name
                                .rsplit_once('.')
                                .is_some_and(|(module, _)| module == binding.module)
                        {
                            *parts.last()?
                        } else if parts.len() == 2
                            && (file.language != "python"
                                || !binding.module.starts_with(&format!("{first}.")))
                        {
                            parts[1]
                        } else {
                            return None;
                        }
                    } else {
                        if parts.len() != 1 {
                            return None;
                        }
                        binding.imported.as_str()
                    };
                    return self.exported_symbol(target, requested);
                }
            }
            if current.is_empty() {
                break;
            }
            current = current
                .rsplit_once("::")
                .map(|(s, _)| s.to_owned())
                .unwrap_or_default();
        }
        if file.language == "rust"
            && parts.len() >= 2
            && matches!(parts[0], "crate" | "self" | "super")
        {
            let module = parts[..parts.len() - 1].join("::");
            let target = resolve_module(
                &file.language,
                path,
                file.crate_root.as_deref(),
                &module,
                &self.paths,
            )?;
            return self.exported_symbol(target, parts.last()?);
        }
        None
    }
}

fn build_graph(
    graph: &mut Graph,
    files: &[ParsedFile],
    options: &AnalyzeOptions,
) -> Result<SymbolResolver> {
    let mut ids = BTreeMap::new();
    let mut file_ids = BTreeMap::new();
    let resolver = SymbolResolver::new(&graph.repository, files);
    let paths = resolver.paths();
    for file in files {
        if cancelled(options) {
            bail!("analysis cancelled");
        }
        let file_id = stable_id(&[&graph.repository, "file", &file.path]);
        graph.add_node(new_node(
            graph,
            NodeDraft {
                id: file_id.clone(),
                label: file.path.clone(),
                kind: NodeKind::File,
                level: 4,
                source: Some(file.file_span.clone()),
                summary: format!("{} source file", file.language),
                hash: file.source_hash.clone(),
                language: Some(file.language.clone()),
                tags: vec![],
            },
        ));
        file_ids.insert(file.path.clone(), file_id.clone());
        for fact in &file.facts {
            let id = stable_id(&[&graph.repository, &file.path, &fact.key]);
            ids.insert((file.path.clone(), fact.key.clone()), id.clone());
            graph.add_node(new_node(
                graph,
                NodeDraft {
                    id,
                    label: fact.label.clone(),
                    kind: node_kind(&fact.kind),
                    level: if matches!(fact.kind.as_str(), "statement" | "expression") {
                        6
                    } else {
                        5
                    },
                    source: Some(fact.span.clone()),
                    summary: fact.summary.clone(),
                    hash: fact.body.clone(),
                    language: Some(file.language.clone()),
                    tags: fact.tags.clone(),
                },
            ));
        }
    }
    for file in files {
        if cancelled(options) {
            bail!("analysis cancelled");
        }
        let file_id = &file_ids[&file.path];
        for fact in &file.facts {
            let id = &ids[&(file.path.clone(), fact.key.clone())];
            let parent = ids
                .get(&(file.path.clone(), fact.parent.clone()))
                .unwrap_or(file_id);
            graph.add_edge(
                parent,
                id,
                Relation::Contains,
                Evidence::observed("syntax containment", vec![fact.span.clone()]),
            );
        }
        for import in &file.imports {
            if let Some(target) = resolve_module(
                &file.language,
                &file.path,
                file.crate_root.as_deref(),
                &import.module,
                paths,
            )
            .and_then(|p| file_ids.get(&p))
            {
                graph.add_edge(
                    file_id,
                    target,
                    Relation::Imports,
                    Evidence::observed("local module import", vec![import.span.clone()]),
                );
            } else {
                graph.diagnostics.push(Diagnostic {
                    code: "unresolved_import".into(),
                    message: format!(
                        "Import {} is external, ambiguous, or unsupported",
                        compact(&import.module)
                    ),
                    path: Some(file.path.clone()),
                });
            }
        }
        let mut hint_counts = BTreeMap::new();
        for call in &file.calls {
            if cancelled(options) {
                bail!("analysis cancelled");
            }
            let caller = ids
                .get(&(file.path.clone(), call.owner.clone()))
                .unwrap_or(file_id);
            let target = if file.diagnostics.iter().any(|d| d.code == "syntax_error") {
                None
            } else {
                resolver.resolve(&file.path, &call.scope, &call.spelling)
            };
            if let Some(target) = target
                .and_then(|symbol| symbol.key.map(|key| (symbol.path, key)))
                .and_then(|key| ids.get(&key))
            {
                let mut evidence = Evidence::inferred(
                    "lexical/import binding; static target, runtime dispatch not guaranteed",
                    vec![call.span.clone()],
                );
                // Graph merges sites of the same pair. Bind each hint to its site.
                let count = hint_counts.entry((caller, target)).or_insert(0usize);
                if *count < 32 && call.spelling.len() <= 128 {
                    *count += 1;
                    evidence.note =
                        format!("{} {} {}", call.span.start_byte, call.spelling, call.usage);
                }
                graph.add_edge(caller, target, Relation::Calls, evidence);
            } else {
                graph.diagnostics.push(Diagnostic {
                    code: "unresolved_call".into(),
                    message: format!(
                        "{} at line {} has no proven static target",
                        compact(&call.spelling),
                        call.span.start_line
                    ),
                    path: Some(file.path.clone()),
                });
            }
        }
        for reference in &file.references {
            if cancelled(options) {
                bail!("analysis cancelled");
            }
            if !file.diagnostics.iter().any(|d| d.code == "syntax_error")
                && let Some(target) = resolver
                    .resolve(&file.path, &reference.scope, &reference.name)
                    .and_then(|symbol| {
                        symbol
                            .key
                            .map(|key| (symbol.path, key))
                            .and_then(|key| ids.get(&key))
                    })
                && let Some(owner) = ids
                    .get(&(file.path.clone(), reference.owner.clone()))
                    .or_else(|| reference.owner.is_empty().then_some(file_id))
                && owner != target
            {
                graph.add_edge(
                    owner,
                    target,
                    Relation::References,
                    Evidence::inferred("lexical symbol reference", vec![reference.span.clone()]),
                );
            }
        }
        for relationship in &file.type_relations {
            let source = if relationship.source_key.is_empty() {
                resolver
                    .resolve(&file.path, &relationship.scope, &relationship.source_name)
                    .and_then(|symbol| {
                        symbol
                            .key
                            .map(|key| (symbol.path, key))
                            .and_then(|key| ids.get(&key))
                    })
            } else {
                ids.get(&(file.path.clone(), relationship.source_key.clone()))
            };
            let target = resolver
                .resolve(&file.path, &relationship.scope, &relationship.target_name)
                .and_then(|symbol| {
                    symbol
                        .key
                        .map(|key| (symbol.path, key))
                        .and_then(|key| ids.get(&key))
                });
            if let (Some(source), Some(target)) = (source, target)
                && graph.nodes[source].kind == NodeKind::Class
                && graph.nodes[target].kind == NodeKind::Class
            {
                graph.add_edge(
                    source,
                    target,
                    if relationship.implements {
                        Relation::Implements
                    } else {
                        Relation::References
                    },
                    Evidence::observed(
                        if relationship.implements {
                            "declared implementation; lexical type binding"
                        } else {
                            "declared base type; lexical type binding"
                        },
                        vec![relationship.span.clone()],
                    ),
                );
            } else {
                graph.diagnostics.push(Diagnostic {
                    code: "unresolved_type_relation".into(),
                    message: format!(
                        "Declared type relation to {} has no unambiguous local target",
                        compact(&relationship.target_name)
                    ),
                    path: Some(file.path.clone()),
                });
            }
        }
    }
    Ok(resolver)
}

/// One source unit supplied by a platform host. `crate_root` is the repository-
/// relative directory a Rust crate's `src` lives in, resolved by the host from
/// the same `Cargo.toml` evidence the native scanner uses.
#[derive(Debug, Clone)]
pub struct SourceFile {
    pub path: String,
    pub source: String,
    pub crate_root: Option<String>,
}

pub fn supported_language(path: &str) -> Option<&'static str> {
    match Path::new(path).extension()?.to_str()? {
        "py" => Some("python"),
        "rs" => Some("rust"),
        "js" | "mjs" | "cjs" | "jsx" => Some("javascript"),
        "ts" | "mts" | "cts" => Some("typescript"),
        "tsx" => Some("tsx"),
        _ => None,
    }
}

fn safe_relative_path(path: &str) -> bool {
    !path.is_empty()
        && !path.contains('\\')
        && !path.contains(':')
        && Path::new(path)
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
}

/// Platform-neutral analysis over already-supplied sources. This is the shared
/// browser/native contract: no filesystem walk, cache or process access.
pub fn analyze_sources(
    repository: &str,
    revision: &str,
    files: &[SourceFile],
    options: &AnalyzeOptions,
) -> Result<Graph> {
    analyze_sources_with_resolver(repository, revision, files, options).map(|(graph, _)| graph)
}

/// Builds the repository graph and returns the same owned symbol index that
/// learning queries use, so graph edges and token bindings cannot diverge.
pub fn analyze_sources_with_resolver(
    repository: &str,
    revision: &str,
    files: &[SourceFile],
    options: &AnalyzeOptions,
) -> Result<(Graph, SymbolResolver)> {
    let mut index = SourceIndex::default();
    index.extend(files, options)?;
    index.snapshot(repository, revision, options)
}

/// Parsed file facts retained across graph checkpoints. Resolution runs against
/// every accepted file together because a new declaration can change bindings.
#[derive(Default)]
pub struct SourceIndex {
    parsed: Vec<ParsedFile>,
    stats: glyphibe_core::ScanStats,
    diagnostics: Vec<Diagnostic>,
    extracted_items: usize,
    node_bound: usize,
    edge_bound: usize,
    attempted: usize,
    stopped: bool,
}

impl SourceIndex {
    pub fn extend(&mut self, files: &[SourceFile], options: &AnalyzeOptions) -> Result<()> {
        self.extend_bounded(files, options, usize::MAX, usize::MAX)
    }

    /// Count prospective edges before resolving calls. An unproven binding
    /// consumes admission budget even if it ultimately becomes a diagnostic.
    pub fn extend_bounded(
        &mut self,
        files: &[SourceFile],
        options: &AnalyzeOptions,
        max_nodes: usize,
        max_edges: usize,
    ) -> Result<()> {
        if options.max_files == 0
            || options.max_file_bytes == 0
            || options.max_total_bytes == 0
            || options.max_graph_nodes == 0
        {
            bail!("scan limits must be positive");
        }
        let total = self.stats.discovered_files.saturating_add(files.len());
        if total > options.max_files {
            bail!("file limit exceeded ({})", options.max_files);
        }
        self.stats.discovered_files = total;
        for file in files {
            if cancelled(options) {
                bail!("analysis cancelled");
            }
            if self.stopped {
                break;
            }
            self.attempted += 1;
            if !safe_relative_path(&file.path) {
                self.stats.skipped_files += 1;
                self.diagnostics.push(Diagnostic {
                    code: "unsafe_path".into(),
                    message: "Repository path is not a safe relative path".into(),
                    path: None,
                });
                continue;
            }
            if supported_language(&file.path).is_none() {
                self.stats.skipped_files += 1;
                self.diagnostics.push(Diagnostic {
                    code: "unsupported_language".into(),
                    message: "File type is not analyzed by the local parser".into(),
                    path: Some(file.path.clone()),
                });
                continue;
            }
            let bytes = file.source.len() as u64;
            if bytes > options.max_file_bytes {
                self.stats.skipped_files += 1;
                self.diagnostics.push(Diagnostic {
                    code: "file_skipped".into(),
                    message: "File exceeds the per-file byte budget".into(),
                    path: Some(file.path.clone()),
                });
                continue;
            }
            if self.stats.source_bytes.saturating_add(bytes) > options.max_total_bytes {
                self.diagnostics.push(Diagnostic {
                    code: "coverage_limit".into(),
                    message: "Cumulative source byte budget reached; later files were not analyzed"
                        .into(),
                    path: None,
                });
                self.stopped = true;
                break;
            }
            match parse_source(&file.path, &file.source, options) {
                Ok(mut data) => {
                    data.crate_root = file.crate_root.clone();
                    let count = 1 + data.facts.len() + data.calls.len() + data.references.len();
                    if self.extracted_items.saturating_add(count) > options.max_graph_nodes {
                        self.diagnostics.push(Diagnostic {
                            code: "coverage_limit".into(),
                            message: "Extraction budget reached before this file".into(),
                            path: Some(file.path.clone()),
                        });
                        self.stopped = true;
                        break;
                    }
                    let file_nodes = 1 + data.facts.len();
                    let file_edges = data.facts.len()
                        + data.imports.len()
                        + data.calls.len()
                        + data.references.len()
                        + data.type_relations.len();
                    if self.node_bound.saturating_add(file_nodes) > max_nodes
                        || self.edge_bound.saturating_add(file_edges) > max_edges
                    {
                        self.diagnostics.push(Diagnostic {
                            code: "coverage_limit".into(),
                            message: "Graph node or potential edge budget reached before this file"
                                .into(),
                            path: Some(file.path.clone()),
                        });
                        self.stopped = true;
                        break;
                    }
                    self.node_bound += file_nodes;
                    self.edge_bound += file_edges;
                    self.extracted_items += count;
                    self.stats.source_bytes += bytes;
                    self.stats.parsed_files += 1;
                    self.diagnostics.extend(data.diagnostics.iter().cloned());
                    self.parsed.push(data);
                }
                Err(error) => {
                    if cancelled(options) {
                        return Err(error);
                    }
                    self.stats.skipped_files += 1;
                    self.diagnostics.push(Diagnostic {
                        code: "parse_failed".into(),
                        message: format!("File was not parsed: {error}"),
                        path: Some(file.path.clone()),
                    });
                }
            }
            if let Some(progress) = &options.progress {
                progress(ScanProgress {
                    phase: "parse".into(),
                    completed: self.attempted,
                    total,
                    path: Some(file.path.clone()),
                });
            }
        }
        Ok(())
    }

    pub fn snapshot(
        &self,
        repository: &str,
        revision: &str,
        options: &AnalyzeOptions,
    ) -> Result<(Graph, SymbolResolver)> {
        let mut graph = Graph::new(repository, revision);
        graph.stats = self.stats.clone();
        graph.diagnostics = self.diagnostics.clone();
        let resolver = build_graph(&mut graph, &self.parsed, options)?;
        graph.validate()?;
        Ok((graph, resolver))
    }
}

#[cfg(test)]
mod tests;
