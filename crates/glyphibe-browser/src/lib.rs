// SPDX-License-Identifier: MPL-2.0
//! Browser Graph API over the shared Rust analysis kernel.
//!
//! The extension never reimplements parsing or graph semantics. It sends source
//! units through this JSON ABI and receives the same evidence-bearing graph the
//! native interfaces use. All state lives in WASM linear memory owned by a
//! dedicated Web Worker; no filesystem, network or SQLite access happens here.
mod graph_view;

use anyhow::{Context as _, Result, bail};
use glyphibe_core::{Direction, Graph, Relation};
use glyphibe_learning::{
    CapabilityRequest, ExplainRequest, LearningEngine, ProjectRequest, RegisterSource,
    TargetRequest,
};
use glyphibe_parser::{AnalyzeOptions, SourceFile};
use serde_json::{Value, json};
use std::cell::RefCell;
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

const MAX_INPUT_BYTES: usize = 64 * 1024 * 1024;

#[derive(Default)]
struct State {
    session: Option<Session>,
    graph: Option<glyphibe_core::SpectrumSnapshot>,
    views: graph_view::Views,
    pending_learning: Option<(glyphibe_parser::SymbolResolver, Vec<SourceFile>)>,
    learning: Option<LearningEngine>,
    fast_learning: Option<LearningEngine>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct GraphLimits {
    files: usize,
    file_bytes: u64,
    total_bytes: u64,
    extraction_items: usize,
    nodes: usize,
    edges: usize,
}

struct Session {
    repository: String,
    revision: String,
    files: Vec<SourceFile>,
    queued_bytes: usize,
    paths: std::collections::BTreeSet<String>,
    indexed: usize,
    index: glyphibe_parser::SourceIndex,
    limits: Option<GraphLimits>,
    cancel: Arc<AtomicBool>,
}

thread_local! {
    static STATE: RefCell<State> = RefCell::new(State::default());
}

#[unsafe(no_mangle)]
pub extern "C" fn gb_alloc(len: usize) -> *mut u8 {
    let mut buffer = Vec::<u8>::with_capacity(len);
    let pointer = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    pointer
}

/// # Safety
/// `pointer` must come from `gb_alloc` and `len` must be its allocation size.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gb_free(pointer: *mut u8, len: usize) {
    if !pointer.is_null() && len > 0 {
        unsafe {
            drop(Vec::from_raw_parts(pointer, 0, len));
        }
    }
}

/// # Safety
/// `pointer` must be a response returned by `gb_call` that has not been released.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gb_release(pointer: *mut u8) {
    if pointer.is_null() {
        return;
    }
    unsafe {
        let prefix = std::slice::from_raw_parts(pointer, 4);
        let len = u32::from_le_bytes([prefix[0], prefix[1], prefix[2], prefix[3]]) as usize;
        let slice = std::slice::from_raw_parts_mut(pointer, 4 + len);
        drop(Box::from_raw(slice as *mut [u8]));
    }
}

/// Dispatch one Graph API call. Returns a length-prefixed UTF-8 JSON envelope.
///
/// # Safety
/// Method and payload pointers must reference readable buffers of the given
/// lengths for the duration of the call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gb_call(
    method_pointer: *const u8,
    method_len: usize,
    payload_pointer: *const u8,
    payload_len: usize,
) -> *mut u8 {
    let method = if method_len == 0 || method_len > 256 {
        Err(anyhow::anyhow!("invalid method"))
    } else {
        std::str::from_utf8(unsafe { std::slice::from_raw_parts(method_pointer, method_len) })
            .context("method must be UTF-8")
            .map(str::to_owned)
    };
    let payload = if payload_len == 0 {
        Ok(Vec::new())
    } else if payload_len > MAX_INPUT_BYTES {
        Err(anyhow::anyhow!("payload exceeds the 64 MiB limit"))
    } else {
        Ok(unsafe { std::slice::from_raw_parts(payload_pointer, payload_len) }.to_vec())
    };
    let result = match (method, payload) {
        (Ok(method), Ok(payload)) => dispatch(&method, &payload),
        (Err(error), _) | (_, Err(error)) => Err(error),
    };
    respond(result)
}

fn respond(result: Result<Value>) -> *mut u8 {
    let bytes = match result {
        Ok(data) => {
            #[derive(serde::Serialize)]
            struct Success {
                ok: bool,
                data: Value,
            }
            serde_json::to_vec(&Success { ok: true, data })
        }
        Err(error) => serde_json::to_vec(&json!({"ok": false, "error": format!("{error:#}")})),
    }
    .unwrap_or_else(|_| b"{\"ok\":false,\"error\":\"serialization failed\"}".to_vec());
    let mut output = Vec::with_capacity(4 + bytes.len());
    output.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
    output.extend_from_slice(&bytes);
    let boxed = output.into_boxed_slice();
    Box::into_raw(boxed) as *mut u8
}

fn dispatch(method: &str, payload: &[u8]) -> Result<Value> {
    let payload = if payload.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(payload).context("payload must be JSON")?
    };
    match method {
        "version" => Ok(json!({
            "version": env!("CARGO_PKG_VERSION"),
            "schemaVersion": glyphibe_core::SCHEMA_VERSION,
            "languages": ["python", "rust", "javascript", "typescript", "tsx"],
        })),
        "graph/spectrum" => STATE.with(|state| {
            let state = state.borrow();
            let graph = state
                .graph
                .as_ref()
                .context("no analyzed graph in session")?;
            let line = payload
                .get("line")
                .map(|_| arg_usize(&payload, "line", 0))
                .transpose()?;
            graph.spectrum(
                payload.get("path").and_then(Value::as_str),
                line,
                payload.get("diff").and_then(Value::as_str),
                arg_u8(&payload, "hops", 3)?,
            )
        }),
        "session/new" => session_new(&payload),
        "session/add" => session_add(&payload),
        "session/cancel" => session_cancel(),
        "session/finish" => session_finish(&payload, true),
        "session/checkpoint" => session_finish(&payload, false),
        "learning/session/open" => learning_open(&payload),
        "learning/cache_stats" => with_learning(|engine| {
            let (syntax, files, ranges) = engine.cache_counts();
            Ok(json!({"preparedSources": syntax, "learningFiles": files, "ranges": ranges}))
        }),
        "learning/capabilities" => with_learning(|engine| {
            let capability: CapabilityRequest =
                serde_json::from_value(payload.clone()).context("invalid capability request")?;
            Ok(serde_json::to_value(engine.capabilities(capability)?)?)
        }),
        "learning/snapshot" => with_learning(|engine| {
            let path = arg_str(&payload, "path")?;
            let snapshot = engine
                .snapshot(path)
                .context("file is not in the current snapshot")?;
            Ok(serde_json::to_value(snapshot)?)
        }),
        "learning/register" => with_learning(|engine| {
            let source: RegisterSource =
                serde_json::from_value(payload.clone()).context("invalid learning source")?;
            engine.register_source(source)?;
            Ok(json!({"registered": true}))
        }),
        "learning/semantic_diff" => {
            let request = serde_json::from_value(payload.clone()).context("invalid diff query")?;
            Ok(serde_json::to_value(glyphibe_learning::semantic_diff(
                request,
            )?)?)
        }
        "learning/semantics" => with_learning(|engine| {
            let request =
                serde_json::from_value(payload.clone()).context("invalid semantic query")?;
            Ok(serde_json::to_value(engine.semantics(request)?)?)
        }),
        "learning/inspect" => with_learning(|engine| {
            let request: TargetRequest =
                serde_json::from_value(payload.clone()).context("invalid learning target")?;
            Ok(serde_json::to_value(engine.inspect(request)?)?)
        }),
        "learning/range" => with_learning(|engine| {
            let request: glyphibe_core::AnalysisScopeRequest =
                serde_json::from_value(payload.clone())
                    .context("invalid analysis scope request")?;
            let mut range = serde_json::to_value(engine.analyze_scope(request)?)?;
            range["cache_hit"] = Value::Bool(engine.last_range_cache_hit());
            Ok(range)
        }),
        "learning/project" => with_learning(|engine| {
            let request: ProjectRequest =
                serde_json::from_value(payload.clone()).context("invalid projection request")?;
            Ok(serde_json::to_value(engine.project(request)?)?)
        }),
        "learning/zoomIn" => with_learning(|engine| {
            let anchor = anchor_arg(&payload)?;
            let limit = arg_usize(&payload, "limit", 80).ok();
            Ok(serde_json::to_value(engine.zoom_in(anchor, limit)?)?)
        }),
        "learning/zoomOut" => with_learning(|engine| {
            let anchor = anchor_arg(&payload)?;
            let limit = arg_usize(&payload, "limit", 80).ok();
            Ok(serde_json::to_value(engine.zoom_out(anchor, limit)?)?)
        }),
        "learning/explain" => with_learning(|engine| {
            let request: ExplainRequest =
                serde_json::from_value(payload.clone()).context("invalid explanation request")?;
            Ok(serde_json::to_value(engine.explain(request)?)?)
        }),
        "learning/related" => with_learning(|engine| {
            let anchor = anchor_arg(&payload)?;
            if payload.get("references").and_then(Value::as_bool) == Some(true) {
                return Ok(serde_json::to_value(engine.local_references(&anchor)?)?);
            }
            Ok(serde_json::to_value(engine.related(&anchor)?)?)
        }),
        "learning/evidence" => with_learning(|engine| {
            let anchor = anchor_arg(&payload)?;
            Ok(serde_json::to_value(engine.evidence(&anchor)?)?)
        }),
        "session/reset" => {
            STATE.with(|state| *state.borrow_mut() = State::default());
            Ok(json!({"reset": true}))
        }
        "graph"
        | "graph/summary"
        | "graph/nodes_page"
        | "graph/edges_page"
        | "graph/file_graph"
        | "neighbors"
        | "graph/related_symbols" => STATE.with(|state| {
            let state = state.borrow();
            let graph = state
                .graph
                .as_ref()
                .map(glyphibe_core::SpectrumSnapshot::graph)
                .context("no analyzed graph in session")?;
            state.views.query(method, graph, &payload)
        }),
        "explain" => with_graph(|graph| {
            let node = arg_str(&payload, "nodeId")?;
            let depth = arg_u8(&payload, "depth", 2)?;
            let language = payload
                .get("language")
                .and_then(Value::as_str)
                .unwrap_or("en");
            let explanation = glyphibe_explain::explain(graph, node, depth, language)?;
            Ok(serde_json::to_value(explanation)?)
        }),
        "search" => with_graph(|graph| {
            let query = arg_str(&payload, "query")?;
            let limit = arg_usize(&payload, "limit", 100)?;
            let nodes: Vec<Value> = graph
                .search(query, limit)
                .into_iter()
                .map(node_ref)
                .collect();
            Ok(json!({"query": query, "nodes": nodes}))
        }),
        "impact" => with_graph(|graph| {
            let node = arg_str(&payload, "nodeId")?;
            let direction = direction(&payload)?;
            let hops = arg_u8(&payload, "hops", 2)?;
            Ok(serde_json::to_value(graph.impact(node, direction, hops)?)?)
        }),
        "reachable" => with_graph(|graph| {
            let node = arg_str(&payload, "nodeId")?;
            let direction = direction(&payload)?;
            let hops = arg_u8(&payload, "hops", 2)?;
            let relations = payload
                .get("relations")
                .and_then(Value::as_array)
                .map(|values| {
                    values
                        .iter()
                        .filter_map(Value::as_str)
                        .filter_map(relation)
                        .collect::<Vec<_>>()
                })
                .filter(|values| !values.is_empty())
                .unwrap_or_else(|| {
                    vec![
                        Relation::Calls,
                        Relation::Imports,
                        Relation::References,
                        Relation::DependsOn,
                        Relation::Implements,
                    ]
                });
            Ok(serde_json::to_value(
                graph.reachable(node, direction, hops, &relations, 50_000)?,
            )?)
        }),
        "hierarchy" => with_graph(|graph| {
            let node = arg_str(&payload, "nodeId")?;
            let upward = payload
                .get("upward")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let hops = arg_u8(&payload, "hops", 6)?;
            Ok(serde_json::to_value(graph.hierarchy(node, upward, hops)?)?)
        }),
        "mappings" => with_graph(|graph| {
            let node = arg_str(&payload, "nodeId")?;
            Ok(serde_json::to_value(graph.mappings(node)?)?)
        }),
        "cycles" => with_graph(|graph| Ok(json!({"cycles": glyphibe_analysis::cycles(graph)}))),
        "resolveSelection" => with_graph(|graph| resolve_selection(graph, &payload)),
        "knowledge/search" => {
            let query = arg_str(&payload, "query")?;
            let registry = glyphibe_knowledge::registry();
            let concepts: Vec<Value> = registry
                .search(query)
                .into_iter()
                .map(|concept| serde_json::to_value(concept).unwrap_or(Value::Null))
                .collect();
            Ok(json!({"concepts": concepts}))
        }
        "knowledge/path" => {
            let id = arg_str(&payload, "conceptId")?;
            let registry = glyphibe_knowledge::registry();
            let path = registry.learning_path(id)?;
            let concepts: Vec<Value> = path
                .iter()
                .filter_map(|concept| registry.get(concept))
                .map(|concept| serde_json::to_value(concept).unwrap_or(Value::Null))
                .collect();
            Ok(json!({"path": path, "concepts": concepts}))
        }
        other => bail!("unknown method: {other}"),
    }
}

/// Register the observed source without parsing it or disturbing a graph in progress.
fn learning_open(payload: &Value) -> Result<Value> {
    let repository = arg_str(payload, "repository")?;
    let revision = arg_str(payload, "revision")?;
    if repository.is_empty()
        || revision.is_empty()
        || repository.len() > 512
        || revision.len() > 512
    {
        bail!("invalid learning session identity");
    }
    let file = payload.get("file").context("file is required")?;
    let path = arg_str(file, "path")?;
    let source = arg_str(file, "source")?;
    if source.len() > 2 * 1024 * 1024 || path.len() > 4096 {
        bail!("learning source exceeds the file budget");
    }
    let mut snapshot = glyphibe_core::SourceSnapshot::new(repository, revision, path, source);
    snapshot.complete = file
        .get("complete")
        .map(|v| v.as_bool().context("invalid completeness"))
        .transpose()?
        .unwrap_or(true);
    if let Some(ranges) = file.get("observedRanges") {
        snapshot.observed_ranges =
            serde_json::from_value(ranges.clone()).context("invalid observed ranges")?;
    }
    if !snapshot.complete {
        snapshot.note = "Only the reported lines of the page snapshot were observed.".into();
    }
    let engine = LearningEngine::for_source(
        repository,
        revision,
        RegisterSource {
            path: path.to_owned(),
            source: source.to_owned(),
            snapshot: Some(snapshot.clone()),
        },
    )?;
    STATE.with(|state| state.borrow_mut().fast_learning = Some(engine));
    Ok(serde_json::to_value(snapshot)?)
}

fn with_learning(result: impl FnOnce(&mut LearningEngine) -> Result<Value>) -> Result<Value> {
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        if let Some(engine) = state.fast_learning.as_mut() {
            return result(engine);
        }
        if let Some((resolver, files)) = state.pending_learning.take() {
            let graph = state
                .graph
                .as_ref()
                .map(glyphibe_core::SpectrumSnapshot::graph)
                .context("no analyzed graph in session")?;
            let sources = files
                .into_iter()
                .map(|file| RegisterSource {
                    path: file.path,
                    source: file.source,
                    snapshot: None,
                })
                .collect();
            state.learning = Some(LearningEngine::new(
                &graph.repository,
                &graph.revision,
                resolver,
                graph,
                sources,
            )?);
        }
        let engine = state
            .learning
            .as_mut()
            .context("no learning snapshot in session")?;
        result(engine)
    })
}

fn anchor_arg(payload: &Value) -> Result<glyphibe_core::LearningAnchor> {
    serde_json::from_value(
        payload
            .get("anchor")
            .cloned()
            .context("anchor is required")?,
    )
    .context("invalid learning anchor")
}

fn with_graph(result: impl FnOnce(&Graph) -> Result<Value>) -> Result<Value> {
    STATE.with(|state| {
        let state = state.borrow();
        let graph = state
            .graph
            .as_ref()
            .map(glyphibe_core::SpectrumSnapshot::graph)
            .context("no analyzed graph in session")?;
        result(graph)
    })
}

fn session_new(payload: &Value) -> Result<Value> {
    let repository = arg_str(payload, "repository")?.to_owned();
    let revision = payload
        .get("revision")
        .and_then(Value::as_str)
        .unwrap_or("unversioned")
        .to_owned();
    if repository.is_empty() || repository.len() > 512 || revision.len() > 512 {
        bail!("invalid graph session identity");
    }
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        state.session = Some(Session {
            repository,
            revision,
            files: Vec::new(),
            queued_bytes: 0,
            paths: Default::default(),
            indexed: 0,
            index: Default::default(),
            limits: None,
            cancel: Arc::new(AtomicBool::new(false)),
        });
        state.graph = None;
        state.views = Default::default();
        state.learning = None;
        state.pending_learning = None;
    });
    Ok(json!({"created": true}))
}

fn session_add(payload: &Value) -> Result<Value> {
    let files = payload
        .get("files")
        .and_then(Value::as_array)
        .context("files array is required")?;
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        let session = state.session.as_mut().context("create a session first")?;
        if session.cancel.load(Ordering::Relaxed) {
            bail!("session was cancelled");
        }
        let before = session.files.len();
        if before.saturating_add(files.len()) > 20_000 {
            bail!("queued file count exceeds session limit");
        }
        let mut batch = Vec::with_capacity(files.len());
        let mut new_paths = std::collections::BTreeSet::new();
        let mut bytes = 0usize;
        for file in files {
            let path = arg_str(file, "path")?;
            let source = arg_str(file, "source")?;
            if path.len() > 4096 {
                bail!("repository path exceeds 4096 bytes");
            }
            if session.paths.contains(path) || !new_paths.insert(path.to_owned()) {
                bail!("duplicate path in graph session");
            }
            bytes = bytes.saturating_add(source.len());
            if session.queued_bytes.saturating_add(bytes) > 268_435_456 {
                bail!("queued source exceeds session byte limit");
            }
            batch.push(SourceFile {
                path: path.into(),
                source: source.into(),
                crate_root: file
                    .get("crateRoot")
                    .and_then(Value::as_str)
                    .map(str::to_owned),
            });
        }
        session.paths.append(&mut new_paths);
        session.files.extend(batch);
        session.queued_bytes += bytes;
        Ok(json!({
            "accepted": session.files.len() - before,
            "queued": session.files.len(),
            "bytes": bytes,
        }))
    })
}

fn session_cancel() -> Result<Value> {
    STATE.with(|state| {
        let state = state.borrow();
        if let Some(session) = &state.session {
            session.cancel.store(true, Ordering::Relaxed);
        }
    });
    Ok(json!({"cancelled": true}))
}

fn session_finish(payload: &Value, finish: bool) -> Result<Value> {
    let max_files = arg_usize(payload, "maxFiles", 20_000)?.min(20_000);
    let max_file_bytes = arg_u64(payload, "maxFileBytes", 2_097_152)?;
    let max_total_bytes = arg_u64(payload, "maxTotalBytes", 268_435_456)?.min(268_435_456);
    let max_graph_nodes = arg_usize(payload, "maxGraphNodes", 250_000)?.min(250_000);
    let limits = GraphLimits {
        files: max_files,
        file_bytes: max_file_bytes,
        total_bytes: max_total_bytes,
        extraction_items: max_graph_nodes,
        nodes: arg_usize(payload, "maxNodes", 500_000)?.min(500_000),
        edges: arg_usize(payload, "maxEdges", 1_000_000)?.min(1_000_000),
    };
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        let session = state.session.as_mut().context("create a session first")?;
        if session.cancel.load(Ordering::Relaxed) {
            bail!("session was cancelled");
        }
        if session.limits.is_some_and(|previous| previous != limits) {
            bail!("graph budgets changed; start a new session");
        }
        let options = AnalyzeOptions {
            cache: None,
            max_file_bytes,
            max_files,
            max_total_bytes,
            max_graph_nodes,
            cancel: Some(session.cancel.clone()),
            progress: None,
        };
        let end = session.files.len().min(max_files);
        session.index.extend_bounded(
            &session.files[session.indexed..end],
            &options,
            limits.nodes,
            limits.edges,
        )?;
        session.indexed = end;
        session.limits = Some(limits);
        let (mut graph, resolver) =
            session
                .index
                .snapshot(&session.repository, &session.revision, &options)?;
        let missing_layer = if glyphibe_analysis::enrichment_fits(
            &graph,
            limits.nodes,
            limits.edges,
        ) {
            glyphibe_analysis::enrich(&mut graph, 1.0);
            (!glyphibe_explain::map_explanations_bounded(&mut graph, limits.nodes, limits.edges))
                .then_some("Explanation plane exceeds the graph node or edge budget")
        } else {
            Some("Directory, community and explanation layers exceed the graph node or edge budget")
        };
        if let Some(message) = missing_layer {
            graph.diagnostics.push(glyphibe_core::Diagnostic {
                code: "coverage_limit".into(),
                message: message.into(),
                path: None,
            });
        }
        if !finish || end < session.files.len() {
            let message = if !finish {
                "Partial repository checkpoint; additional files can change cross-file resolution"
            } else {
                "File budget reached; remaining queued files were not indexed"
            };
            graph.diagnostics.push(glyphibe_core::Diagnostic {
                code: "coverage_limit".into(),
                message: message.into(),
                path: None,
            });
        }
        graph.stats.discovered_files = session.files.len();
        if finish {
            if payload
                .get("learning")
                .and_then(Value::as_bool)
                .unwrap_or(true)
            {
                state.pending_learning = Some((resolver, std::mem::take(&mut session.files)));
            }
            state.session = None;
        }
        state.views = graph_view::Views::build(&graph, !finish);
        let summary = json!({
            "repository": graph.repository,
            "revision": graph.revision,
            "nodes": graph.nodes.len(),
            "edges": graph.edges.len(),
            "diagnostics": graph.diagnostics.len(),
            "stats": graph.stats,
            "partial": state.views.is_incomplete(),
        });
        state.graph = Some(glyphibe_core::SpectrumSnapshot::new(graph));
        Ok(summary)
    })
}

fn node_ref(node: &glyphibe_core::Node) -> Value {
    json!({
        "id": node.id,
        "label": node.label,
        "kind": node.kind,
        "level": node.level,
        "plane": node.plane,
        "source": node.source,
        "summary": node.summary,
        "tags": node.tags,
        "language": node.language,
        "change": node.change,
    })
}

fn resolve_selection(graph: &Graph, payload: &Value) -> Result<Value> {
    let path = arg_str(payload, "path")?;
    let start = arg_u64(payload, "startLine", 1)? as usize;
    let end = arg_u64(payload, "endLine", start as u64)? as usize;
    let mut best: Option<&glyphibe_core::Node> = None;
    let mut file: Option<&glyphibe_core::Node> = None;
    for node in graph.nodes.values() {
        let Some(source) = &node.source else { continue };
        if source.path != path || node.change == glyphibe_core::ChangeStatus::Removed {
            continue;
        }
        if node.kind == glyphibe_core::NodeKind::File {
            file = Some(node);
        }
        if source.start_line <= start && source.end_line >= end {
            let span = source.end_byte.saturating_sub(source.start_byte);
            let best_span = best
                .and_then(|node| node.source.as_ref())
                .map(|s| s.end_byte.saturating_sub(s.start_byte))
                .unwrap_or(usize::MAX);
            let preferred = matches!(
                node.kind,
                glyphibe_core::NodeKind::Function
                    | glyphibe_core::NodeKind::Class
                    | glyphibe_core::NodeKind::Block
                    | glyphibe_core::NodeKind::Statement
                    | glyphibe_core::NodeKind::Expression
            );
            let best_preferred = best.is_some_and(|node| {
                matches!(
                    node.kind,
                    glyphibe_core::NodeKind::Function
                        | glyphibe_core::NodeKind::Class
                        | glyphibe_core::NodeKind::Block
                        | glyphibe_core::NodeKind::Statement
                        | glyphibe_core::NodeKind::Expression
                )
            });
            if (preferred && !best_preferred) || (preferred == best_preferred && span < best_span) {
                best = Some(node);
            }
        }
    }
    let chosen = best.or(file);
    Ok(json!({
        "node": chosen.map(node_ref),
        "matched": chosen.is_some(),
        "requested": {"path": path, "startLine": start, "endLine": end},
    }))
}

fn relation(value: &str) -> Option<Relation> {
    Some(match value {
        "contains" => Relation::Contains,
        "calls" => Relation::Calls,
        "imports" => Relation::Imports,
        "references" => Relation::References,
        "depends_on" => Relation::DependsOn,
        "implements" => Relation::Implements,
        "maps_to" => Relation::MapsTo,
        "has_concept" => Relation::HasConcept,
        "verified_by" => Relation::VerifiedBy,
        _ => return None,
    })
}

fn direction(payload: &Value) -> Result<Direction> {
    Ok(
        match payload
            .get("direction")
            .and_then(Value::as_str)
            .unwrap_or("downstream")
        {
            "upstream" => Direction::Upstream,
            "downstream" => Direction::Downstream,
            "both" => Direction::Both,
            other => bail!("unknown direction: {other}"),
        },
    )
}

fn arg_str<'a>(value: &'a Value, key: &str) -> Result<&'a str> {
    value
        .get(key)
        .and_then(Value::as_str)
        .with_context(|| format!("{key} must be a string"))
}

fn arg_usize(value: &Value, key: &str, default: usize) -> Result<usize> {
    match value.get(key) {
        None => Ok(default),
        Some(value) => value
            .as_u64()
            .and_then(|number| usize::try_from(number).ok())
            .with_context(|| format!("{key} must be a non-negative integer")),
    }
}

fn arg_u64(value: &Value, key: &str, default: u64) -> Result<u64> {
    match value.get(key) {
        None => Ok(default),
        Some(value) => value
            .as_u64()
            .with_context(|| format!("{key} must be a non-negative integer")),
    }
}

fn arg_u8(value: &Value, key: &str, default: u8) -> Result<u8> {
    match value.get(key) {
        None => Ok(default),
        Some(value) => value
            .as_u64()
            .and_then(|number| u8::try_from(number).ok())
            .with_context(|| format!("{key} must fit an unsigned byte")),
    }
}

#[cfg(test)]
mod presentation_tests {
    use super::*;

    #[test]
    fn presentation_is_additive_and_reference_expansion_is_explicit_and_scoped() {
        let source =
            "function unrelated(n) {return n;}\nfunction inc(n) {\n  n += 1;\n  return n;\n}\n";
        let session = json!({"repository":"sample","revision":"rev","file":{"path":"calc.ts","source":source}});
        learning_open(&session).unwrap();
        let call = |method: &str, payload: Value| {
            dispatch(method, &serde_json::to_vec(&payload).unwrap()).unwrap()
        };
        let anchor = call(
            "learning/inspect",
            json!({"path":"calc.ts","scale":"token","line":2,"column":13}),
        );
        let mut answer = call(
            "learning/explain",
            json!({"anchor":anchor,"language":"en","depth":1}),
        );
        assert_eq!(answer["presentation"]["version"], 1);
        assert_eq!(answer["title"], "n");
        assert_eq!(
            answer["navigation"],
            call("learning/related", json!({"anchor":anchor}))
        );
        answer.as_object_mut().unwrap().remove("presentation");
        let old: glyphibe_core::LearningExplanation = serde_json::from_value(answer).unwrap();
        assert!(old.presentation.is_none());
        let refs = call(
            "learning/related",
            json!({"anchor":anchor,"references":true}),
        );
        assert_eq!(refs.as_array().unwrap().len(), 2, "{refs}");
        assert_eq!(refs[0]["access"], "read_write");
        assert_eq!(refs[0]["span"]["start_line"], 3);
        assert_eq!(refs[1]["access"], "read");
        assert_eq!(refs[1]["span"]["start_line"], 4);
        assert_eq!(refs[1]["evidence"], "inferred");
        let mut changed = session.clone();
        changed["file"]["source"] = json!("let n = 4;");
        learning_open(&changed).unwrap();
        assert!(
            dispatch(
                "learning/related",
                &serde_json::to_vec(&json!({"anchor":anchor,"references":true})).unwrap()
            )
            .is_err()
        );
    }
}
