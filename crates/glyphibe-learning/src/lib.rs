// SPDX-License-Identifier: MPL-2.0
//! Snapshot-bound learning objects over one repository graph.
//!
//! The engine keeps syntax caches for files a person actually reads. Tokens,
//! statements and flow edges never enter the repository graph.
mod explain;
mod references;
pub use references::LocalReference;
mod scope;
mod semantic_diff;
pub use semantic_diff::*;
mod semantics;
pub use semantics::*;

use anyhow::{Context, Result, bail};
use glyphibe_core::{
    AnchorStatus, BlockKind, Capabilities, CoordinateUnit, EvidenceKind, Graph, KnowledgeRef,
    LearningAnchor, LearningBlock, LearningEvidence, LearningFile, LearningToken, NodeKind,
    RangeAnalysis, RelatedObject, RelatedRelation, Scale, ScaleProjection, SourceSnapshot,
    SourceSpan, StatementKind, SymbolKind, TokenRole, anchor_id, line_span, position_to_byte,
};
use glyphibe_parser::{
    LearningOptions, LearningSyntax, RangeOptions, SymbolResolver, config_language,
    learning_capabilities, parse_learning_file_with, supported_language,
};
use scope::RangeCacheKey;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

const MAX_PROJECTED: usize = 200;
const MAX_RELATED: usize = 40;
const MAX_SOURCES: usize = 20_000;
const MAX_CACHED_FILES: usize = 128;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TargetRequest {
    pub path: String,
    pub scale: Option<Scale>,
    pub line: Option<usize>,
    /// Zero-based column in `unit`; defaults to UTF-16 code units for browser selections.
    pub column: Option<usize>,
    pub end_line: Option<usize>,
    pub end_column: Option<usize>,
    pub unit: Option<CoordinateUnit>,
    pub token_id: Option<String>,
    pub block_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProjectRequest {
    pub anchor: LearningAnchor,
    pub target: Scale,
    pub limit: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExplainRequest {
    pub anchor: LearningAnchor,
    pub depth: u8,
    pub language: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CapabilityRequest {
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RegisterSource {
    pub path: String,
    pub source: String,
    pub snapshot: Option<SourceSnapshot>,
}

#[derive(Clone)]
struct LoadedSource {
    source: Arc<str>,
    line_starts: Arc<[usize]>,
    snapshot: SourceSnapshot,
}

impl LoadedSource {
    fn line(&self, number: usize) -> Option<(&str, usize)> {
        let offset = *self.line_starts.get(number.checked_sub(1)?)?;
        let end = self
            .line_starts
            .get(number)
            .copied()
            .unwrap_or(self.source.len());
        Some((&self.source[offset..end], offset))
    }

    fn byte(&self, line: usize, col: usize, unit: CoordinateUnit) -> Option<usize> {
        if !self.snapshot.observed(line) {
            return None;
        }
        let (text, offset) = self.line(line)?;
        Some(offset + position_to_byte(text, 1, col, unit, None)?)
    }

    fn line_span(&self, line: usize) -> Option<SourceSpan> {
        let (text, offset) = self.line(line)?;
        let mut span = line_span(&self.snapshot, text, 1)?;
        span.start_line = line;
        span.end_line = line;
        span.start_byte += offset;
        span.end_byte += offset;
        Some(span)
    }
}

#[derive(Clone)]
struct SpanNode {
    start: usize,
    end: usize,
    id: String,
}

#[derive(Clone)]
struct IndexedDependency {
    from: String,
    to: String,
    site: Option<SourceSpan>,
}

#[derive(Clone, Default)]
struct GraphIndex {
    file_nodes: BTreeMap<String, String>,
    spans: BTreeMap<String, Vec<SpanNode>>,
    labels: BTreeMap<String, String>,
    calls: Vec<(String, String)>,
    dependencies: Vec<IndexedDependency>,
}

impl GraphIndex {
    fn build(graph: &Graph) -> Self {
        let mut index = Self::default();
        for node in graph.nodes.values() {
            index.labels.insert(node.id.clone(), node.label.clone());
            if node.kind == NodeKind::File
                && let Some(span) = &node.source
            {
                index.file_nodes.insert(span.path.clone(), node.id.clone());
            }
            if matches!(
                node.kind,
                NodeKind::Function | NodeKind::Class | NodeKind::File
            ) && let Some(span) = &node.source
            {
                index
                    .spans
                    .entry(span.path.clone())
                    .or_default()
                    .push(SpanNode {
                        start: span.start_byte,
                        end: span.end_byte,
                        id: node.id.clone(),
                    });
            }
        }
        for path in index.spans.keys().cloned().collect::<Vec<_>>() {
            if let Some(nodes) = index.spans.get_mut(&path) {
                nodes.sort_by_key(|node| (node.end - node.start, node.start));
            }
        }
        for edge in &graph.edges {
            if edge.relation == glyphibe_core::Relation::Calls {
                index.calls.push((edge.source.clone(), edge.target.clone()));
            }
            if matches!(
                edge.relation,
                glyphibe_core::Relation::Imports | glyphibe_core::Relation::DependsOn
            ) {
                if edge.stale
                    || edge.evidence.kind == EvidenceKind::Proposed
                    || ![&edge.source, &edge.target].iter().all(|id| {
                        graph.nodes.get(*id).is_some_and(|node| {
                            node.repository == graph.repository
                                && node.revision == graph.revision
                                && node.evidence.kind != EvidenceKind::Proposed
                                && !matches!(
                                    node.change,
                                    glyphibe_core::ChangeStatus::Removed
                                        | glyphibe_core::ChangeStatus::Ambiguous
                                )
                        })
                    })
                {
                    continue;
                }
                let site = edge
                    .evidence
                    .sources
                    .first()
                    .filter(|span| {
                        matches!(
                            edge.evidence.kind,
                            EvidenceKind::Observed | EvidenceKind::Verified
                        ) && graph.nodes[&edge.source]
                            .source
                            .as_ref()
                            .is_some_and(|origin| origin.path == span.path)
                            && span.start_line > 0
                    })
                    .cloned();
                index.dependencies.push(IndexedDependency {
                    from: edge.source.clone(),
                    to: edge.target.clone(),
                    site,
                });
            }
        }
        index
    }

    fn node_for_span(&self, path: &str, span: &SourceSpan) -> Option<&SpanNode> {
        self.spans
            .get(path)?
            .iter()
            .find(|node| node.start == span.start_byte && node.end == span.end_byte)
    }
}

pub struct LearningEngine {
    repository: String,
    revision: String,
    resolver: SymbolResolver,
    sources: BTreeMap<String, LoadedSource>,
    cache: BTreeMap<String, LearningFile>,
    full_views: BTreeMap<String, LearningFile>,
    syntax: BTreeMap<String, LearningSyntax>,
    focused: BTreeMap<String, RangeOptions>,
    range_cache: BTreeMap<RangeCacheKey, RangeAnalysis>,
    last_range_cache_hit: bool,
    semantic_cache: Option<(usize, SemanticSlice)>,
    last_semantic_cache_hit: bool,
    overview_only: BTreeSet<String>,
    graph: GraphIndex,
}

impl LearningEngine {
    pub fn new(
        repository: impl Into<String>,
        revision: impl Into<String>,
        resolver: SymbolResolver,
        graph: &Graph,
        sources: Vec<RegisterSource>,
    ) -> Result<Self> {
        let repository = repository.into();
        let revision = revision.into();
        let mut engine = Self {
            repository,
            revision,
            resolver,
            sources: BTreeMap::new(),
            cache: BTreeMap::new(),
            full_views: BTreeMap::new(),
            syntax: BTreeMap::new(),
            focused: BTreeMap::new(),
            range_cache: BTreeMap::new(),
            last_range_cache_hit: false,
            semantic_cache: None,
            last_semantic_cache_hit: false,
            overview_only: BTreeSet::new(),
            graph: GraphIndex::build(graph),
        };
        for source in sources {
            engine.register_source(source)?;
        }
        Ok(engine)
    }

    /// Start learning from a validated snapshot without building a graph or
    /// parsing the source until the first learning query arrives.
    pub fn for_source(
        repository: impl Into<String>,
        revision: impl Into<String>,
        source: RegisterSource,
    ) -> Result<Self> {
        let repository = repository.into();
        let revision = revision.into();
        let graph = Graph::new(repository.clone(), revision.clone());
        Self::new(
            repository,
            revision,
            SymbolResolver::default(),
            &graph,
            vec![source],
        )
    }

    pub fn register_source(&mut self, value: RegisterSource) -> Result<()> {
        if value.path.is_empty() || value.path.contains('\\') || value.path.contains(':') {
            bail!("source path must be repository-relative");
        }
        if value.source.len() > 8 * 1024 * 1024 {
            bail!("source exceeds the learning parser budget");
        }
        let snapshot = value.snapshot.unwrap_or_else(|| {
            SourceSnapshot::new(
                self.repository.clone(),
                self.revision.clone(),
                value.path.clone(),
                &value.source,
            )
        });
        if snapshot.path != value.path {
            bail!("snapshot path does not match the source path");
        }
        if snapshot.repository != self.repository || snapshot.revision != self.revision {
            bail!("snapshot belongs to a different repository revision");
        }
        if snapshot.content_hash != glyphibe_core::fingerprint(&value.source) {
            bail!("source changed since the snapshot was bound");
        }
        snapshot.validate()?;
        if !self.sources.contains_key(&value.path) && self.sources.len() >= MAX_SOURCES {
            bail!("learning source budget exceeded");
        }
        if value.source.len() != snapshot.byte_len
            || value.source.lines().count().max(1) != snapshot.line_count
        {
            bail!("learning snapshot byte or line budget disagrees with source");
        }
        if self
            .sources
            .get(&value.path)
            .is_some_and(|old| old.snapshot != snapshot)
        {
            // Resolvers and graph-derived links bind to the previous bytes, including
            // references in other files that used to point at this declaration.
            self.resolver = SymbolResolver::default();
            self.graph = GraphIndex::default();
            self.cache.clear();
            self.full_views.clear();
            self.focused.clear();
            self.range_cache.clear();
            self.overview_only.clear();
        }
        self.semantic_cache = None;
        self.last_semantic_cache_hit = false;
        self.syntax.remove(&value.path);
        self.focused.remove(&value.path);
        self.cache.remove(&value.path);
        self.full_views.remove(&value.path);
        self.overview_only.remove(&value.path);
        self.range_cache.retain(|key, _| key.path != value.path);
        self.sources.insert(
            value.path,
            LoadedSource {
                line_starts: std::iter::once(0)
                    .chain(value.source.match_indices('\n').map(|(i, _)| i + 1))
                    .collect(),
                source: value.source.into(),
                snapshot,
            },
        );
        Ok(())
    }

    pub fn snapshot(&self, path: &str) -> Option<&SourceSnapshot> {
        self.sources.get(path).map(|source| &source.snapshot)
    }

    /// Live objects held by this engine: prepared syntax handles, semantic
    /// views and cached range responses. The parser thread's shared tree LRU
    /// is independent and is not counted again here.
    pub fn cache_counts(&self) -> (usize, usize, usize) {
        (
            self.syntax.len(),
            self.cache.len() + self.full_views.len(),
            self.range_cache.len(),
        )
    }

    pub fn last_range_cache_hit(&self) -> bool {
        self.last_range_cache_hit
    }

    #[cfg(test)]
    pub(crate) fn range_cache_len(&self) -> usize {
        self.range_cache.len()
    }

    /// Client-supplied anchors are untrusted input. Projection and evidence
    /// must never apply coordinates from a different parsed snapshot.
    fn ensure_anchor_snapshot(&self, anchor: &LearningAnchor) -> Result<()> {
        if anchor.snapshot.repository.is_empty()
            || anchor.snapshot.revision.is_empty()
            || anchor.snapshot.path.is_empty()
            || anchor.snapshot.content_hash.is_empty()
        {
            bail!("anchor snapshot identity is incomplete");
        }
        let loaded = self.sources.get(&anchor.snapshot.path).with_context(|| {
            format!(
                "file {} is not loaded in this session",
                anchor.snapshot.path
            )
        })?;
        if anchor.snapshot.repository != self.repository
            || anchor.snapshot.revision != self.revision
            || anchor.snapshot.content_hash != loaded.snapshot.content_hash
        {
            bail!(
                "anchor belongs to a different source snapshot; inspect the current source again"
            );
        }
        Ok(())
    }

    fn reserve_file(&mut self, path: &str) {
        if self.cache.len() >= MAX_CACHED_FILES
            && !self.cache.contains_key(path)
            && let Some(oldest) = self.cache.keys().next().cloned()
        {
            self.cache.remove(&oldest);
            self.full_views.remove(&oldest);
            self.focused.remove(&oldest);
            self.syntax.remove(&oldest);
            self.overview_only.remove(&oldest);
            self.range_cache.retain(|key, _| key.path != oldest);
        }
    }

    fn ensure_syntax(&mut self, path: &str) -> Result<()> {
        if !self.syntax.contains_key(path) {
            let loaded = self.sources.get(path).context("source is not available")?;
            if self.syntax.len() >= 4
                && let Some(old) = self.syntax.keys().next().cloned()
            {
                self.syntax.remove(&old);
            }
            let syntax = LearningSyntax::parse(loaded.source.clone(), loaded.snapshot.clone())?;
            self.syntax.insert(path.to_owned(), syntax);
        }
        Ok(())
    }

    fn ensure_range(&mut self, path: &str, options: RangeOptions) -> Result<()> {
        if config_language(path).is_some() {
            return self.ensure_file(path);
        }
        if self.syntax.contains_key(path) && self.focused.get(path) == Some(&options) {
            return Ok(());
        }
        self.reserve_file(path);
        self.ensure_syntax(path)?;
        let file = self.syntax[path].extract(&self.resolver, options)?;
        if !self.focused.contains_key(path)
            && let Some(full) = self.cache.remove(path)
        {
            if self.full_views.len() >= 4
                && let Some(old) = self.full_views.keys().next().cloned()
            {
                self.full_views.remove(&old);
                self.overview_only.remove(&old);
            }
            self.full_views.insert(path.to_owned(), full);
        }
        self.cache.insert(path.to_owned(), file);
        self.focused.insert(path.to_owned(), options);
        Ok(())
    }

    fn selection_bytes(
        &self,
        path: &str,
        start_line: usize,
        start_column: usize,
        end_line: usize,
        end_column: Option<usize>,
        unit: CoordinateUnit,
    ) -> Option<(usize, usize)> {
        let source = self.sources.get(path)?;
        let start = source.byte(start_line, start_column, unit)?;
        let end = match end_column {
            Some(column) => source.byte(end_line, column, unit)?,
            None if start_line != end_line => source.line_span(end_line)?.end_byte,
            None => start,
        };
        Some((start, end))
    }

    fn ensure_anchor_view(&mut self, anchor: &LearningAnchor, flow: bool) -> Result<()> {
        self.ensure_anchor_snapshot(anchor)?;
        let path = &anchor.snapshot.path;
        if matches!(anchor.scale, Scale::File | Scale::Architecture) {
            return self.ensure_file_view(path, true);
        }
        let first_line = anchor.primary.start_line;
        let last_line = anchor
            .primary
            .end_line
            .min(self.sources[path].snapshot.line_count);
        let flow = flow && anchor.scale == Scale::Block;
        if self.syntax.contains_key(path)
            && self.focused.get(path).is_some_and(|options| {
                (options.bytes.is_none()
                    || options.bytes == Some((anchor.primary.start_byte, anchor.primary.end_byte)))
                    && options.first_line <= first_line
                    && options.last_line >= last_line
                    && (!flow || options.include_control_flow)
            })
        {
            return Ok(());
        }
        self.ensure_range(
            path,
            RangeOptions {
                first_line,
                last_line,
                bytes: if anchor.scale == Scale::Token || flow {
                    Some((anchor.primary.start_byte, anchor.primary.end_byte))
                } else {
                    None
                },
                enclosing_block: false,
                include_control_flow: flow,
                include_imports: false,
            },
        )
    }

    fn ensure_file(&mut self, path: &str) -> Result<()> {
        self.ensure_file_view(path, false)
    }

    fn ensure_file_view(&mut self, path: &str, overview: bool) -> Result<()> {
        let loaded = self
            .sources
            .get(path)
            .context("source is not available")?
            .clone();
        let is_code = config_language(path).is_none();
        if overview && is_code {
            self.ensure_syntax(path)?;
        }
        // An explicit full-file or ID query may upgrade a cached outline. Never
        // treat an outline as a full semantic index.
        if overview || !self.overview_only.contains(path) {
            if self.cache.contains_key(path) && !self.focused.contains_key(path) {
                return Ok(());
            }
            if let Some(full) = self.full_views.remove(path) {
                self.cache.insert(path.to_owned(), full);
                self.focused.remove(path);
                return Ok(());
            }
        }
        self.full_views.remove(path);
        self.reserve_file(path);
        if overview {
            let file = if is_code {
                self.syntax[path].overview(&self.resolver)
            } else {
                glyphibe_parser::toml_overview(&loaded.source, &loaded.snapshot)?
            };
            self.cache.insert(path.to_owned(), file);
            self.focused.remove(path);
            self.overview_only.insert(path.to_owned());
            return Ok(());
        }
        let file = parse_learning_file_with(
            &self.repository,
            &self.revision,
            path,
            &loaded.source,
            &self.resolver,
            Some(loaded.snapshot),
            LearningOptions {
                include_control_flow: false,
            },
        )?;
        self.focused.remove(path);
        self.overview_only.remove(path);
        self.cache.insert(path.to_owned(), file);
        Ok(())
    }

    fn file(&self, path: &str) -> Result<&LearningFile> {
        self.cache
            .get(path)
            .with_context(|| format!("file {path} has no learning index"))
    }

    pub fn inspect(&mut self, request: TargetRequest) -> Result<LearningAnchor> {
        let scale = request.scale.unwrap_or(Scale::Line);
        if matches!(scale, Scale::File | Scale::Architecture)
            && request.token_id.is_none()
            && request.block_id.is_none()
        {
            self.ensure_file_view(&request.path, true)?;
        } else if let Some(line) = request.line
            && !matches!(scale, Scale::File | Scale::Architecture)
        {
            let line_count = self
                .snapshot(&request.path)
                .context("source is not available")?
                .line_count;
            self.ensure_range(
                &request.path,
                RangeOptions {
                    first_line: line.clamp(1, line_count),
                    last_line: request.end_line.unwrap_or(line).clamp(1, line_count),
                    bytes: if matches!(scale, Scale::Token | Scale::Block)
                        && request.column.is_some()
                    {
                        self.selection_bytes(
                            &request.path,
                            line,
                            request.column.unwrap_or_default(),
                            request.end_line.unwrap_or(line),
                            request.end_column,
                            request.unit.unwrap_or(CoordinateUnit::Utf16CodeUnit),
                        )
                    } else {
                        None
                    },
                    enclosing_block: scale == Scale::Block,
                    include_control_flow: false,
                    include_imports: false,
                },
            )?;
        } else if (request.token_id.is_none() && request.block_id.is_none())
            || !self.cache.get(&request.path).is_some_and(|file| {
                request
                    .token_id
                    .as_ref()
                    .is_some_and(|id| file.tokens.iter().any(|t| &t.id == id))
                    || request
                        .block_id
                        .as_ref()
                        .is_some_and(|id| file.blocks.iter().any(|b| &b.id == id))
            })
        {
            // Legacy ID-only clients supply opaque hashes with no coordinates.
            self.ensure_file(&request.path)?;
        }
        let file = self.file(&request.path)?;
        self.resolve_anchor_in(file, &request)
    }

    fn resolve_anchor_in(
        &self,
        file: &LearningFile,
        request: &TargetRequest,
    ) -> Result<LearningAnchor> {
        let snapshot = &file.snapshot;
        if let Some(token_id) = &request.token_id {
            if let Some(token) = file.tokens.iter().find(|token| &token.id == token_id) {
                return Ok(self.token_anchor(file, token, Vec::new(), AnchorStatus::Complete));
            }
            bail!("unknown token anchor");
        }
        if let Some(block_id) = &request.block_id {
            if let Some(block) = file.blocks.iter().find(|block| &block.id == block_id) {
                return Ok(self.block_anchor(file, block));
            }
            bail!("unknown block anchor");
        }
        let scale = request.scale.unwrap_or(if request.line.is_some() {
            Scale::Line
        } else {
            Scale::Token
        });
        if scale == Scale::File {
            return Ok(self.file_anchor(file));
        }
        if scale == Scale::Architecture {
            return Ok(self.architecture_anchor(file));
        }
        let Some(line) = request.line else {
            bail!("a line is required for token, line or block anchors");
        };
        if !snapshot.observed(line) {
            return Ok(self.partial_anchor(file, line));
        }
        let source = &self.sources[&snapshot.path];
        if source.line_span(line).is_some() {
            if scale == Scale::Line {
                let mut anchor = self.line_anchor(file, line);
                if let Some(end) = request.end_line.filter(|&end| end > line) {
                    if end > snapshot.line_count
                        || (!snapshot.complete && !(line..=end).all(|n| snapshot.observed(n)))
                    {
                        bail!("the requested range was not observed in this snapshot");
                    }
                    let last = source.line_span(end).context("end line is absent")?;
                    anchor.primary.end_line = end;
                    anchor.primary.end_column = last.end_column;
                    anchor.primary.end_byte = last.end_byte;
                    anchor.id = anchor_id(Scale::Line, &anchor.snapshot, &format!("{line}-{end}"));
                    anchor.statement_ids = file
                        .statements
                        .iter()
                        .filter(|s| s.span.start_line <= end && s.span.end_line >= line)
                        .take(MAX_PROJECTED)
                        .map(|s| s.id.clone())
                        .collect();
                }
                return Ok(anchor);
            }
            if scale == Scale::Block {
                if let Some(block) = block_at(
                    file,
                    line,
                    request.column.and_then(|c| {
                        source.byte(
                            line,
                            c,
                            request.unit.unwrap_or(CoordinateUnit::Utf16CodeUnit),
                        )
                    }),
                ) {
                    return Ok(self.block_anchor(file, block));
                }
                let mut anchor = self.line_anchor(file, line);
                anchor.scale = Scale::Block;
                anchor.status = AnchorStatus::Unknown;
                anchor.notes.push(
                    "No enclosing block was proven; the physical line is the fallback object."
                        .into(),
                );
                return Ok(anchor);
            }
        }
        let unit = request.unit.unwrap_or(CoordinateUnit::Utf16CodeUnit);
        let Some(start) = source.byte(line, request.column.unwrap_or(0), unit) else {
            return Ok(self.partial_anchor(file, line));
        };
        let end = if let Some(end_line) = request.end_line {
            let end_column = request.end_column.unwrap_or(0);
            source.byte(end_line, end_column, unit).unwrap_or(start)
        } else {
            start
        };
        let selection_end = end.max(start);
        let mut tokens: Vec<&LearningToken> = file
            .tokens
            .iter()
            .filter(|token| {
                if selection_end > start {
                    token.span.start_byte < selection_end && token.span.end_byte > start
                } else {
                    token.span.start_byte <= start && token.span.end_byte > start
                }
            })
            .collect();
        if tokens.is_empty() {
            tokens = file
                .tokens
                .iter()
                .filter(|token| {
                    token.span.start_line == line
                        && token.span.start_byte <= start
                        && token.span.end_byte >= start
                })
                .collect();
        }
        let Some(primary) = tokens.first().copied() else {
            let mut anchor = self.line_anchor(file, line);
            anchor.scale = Scale::Token;
            anchor.status = AnchorStatus::Unknown;
            anchor.notes.push(
                "No syntax token contains this position; the line is a real fallback object, not a guessed token."
                    .into(),
            );
            return Ok(anchor);
        };
        let candidates: Vec<String> = tokens
            .iter()
            .skip(1)
            .take(8)
            .map(|token| token.id.clone())
            .collect();
        let status = if candidates.is_empty() {
            AnchorStatus::Complete
        } else {
            AnchorStatus::Ambiguous
        };
        Ok(self.token_anchor(file, primary, candidates, status))
    }

    fn source_of(&self, path: &str) -> Result<&str> {
        self.sources
            .get(path)
            .map(|source| source.source.as_ref())
            .context("source is not available")
    }

    fn file_id(&self, path: &str) -> Option<String> {
        self.graph.file_nodes.get(path).cloned()
    }

    fn block_graph_id(&self, file: &LearningFile, block: &LearningBlock) -> Option<String> {
        self.graph
            .node_for_span(&file.snapshot.path, &block.span)
            .map(|node| node.id.clone())
    }

    fn token_anchor(
        &self,
        file: &LearningFile,
        token: &LearningToken,
        candidates: Vec<String>,
        status: AnchorStatus,
    ) -> LearningAnchor {
        let snapshot = file.snapshot.id();
        let mut block_ids = Vec::new();
        if let Some(block_id) = &token.block_id {
            push_ancestors(file, block_id, &mut block_ids);
        }
        let architecture_id = block_ids
            .iter()
            .find_map(|id| {
                file.blocks
                    .iter()
                    .find(|block| &block.id == id)
                    .and_then(|block| self.block_graph_id(file, block))
            })
            .or_else(|| self.file_id(&file.snapshot.path));
        let mut notes = Vec::new();
        if !token.note.is_empty() {
            notes.push(token.note.clone());
        }
        if token.is_declaration {
            notes.push(
                "This token introduces a binding; it is not a reference to another declaration."
                    .into(),
            );
        }
        LearningAnchor {
            id: anchor_id(
                Scale::Token,
                &snapshot,
                &format!("{}:{}", token.span.start_byte, token.id),
            ),
            scale: Scale::Token,
            status,
            snapshot,
            primary: token.span.clone(),
            spans: vec![token.span.clone()],
            token_id: Some(token.id.clone()),
            symbol: token.symbol.clone(),
            statement_ids: token.statement_ids.clone(),
            block_ids,
            file_id: self.file_id(&file.snapshot.path),
            architecture_id,
            candidates,
            notes,
        }
    }

    fn line_anchor(&self, file: &LearningFile, line: usize) -> LearningAnchor {
        let snapshot = file.snapshot.id();
        let primary = self.sources[&file.snapshot.path]
            .line_span(line)
            .unwrap_or_else(|| file_span(file));
        let statement_ids = file
            .statements_by_line
            .get(&line)
            .cloned()
            .unwrap_or_default();
        let block_ids = file
            .blocks_by_line
            .get(&line)
            .map(|ids| {
                let mut sorted = ids.clone();
                sorted.sort_by_key(|id| {
                    file.blocks
                        .iter()
                        .find(|block| &block.id == id)
                        .map(|block| block.span.end_byte - block.span.start_byte)
                        .unwrap_or(usize::MAX)
                });
                sorted
            })
            .unwrap_or_default();
        let architecture_id = block_ids
            .iter()
            .find_map(|id| {
                file.blocks
                    .iter()
                    .find(|block| &block.id == id)
                    .and_then(|block| self.block_graph_id(file, block))
            })
            .or_else(|| self.file_id(&file.snapshot.path));
        let status = if file.snapshot.observed(line) {
            AnchorStatus::Complete
        } else {
            AnchorStatus::Partial
        };
        LearningAnchor {
            id: anchor_id(Scale::Line, &snapshot, &line.to_string()),
            scale: Scale::Line,
            status,
            snapshot,
            primary,
            spans: Vec::new(),
            token_id: None,
            symbol: None,
            statement_ids,
            block_ids,
            file_id: self.file_id(&file.snapshot.path),
            architecture_id,
            candidates: Vec::new(),
            notes: if file.snapshot.observed(line) {
                Vec::new()
            } else {
                vec!["This line was not observed in the rendered source.".into()]
            },
        }
    }

    fn block_anchor(&self, file: &LearningFile, block: &LearningBlock) -> LearningAnchor {
        let snapshot = file.snapshot.id();
        let mut block_ids = Vec::new();
        push_ancestors(file, &block.id, &mut block_ids);
        let architecture_id = self
            .block_graph_id(file, block)
            .or_else(|| self.file_id(&file.snapshot.path));
        LearningAnchor {
            id: anchor_id(Scale::Block, &snapshot, &block.id),
            scale: Scale::Block,
            status: if file.snapshot.complete {
                AnchorStatus::Complete
            } else {
                AnchorStatus::Partial
            },
            snapshot,
            primary: block.span.clone(),
            spans: Vec::new(),
            token_id: None,
            symbol: None,
            statement_ids: block.statement_ids.clone(),
            block_ids,
            file_id: self.file_id(&file.snapshot.path),
            architecture_id,
            candidates: block.children.clone(),
            notes: vec![block.limitation.clone()],
        }
    }

    fn file_anchor(&self, file: &LearningFile) -> LearningAnchor {
        let snapshot = file.snapshot.id();
        LearningAnchor {
            id: anchor_id(Scale::File, &snapshot, "file"),
            scale: Scale::File,
            status: if file.snapshot.complete {
                AnchorStatus::Complete
            } else {
                AnchorStatus::Partial
            },
            snapshot,
            primary: file_span(file),
            spans: Vec::new(),
            token_id: None,
            symbol: None,
            statement_ids: Vec::new(),
            block_ids: file
                .blocks
                .iter()
                .filter(|block| block.kind == BlockKind::Module)
                .map(|block| block.id.clone())
                .collect(),
            file_id: self.file_id(&file.snapshot.path),
            architecture_id: self.file_id(&file.snapshot.path),
            candidates: file
                .blocks
                .iter()
                .filter(|block| block.parent.is_none())
                .map(|block| block.id.clone())
                .take(32)
                .collect(),
            notes: Vec::new(),
        }
    }

    fn architecture_anchor(&self, file: &LearningFile) -> LearningAnchor {
        let mut anchor = self.file_anchor(file);
        anchor.scale = Scale::Architecture;
        anchor.id = anchor_id(Scale::Architecture, &file.snapshot.id(), "architecture");
        anchor.notes.push(
            "Architecture is projected from the shared repository graph; this file is one node."
                .into(),
        );
        anchor
    }

    fn partial_anchor(&self, file: &LearningFile, line: usize) -> LearningAnchor {
        let mut anchor = self.line_anchor(file, line);
        anchor.status = AnchorStatus::Partial;
        if !anchor
            .notes
            .iter()
            .any(|note| note.contains("not observed"))
        {
            anchor.notes.push(
                "The requested line was not observed in this snapshot; no token was invented."
                    .into(),
            );
        }
        anchor
    }

    pub fn project(&mut self, request: ProjectRequest) -> Result<ScaleProjection> {
        self.ensure_anchor_snapshot(&request.anchor)?;
        let path = request.anchor.snapshot.path.clone();
        if matches!(request.target, Scale::File | Scale::Architecture) {
            self.ensure_file_view(&path, true)?;
        } else if matches!(request.anchor.scale, Scale::File | Scale::Architecture) {
            // A projection into the file explicitly requests smaller objects.
            self.ensure_file(&path)?;
        } else {
            self.ensure_anchor_view(&request.anchor, false)?;
        }
        let file = self.file(&path)?;
        let limit = request.limit.unwrap_or(100).clamp(1, MAX_PROJECTED);
        let mut anchors = Vec::new();
        match request.target {
            Scale::Token => {
                let tokens = tokens_in_anchor(file, &request.anchor);
                for token in tokens.into_iter().take(limit) {
                    anchors.push(self.token_anchor(
                        file,
                        token,
                        Vec::new(),
                        AnchorStatus::Complete,
                    ));
                }
            }
            Scale::Line => {
                let mut lines = BTreeSet::new();
                for statement_id in &request.anchor.statement_ids {
                    if let Some(statement) = file.statements.iter().find(|s| &s.id == statement_id)
                    {
                        lines.extend(statement.lines.iter().copied());
                    }
                }
                if lines.is_empty() {
                    lines.extend(
                        request.anchor.primary.start_line
                            ..=request
                                .anchor
                                .primary
                                .end_line
                                .min(request.anchor.primary.start_line + 40),
                    );
                }
                for line in lines.into_iter().take(limit) {
                    anchors.push(self.line_anchor(file, line));
                }
            }
            Scale::Block => {
                let mut blocks: Vec<&LearningBlock> = Vec::new();
                for id in &request.anchor.block_ids {
                    if let Some(block) = file.blocks.iter().find(|block| &block.id == id) {
                        blocks.push(block);
                    }
                }
                if blocks.is_empty()
                    && let Some(block) = block_at(
                        file,
                        request.anchor.primary.start_line,
                        Some(request.anchor.primary.start_byte),
                    )
                {
                    blocks.push(block);
                }
                blocks.sort_by_key(|block| block.span.end_byte - block.span.start_byte);
                for block in blocks.into_iter().take(limit) {
                    anchors.push(self.block_anchor(file, block));
                }
            }
            Scale::File => anchors.push(self.file_anchor(file)),
            Scale::Architecture => anchors.push(self.architecture_anchor(file)),
        }
        let omitted = match request.target {
            Scale::Token => file.tokens.len().saturating_sub(anchors.len()),
            Scale::Line => file.snapshot.line_count.saturating_sub(anchors.len()),
            Scale::Block => file.blocks.len().saturating_sub(anchors.len()),
            _ => 0,
        };
        Ok(ScaleProjection {
            scale: request.target,
            anchors,
            omitted,
            note: format!(
                "Projection is bounded to {limit} objects; omitted counts are not hidden."
            ),
        })
    }

    pub fn zoom_in(
        &mut self,
        anchor: LearningAnchor,
        limit: Option<usize>,
    ) -> Result<ScaleProjection> {
        let target = match anchor.scale {
            Scale::Token => bail!("a token has no smaller syntax scale"),
            Scale::Line => Scale::Token,
            Scale::Block => Scale::Line,
            Scale::File => Scale::Block,
            Scale::Architecture => Scale::File,
        };
        self.project(ProjectRequest {
            anchor,
            target,
            limit,
        })
    }

    pub fn zoom_out(
        &mut self,
        anchor: LearningAnchor,
        limit: Option<usize>,
    ) -> Result<ScaleProjection> {
        let target = match anchor.scale {
            Scale::Token => Scale::Line,
            Scale::Line => Scale::Block,
            Scale::Block => Scale::File,
            Scale::File => Scale::Architecture,
            Scale::Architecture => bail!("architecture is the largest scale in v1.3.0"),
        };
        self.project(ProjectRequest {
            anchor,
            target,
            limit,
        })
    }

    pub fn evidence(&mut self, anchor: &LearningAnchor) -> Result<LearningEvidence> {
        self.ensure_anchor_snapshot(anchor)?;
        let path = anchor.snapshot.path.clone();
        self.ensure_anchor_view(anchor, false)?;
        let file = self.file(&path)?;
        let mut sources = vec![anchor.primary.clone()];
        sources.extend(anchor.spans.iter().cloned());
        sources.sort_by_key(|span| (span.start_byte, span.end_byte));
        sources.dedup_by(|left, right| {
            left.start_byte == right.start_byte && left.end_byte == right.end_byte
        });
        let mut limitations = file.limitations.clone();
        limitations.extend(anchor.notes.iter().cloned());
        limitations.sort();
        limitations.dedup();
        Ok(LearningEvidence {
            kind: if anchor.symbol.is_some() {
                EvidenceKind::Inferred
            } else {
                EvidenceKind::Observed
            },
            method: "tree-sitter syntax spans + lexical/scope symbol resolution; static only".into(),
            sources,
            note: "Source locations come from the parsed snapshot. No runtime value, count or type is observed."
                .into(),
            limitations,
        })
    }

    pub fn capabilities(&self, request: CapabilityRequest) -> Result<Capabilities> {
        if self.sources.contains_key(&request.path)
            && let Some(language) = config_language(&request.path)
        {
            return Ok(learning_capabilities(language));
        }
        let language = self
            .sources
            .get(&request.path)
            .and_then(|_| supported_language(&request.path))
            .or_else(|| self.resolver.language(&request.path))
            .context("this path has no supported language evidence in the session")?;
        Ok(learning_capabilities(language))
    }

    pub fn related(&mut self, anchor: &LearningAnchor) -> Result<Vec<RelatedObject>> {
        self.ensure_anchor_snapshot(anchor)?;
        let path = anchor.snapshot.path.clone();
        self.ensure_anchor_view(anchor, false)?;
        let file = self.file(&path)?;
        let mut related = Vec::new();
        match anchor.scale {
            Scale::Token => {
                if let Some(token) = anchor
                    .token_id
                    .as_ref()
                    .and_then(|id| file.tokens.iter().find(|token| &token.id == id))
                {
                    if !token.is_declaration
                        && let Some(symbol) = &token.symbol
                        && symbol.resolved
                        && symbol.span.is_some()
                    {
                        related.push(RelatedObject {
                            scale: Scale::Token,
                            id: symbol.id.clone(),
                            label: format!("definition: {}", symbol.name),
                            span: symbol.span.clone(),
                            relation: RelatedRelation::Definition,
                            evidence: EvidenceKind::Inferred,
                            note: "Unique static binding; runtime dispatch is not implied.".into(),
                        });
                    }
                    for span in &token.references {
                        related.push(RelatedObject {
                            scale: Scale::Token,
                            id: anchor_id(Scale::Token, &anchor.snapshot, &format!("ref:{}", span.start_byte)),
                            label: format!("reference: {}", token.text),
                            span: Some(span.clone()),
                            relation: RelatedRelation::Reference,
                            evidence: EvidenceKind::Inferred,
                            note: "In-file static reference; cross-file references are limited to resolved symbols."
                                .into(),
                        });
                    }
                }
            }
            Scale::Line => {
                for statement in file.statements.iter().filter(|s| {
                    s.span.start_line <= anchor.primary.end_line
                        && s.span.end_line >= anchor.primary.start_line
                }) {
                    for call in &statement.calls {
                        if related.len() == MAX_RELATED {
                            break;
                        }
                        // Call syntax is a navigable part. Only the resolved
                        // destination, never the use site, is a call target.
                        if let Some(target) = call
                            .target
                            .as_ref()
                            .filter(|t| t.resolved && t.span.is_some())
                        {
                            related.push(RelatedObject {
                                scale: Scale::Block,
                                id: target.id.clone(),
                                label: format!("call {}", call.name),
                                span: target.span.clone(),
                                relation: RelatedRelation::CallTarget,
                                evidence: EvidenceKind::Inferred,
                                note: call.note.clone(),
                            });
                        }
                    }
                    if related.len() == MAX_RELATED {
                        break;
                    }
                }
            }
            Scale::Block => {
                for id in &anchor.block_ids {
                    if let Some(block) = file.blocks.iter().find(|block| &block.id == id) {
                        for call in &block.calls {
                            if let Some(target) = call
                                .target
                                .as_ref()
                                .filter(|t| t.resolved && t.span.is_some())
                            {
                                related.push(RelatedObject {
                                    scale: Scale::Block,
                                    id: target.id.clone(),
                                    label: format!("calls {}", target.name),
                                    span: target.span.clone(),
                                    relation: RelatedRelation::CallTarget,
                                    evidence: EvidenceKind::Inferred,
                                    note: call.note.clone(),
                                });
                            }
                        }
                        if let Some(graph_id) = self.block_graph_id(file, block) {
                            for (source, target) in &self.graph.calls {
                                if source == &graph_id
                                    && let Some(label) = self.graph.labels.get(target)
                                {
                                    related.push(RelatedObject {
                                        scale: Scale::Block,
                                        id: target.clone(),
                                        label: format!("callee {label}"),
                                        span: None,
                                        relation: RelatedRelation::Callee,
                                        evidence: EvidenceKind::Inferred,
                                        note: "Repository graph edge; target is a static binding."
                                            .into(),
                                    });
                                }
                                if target == &graph_id
                                    && let Some(label) = self.graph.labels.get(source)
                                {
                                    related.push(RelatedObject {
                                        scale: Scale::Block,
                                        id: source.clone(),
                                        label: format!("caller {label}"),
                                        span: None,
                                        relation: RelatedRelation::Caller,
                                        evidence: EvidenceKind::Inferred,
                                        note: "Repository graph edge; caller set is limited to resolved static calls."
                                            .into(),
                                    });
                                }
                            }
                        }
                        if let Some(parent) = &block.parent
                            && let Some(parent) =
                                file.blocks.iter().find(|candidate| &candidate.id == parent)
                        {
                            related.push(RelatedObject {
                                scale: Scale::Block,
                                id: parent.id.clone(),
                                label: format!("parent {}", parent.name),
                                span: Some(parent.span.clone()),
                                relation: RelatedRelation::ParentBlock,
                                evidence: EvidenceKind::Observed,
                                note: "Nesting is observed from syntax.".into(),
                            });
                        }
                        for child_id in &block.children {
                            if let Some(child) = file
                                .blocks
                                .iter()
                                .find(|candidate| &candidate.id == child_id)
                            {
                                related.push(RelatedObject {
                                    scale: Scale::Block,
                                    id: child.id.clone(),
                                    label: format!("child {}", child.name),
                                    span: Some(child.span.clone()),
                                    relation: RelatedRelation::ChildBlock,
                                    evidence: EvidenceKind::Observed,
                                    note: "Nesting is observed from syntax.".into(),
                                });
                            }
                        }
                    }
                }
            }
            Scale::File | Scale::Architecture => {
                for candidate in file
                    .blocks
                    .iter()
                    .filter(|block| block.parent.is_none())
                    .take(20)
                {
                    related.push(RelatedObject {
                        scale: Scale::Block,
                        id: candidate.id.clone(),
                        label: candidate.name.clone(),
                        span: Some(candidate.span.clone()),
                        relation: RelatedRelation::Contains,
                        evidence: EvidenceKind::Observed,
                        note: "Top-level syntax block.".into(),
                    });
                }
            }
        }
        related.truncate(MAX_RELATED);
        related.dedup_by(|left, right| left.id == right.id && left.relation == right.relation);
        Ok(related)
    }
}

fn file_span(file: &LearningFile) -> SourceSpan {
    SourceSpan {
        path: file.snapshot.path.clone(),
        start_line: 1,
        start_column: 1,
        end_line: file.snapshot.line_count.max(1),
        end_column: 1,
        start_byte: 0,
        end_byte: file.snapshot.byte_len,
    }
}

fn push_ancestors(file: &LearningFile, block_id: &str, output: &mut Vec<String>) {
    let mut current = Some(block_id.to_owned());
    let mut depth = 0;
    while let Some(id) = current {
        if depth > 256 || output.contains(&id) {
            break;
        }
        output.push(id.clone());
        current = file
            .blocks
            .iter()
            .find(|block| block.id == id)
            .and_then(|block| block.parent.clone());
        depth += 1;
    }
}

fn block_at(file: &LearningFile, line: usize, byte: Option<usize>) -> Option<&LearningBlock> {
    file.blocks_by_line
        .get(&line)?
        .iter()
        .filter_map(|id| file.blocks.iter().find(|block| &block.id == id))
        .filter(|block| {
            block.kind != BlockKind::Module
                && byte.is_none_or(|offset| {
                    block.span.start_byte <= offset && offset < block.span.end_byte
                })
        })
        .min_by_key(|block| block.span.end_byte - block.span.start_byte)
}

fn tokens_in_anchor<'a>(file: &'a LearningFile, anchor: &LearningAnchor) -> Vec<&'a LearningToken> {
    if let Some(token_id) = &anchor.token_id
        && let Some(token) = file.tokens.iter().find(|token| &token.id == token_id)
    {
        return vec![token];
    }
    let start = anchor.primary.start_byte;
    let end = anchor.primary.end_byte.max(start + 1);
    file.tokens
        .iter()
        .filter(|token| token.span.start_byte < end && token.span.end_byte > start)
        .take(MAX_PROJECTED)
        .collect()
}

pub fn role_code(role: TokenRole) -> &'static str {
    match role {
        TokenRole::Keyword => "keyword",
        TokenRole::Identifier => "identifier",
        TokenRole::TypeIdentifier => "type_identifier",
        TokenRole::FunctionName => "function_name",
        TokenRole::MethodName => "method_name",
        TokenRole::Parameter => "parameter",
        TokenRole::LocalVariable => "local_variable",
        TokenRole::Member => "member",
        TokenRole::ImportName => "import_name",
        TokenRole::Operator => "operator",
        TokenRole::NumberLiteral => "number_literal",
        TokenRole::StringLiteral => "string_literal",
        TokenRole::BooleanLiteral => "boolean_literal",
        TokenRole::NullLiteral => "null_literal",
        TokenRole::Comment => "comment",
        TokenRole::Punctuation => "punctuation",
        TokenRole::ConfigKey => "config_key",
        TokenRole::ConfigValue => "config_value",
        TokenRole::Unknown => "unknown",
    }
}

pub fn statement_code(kind: StatementKind) -> &'static str {
    match kind {
        StatementKind::Declaration => "declaration",
        StatementKind::Assignment => "assignment",
        StatementKind::Expression => "expression",
        StatementKind::Call => "call",
        StatementKind::Return => "return",
        StatementKind::Throw => "throw",
        StatementKind::Break => "break",
        StatementKind::Continue => "continue",
        StatementKind::Conditional => "conditional",
        StatementKind::Loop => "loop",
        StatementKind::Try => "try",
        StatementKind::Import => "import",
        StatementKind::Export => "export",
        StatementKind::Comment => "comment",
        StatementKind::Empty => "empty",
        StatementKind::ConfigEntry => "config_entry",
        StatementKind::Unknown => "unknown",
    }
}

pub fn block_code(kind: BlockKind) -> &'static str {
    match kind {
        BlockKind::Module => "module",
        BlockKind::Function => "function",
        BlockKind::Method => "method",
        BlockKind::Class => "class",
        BlockKind::Lambda => "lambda",
        BlockKind::Closure => "closure",
        BlockKind::Conditional => "conditional",
        BlockKind::Loop => "loop",
        BlockKind::ExceptionHandler => "exception_handler",
        BlockKind::Scope => "scope",
        BlockKind::Table => "table",
        BlockKind::Unknown => "unknown",
    }
}

pub fn symbol_scale(kind: SymbolKind) -> Scale {
    match kind {
        SymbolKind::Class | SymbolKind::Type => Scale::Block,
        _ => Scale::Block,
    }
}

pub fn knowledge_refs(ids: &[String], language: &str) -> Vec<KnowledgeRef> {
    let registry = glyphibe_knowledge::bundled();
    let mut seen = BTreeSet::new();
    ids.iter()
        .filter_map(|id| registry.get(id))
        .filter(|concept| seen.insert(concept.id.clone()))
        .map(|concept| KnowledgeRef {
            id: concept.id.clone(),
            label: concept.label.text(language).to_owned(),
            description: concept.description.text(language).to_owned(),
            prerequisites: concept.prerequisites.clone(),
            evidence: if language.starts_with("zh") {
                "内置原创知识条目。关联依据是语法，无法据此确定运行行为。"
            } else {
                "Bundled original knowledge entry. Syntax alone cannot establish runtime behavior."
            }
            .into(),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use glyphibe_parser::{AnalyzeOptions, SourceFile};

    fn engine(path: &str, source: &str) -> LearningEngine {
        let files = vec![SourceFile {
            path: path.to_owned(),
            source: source.to_owned(),
            crate_root: None,
        }];
        let (graph, resolver) = glyphibe_parser::analyze_sources_with_resolver(
            "acme/demo",
            "rev-1",
            &files,
            &AnalyzeOptions::default(),
        )
        .unwrap();
        LearningEngine::new(
            "acme/demo",
            "rev-1",
            resolver,
            &graph,
            vec![RegisterSource {
                path: path.to_owned(),
                source: source.to_owned(),
                snapshot: None,
            }],
        )
        .unwrap()
    }

    #[test]
    fn file_reading_avoids_token_statement_and_flow_extraction_even_at_design_depth() {
        for (path, source) in [
            ("one.ts", "export function entry(x: number){return x;}\n"),
            ("settings.toml", "[commands.run]\nargs = [\"a\", \"b\"]\n"),
        ] {
            let mut engine = engine(path, source);
            for scale in [Scale::File, Scale::Architecture] {
                let anchor = engine
                    .inspect(TargetRequest {
                        path: path.into(),
                        scale: Some(scale),
                        line: None,
                        column: None,
                        end_line: None,
                        end_column: None,
                        unit: None,
                        token_id: None,
                        block_id: None,
                    })
                    .unwrap();
                let explanation = engine
                    .explain(ExplainRequest {
                        anchor,
                        depth: 4,
                        language: None,
                    })
                    .unwrap();
                assert_eq!(explanation.scale, scale);
                let file = engine.file(path).unwrap();
                assert!(
                    file.tokens.is_empty()
                        && file.statements.is_empty()
                        && file.control_flow.is_empty()
                );
                assert!(file.blocks_by_line.is_empty());
            }
            engine.ensure_file(path).unwrap();
            assert!(!engine.file(path).unwrap().tokens.is_empty());
        }
    }

    #[test]
    fn token_anchor_resolves_parameter_without_name_guessing() {
        let source = "function move(velocity, acceleration, dt) {\n  velocity += acceleration * dt;\n  return velocity;\n}\n";
        let mut engine = engine("src/move.js", source);
        let anchor = engine
            .inspect(TargetRequest {
                path: "src/move.js".into(),
                scale: Some(Scale::Token),
                line: Some(2),
                column: Some(2),
                end_line: None,
                end_column: None,
                unit: Some(CoordinateUnit::Utf16CodeUnit),
                token_id: None,
                block_id: None,
            })
            .unwrap();
        assert_eq!(anchor.scale, Scale::Token);
        assert_eq!(anchor.primary.start_line, 2);
        let symbol = anchor.symbol.as_ref().expect("parameter symbol");
        assert_eq!(symbol.name, "velocity");
        assert!(symbol.resolved);
        let explanation = engine
            .explain(ExplainRequest {
                anchor: anchor.clone(),
                depth: 1,
                language: Some("en".into()),
            })
            .unwrap();
        let design = engine
            .explain(ExplainRequest {
                anchor,
                depth: 4,
                language: Some("en".into()),
            })
            .unwrap();
        assert_ne!(explanation.sections[0].body, design.sections[0].body);
        assert!(design.sections.iter().any(|section| section.id == "limits"));
    }

    #[test]
    fn line_and_block_keep_branch_structure() {
        let source = "def route(flag, items):\n    total = 0\n    for item in items:\n        if flag:\n            total += item\n        else:\n            total -= item\n    return total\n";
        let mut engine = engine("pkg/route.py", source);
        let block = engine
            .inspect(TargetRequest {
                path: "pkg/route.py".into(),
                scale: Some(Scale::Block),
                line: Some(4),
                column: Some(8),
                end_line: None,
                end_column: None,
                unit: Some(CoordinateUnit::Utf16CodeUnit),
                token_id: None,
                block_id: None,
            })
            .unwrap();
        assert_eq!(block.scale, Scale::Block);
        assert!(!block.block_ids.is_empty());
        let explanation = engine
            .explain(ExplainRequest {
                anchor: block,
                depth: 3,
                language: Some("en".into()),
            })
            .unwrap();
        let mechanism = explanation
            .sections
            .iter()
            .find(|section| section.id == "mechanism")
            .unwrap();
        assert!(mechanism.body.contains("nodes"));
        assert!(!mechanism.body.contains("flatten"));
        let line = engine
            .inspect(TargetRequest {
                path: "pkg/route.py".into(),
                scale: Some(Scale::Line),
                line: Some(7),
                column: None,
                end_line: None,
                end_column: None,
                unit: None,
                token_id: None,
                block_id: None,
            })
            .unwrap();
        assert_eq!(line.scale, Scale::Line);
        assert!(line.status == AnchorStatus::Complete);
    }

    #[test]
    fn partial_snapshot_does_not_invent_lines() {
        let source = "a = 1\nb = 2\nc = 3\n";
        let mut engine = engine("a.py", source);
        let mut snapshot = SourceSnapshot::new("acme/demo", "rev-1", "a.py", source);
        snapshot.complete = false;
        snapshot.observed_ranges = vec![glyphibe_core::ObservedRange {
            start_line: 2,
            end_line: 2,
        }];
        engine
            .register_source(RegisterSource {
                path: "a.py".into(),
                source: source.into(),
                snapshot: Some(snapshot),
            })
            .unwrap();
        let anchor = engine
            .inspect(TargetRequest {
                path: "a.py".into(),
                scale: Some(Scale::Line),
                line: Some(1),
                column: None,
                end_line: None,
                end_column: None,
                unit: None,
                token_id: None,
                block_id: None,
            })
            .unwrap();
        assert_eq!(anchor.status, AnchorStatus::Partial);
        assert!(anchor.token_id.is_none());
        assert!(
            anchor
                .notes
                .iter()
                .any(|note| note.contains("not observed"))
        );
    }

    #[test]
    fn stale_source_is_rejected() {
        let mut engine = engine("a.py", "x = 1\n");
        let snapshot = engine.snapshot("a.py").cloned().unwrap();
        let error = engine
            .register_source(RegisterSource {
                path: "a.py".into(),
                source: "x = 2\n".into(),
                snapshot: Some(snapshot),
            })
            .unwrap_err();
        assert!(error.to_string().contains("changed"));
    }

    #[test]
    fn anchor_from_a_replaced_snapshot_is_rejected() {
        let mut engine = engine("a.py", "x = 1\nprint(x)\n");
        let request = TargetRequest {
            path: "a.py".into(),
            scale: Some(Scale::Token),
            line: Some(2),
            column: Some(6),
            end_line: None,
            end_column: None,
            unit: Some(CoordinateUnit::Utf16CodeUnit),
            token_id: None,
            block_id: None,
        };
        let anchor = engine.inspect(request.clone()).unwrap();
        let old_token = anchor.token_id.clone().expect("token anchor");

        engine
            .register_source(RegisterSource {
                path: "a.py".into(),
                source: "x = 2\nprint(x)\n".into(),
                snapshot: None,
            })
            .unwrap();
        let fresh = engine.inspect(request).unwrap();
        assert_ne!(anchor.id, fresh.id);
        assert_ne!(old_token, fresh.token_id.clone().unwrap());

        let project = engine
            .project(ProjectRequest {
                anchor: anchor.clone(),
                target: Scale::Line,
                limit: None,
            })
            .unwrap_err();
        assert!(project.to_string().contains("different source snapshot"));
        assert!(engine.evidence(&anchor).is_err());
        assert!(engine.related(&anchor).is_err());
    }
}
