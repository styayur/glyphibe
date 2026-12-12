// SPDX-License-Identifier: MPL-2.0
//! Range-first analysis: the requested range plus named context, never a
//! partial view presented as the whole file.
use anyhow::{Context, Result, bail};
use glyphibe_core::{
    AnalysisCoverage, AnalysisProfile, AnalysisScopeKind, AnalysisScopeRequest, CoordinateUnit,
    DocumentKind, EffectiveRange, ExpansionReason, LearningFile, RangeAnalysis, RequestedRange,
    SCOPE_SCHEMA_VERSION, SourceSpan, StatementKind,
};

use crate::LearningEngine;

const MAX_CONTEXT_RANGES: usize = 24;
const MAX_ANCHORS: usize = 16;

/// Bumped whenever context expansion changes; part of the range cache identity
/// so an old expansion policy can never be reused for a new one.
pub(crate) const RANGE_CONTEXT_POLICY: &str = "range-context-v2";
const MAX_RANGE_CACHE: usize = 64;

#[derive(Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) struct RangeCacheKey {
    pub(crate) path: String,
    pub(crate) content_hash: String,
    /// Completeness and observed ranges are part of the snapshot identity: the
    /// same bytes can be observed differently by a partial page render.
    pub(crate) observed: String,
    pub(crate) scope: String,
    pub(crate) profile: String,
    pub(crate) start_line: Option<usize>,
    pub(crate) start_column: Option<usize>,
    pub(crate) end_line: Option<usize>,
    pub(crate) end_column: Option<usize>,
    pub(crate) unit: String,
    pub(crate) policy: String,
    pub(crate) parser_version: String,
    pub(crate) schema_version: u32,
}

impl RangeCacheKey {
    fn new(
        request: &AnalysisScopeRequest,
        snapshot: &glyphibe_core::SourceSnapshot,
        profile: AnalysisProfile,
    ) -> Self {
        let unit = request.unit.unwrap_or(CoordinateUnit::Utf16CodeUnit);
        Self {
            path: request.path.clone(),
            content_hash: snapshot.content_hash.clone(),
            observed: format!(
                "{}:{:?}:{}:{}",
                snapshot.complete, snapshot.observed_ranges, snapshot.line_count, snapshot.byte_len
            ),
            scope: format!("{:?}", request.scope),
            profile: format!("{profile:?}"),
            start_line: request.start_line,
            start_column: request.start_column,
            end_line: request.end_line,
            end_column: request.end_column,
            unit: format!("{unit:?}"),
            policy: RANGE_CONTEXT_POLICY.to_owned(),
            parser_version: glyphibe_parser::PARSER_VERSION.to_owned(),
            schema_version: SCOPE_SCHEMA_VERSION,
        }
    }
}

#[derive(Clone, Copy)]
struct ByteRange {
    start: usize,
    end: usize,
}

impl ByteRange {
    fn hits(&self, span: &SourceSpan) -> bool {
        span.start_byte < self.end && span.end_byte > self.start
    }
}

#[derive(Clone)]
struct ContextRange {
    range: ByteRange,
    reasons: Vec<ExpansionReason>,
    note: String,
}

struct LineIndex<'a> {
    source: &'a str,
    starts: &'a [usize],
}

impl<'a> LineIndex<'a> {
    fn position(&self, offset: usize) -> (usize, usize) {
        let offset = offset.min(self.source.len());
        let index = match self.starts.binary_search(&offset) {
            Ok(index) => index,
            Err(index) => index.saturating_sub(1),
        };
        (index + 1, offset.saturating_sub(self.starts[index]) + 1)
    }

    /// Zero-based column at `offset` in the requested coordinate unit.
    fn column(&self, offset: usize, unit: CoordinateUnit) -> usize {
        let offset = offset.min(self.source.len());
        let (line, byte_column) = self.position(offset);
        if unit == CoordinateUnit::Utf8Byte {
            return byte_column.saturating_sub(1);
        }
        let start = self.starts[line - 1];
        let slice = &self.source[start..offset];
        match unit {
            CoordinateUnit::Utf16CodeUnit => slice.encode_utf16().count(),
            CoordinateUnit::Char => slice.chars().count(),
            CoordinateUnit::Utf8Byte => byte_column.saturating_sub(1),
        }
    }

    fn offset(
        &self,
        line: usize,
        column: usize,
        unit: CoordinateUnit,
        file: &LearningFile,
    ) -> Option<usize> {
        if !file.snapshot.observed(line) {
            return None;
        }
        let start = *self.starts.get(line.checked_sub(1)?)?;
        let end = self.starts.get(line).copied().unwrap_or(self.source.len());
        Some(
            start
                + glyphibe_core::position_to_byte(&self.source[start..end], 1, column, unit, None)?,
        )
    }

    fn line_end(&self, line: usize) -> Option<usize> {
        if line == 0 {
            return None;
        }
        let start = *self.starts.get(line - 1)?;
        let end = self
            .starts
            .get(line)
            .map(|next| next.saturating_sub(1))
            .unwrap_or(self.source.len());
        Some(end.max(start))
    }
}

impl LearningEngine {
    pub fn analyze_scope(&mut self, request: AnalysisScopeRequest) -> Result<RangeAnalysis> {
        self.last_range_cache_hit = false;
        if request.path.is_empty() || request.path.contains('\\') || request.path.contains(':') {
            bail!("analysis scope path must be repository-relative");
        }
        let snapshot = self
            .snapshot(&request.path)
            .context("source is not available")?
            .clone();
        let profile = match request.scope {
            AnalysisScopeKind::File => AnalysisProfile::FullFile,
            AnalysisScopeKind::Repository => AnalysisProfile::RepositoryProjection,
            _ => AnalysisProfile::Focused,
        };
        // Range identity: snapshot + requested range + context policy + profile
        // + parser/schema version. Account isolation comes from the engine being
        // scoped to one repository revision and one extension session.
        let cache_key = RangeCacheKey::new(&request, &snapshot, profile);
        if let Some(cached) = self.range_cache.get(&cache_key) {
            self.last_range_cache_hit = true;
            return Ok(cached.clone());
        }
        if profile == AnalysisProfile::Focused {
            let first_line = request.start_line.context("a start line is required")?;
            let last_line = request.end_line.unwrap_or(first_line);
            if !snapshot.complete
                && !(first_line..=last_line.min(snapshot.line_count))
                    .all(|line| snapshot.observed(line))
            {
                bail!("the requested range was not observed in this snapshot");
            }
            if last_line < first_line || first_line == 0 || last_line > snapshot.line_count {
                bail!("requested lines are outside the observed range");
            }
            self.ensure_range(
                &request.path,
                glyphibe_parser::RangeOptions {
                    first_line,
                    last_line,
                    bytes: if matches!(
                        request.scope,
                        AnalysisScopeKind::Selection | AnalysisScopeKind::EnclosingBlock
                    ) {
                        self.selection_bytes(
                            &request.path,
                            first_line,
                            request.start_column.unwrap_or_default(),
                            last_line,
                            request.end_column,
                            request.unit.unwrap_or(CoordinateUnit::Utf16CodeUnit),
                        )
                    } else {
                        None
                    },
                    enclosing_block: request.scope == AnalysisScopeKind::EnclosingBlock,
                    include_control_flow: false,
                    include_imports: true,
                },
            )?;
        } else {
            self.ensure_file(&request.path)?;
        }
        let file = self.file(&request.path)?;
        let source = self.source_of(&snapshot.path)?;
        let index = LineIndex {
            source,
            starts: &self.sources[&snapshot.path].line_starts,
        };
        if snapshot.line_count == 0 {
            bail!("snapshot has no observable lines");
        }
        let unit = request.unit.unwrap_or(CoordinateUnit::Utf16CodeUnit);
        let document_kind = if file.language == "toml" {
            DocumentKind::ConfigDocument
        } else {
            DocumentKind::SourceCode
        };

        let (requested, requested_byte) =
            self.requested_range(&request, file, source, &index, unit)?;
        let mut contexts = Vec::new();
        let mut notes = Vec::new();
        let (start_line, end_line) = (requested.start_line, requested.end_line);
        match request.scope {
            AnalysisScopeKind::File => {
                contexts.push(ContextRange {
                    range: ByteRange {
                        start: 0,
                        end: source.len(),
                    },
                    reasons: Vec::new(),
                    note: "requested whole-file range".into(),
                });
            }
            AnalysisScopeKind::Repository => {
                contexts.push(ContextRange {
                    range: ByteRange {
                        start: 0,
                        end: source.len(),
                    },
                    reasons: vec![ExpansionReason::OtherExplicitReason],
                    note:
                        "repository scope projects this file; cross-file graph coverage comes from session analysis"
                            .into(),
                });
                notes.push(
                    "Repository scope shows this file's learning objects; cross-file repository coverage is reported by session analysis."
                        .into(),
                );
            }
            AnalysisScopeKind::Selection
            | AnalysisScopeKind::LineRange
            | AnalysisScopeKind::EnclosingBlock => {
                let mut base = ContextRange {
                    range: requested_byte,
                    reasons: vec![ExpansionReason::OtherExplicitReason],
                    note: "requested range".into(),
                };
                if request.scope == AnalysisScopeKind::EnclosingBlock {
                    base.reasons = vec![if document_kind == DocumentKind::ConfigDocument {
                        ExpansionReason::ConfigurationTable
                    } else {
                        ExpansionReason::EnclosingBlock
                    }];
                    base.note = "requested enclosing block".into();
                }
                contexts.push(base);
                let mut seen = Vec::new();
                let mut found_block = false;
                for (line, byte) in [
                    (
                        start_line,
                        request.start_column.map(|_| requested_byte.start),
                    ),
                    (
                        end_line,
                        request.end_column.map(|_| {
                            requested_byte
                                .end
                                .saturating_sub(1)
                                .max(requested_byte.start)
                        }),
                    ),
                ] {
                    if let Some(block) = super::block_at(file, line, byte) {
                        found_block = true;
                        if seen.contains(&block.id) {
                            continue;
                        }
                        seen.push(block.id.clone());
                        let reason = if document_kind == DocumentKind::ConfigDocument {
                            ExpansionReason::ConfigurationTable
                        } else {
                            ExpansionReason::EnclosingBlock
                        };
                        let body_requested = request.scope == AnalysisScopeKind::EnclosingBlock
                            || document_kind == DocumentKind::ConfigDocument;
                        let end = if body_requested {
                            block.span.end_byte
                        } else {
                            index
                                .line_end(block.span.start_line)
                                .unwrap_or(block.span.start_byte)
                                .min(block.span.end_byte)
                        };
                        contexts.push(ContextRange {
                            range: ByteRange {
                                start: block.span.start_byte,
                                end,
                            },
                            reasons: vec![reason],
                            note: format!(
                                "enclosing block {} (lines {}–{})",
                                block.name, block.span.start_line, block.span.end_line
                            ),
                        });
                    }
                }
                if document_kind == DocumentKind::SourceCode {
                    for span in file
                        .statements
                        .iter()
                        .map(|s| &s.span)
                        .chain(file.tokens.iter().map(|t| &t.span))
                        .filter(|s| {
                            requested_byte.hits(s)
                                && (s.start_byte < requested_byte.start
                                    || s.end_byte > requested_byte.end)
                        })
                    {
                        contexts.push(ContextRange {
                            range: ByteRange {
                                start: span.start_byte,
                                end: span.end_byte,
                            },
                            reasons: vec![ExpansionReason::DeclarationContext],
                            note: "syntax containing the selection".into(),
                        });
                    }
                    for statement in file
                        .statements
                        .iter()
                        .filter(|statement| statement.kind == StatementKind::Import)
                        .take(MAX_CONTEXT_RANGES / 2)
                    {
                        if contexts.iter().any(|context| {
                            context.range.start <= statement.span.start_byte
                                && context.range.end >= statement.span.end_byte
                        }) {
                            continue;
                        }
                        contexts.push(ContextRange {
                            range: ByteRange {
                                start: statement.span.start_byte,
                                end: statement.span.end_byte,
                            },
                            reasons: vec![ExpansionReason::ImportContext],
                            note: "module import context".into(),
                        });
                    }
                }
                if request.scope == AnalysisScopeKind::Selection
                    && let Some(token) = token_at(file, requested_byte.start)
                    && let Some(symbol) = &token.symbol
                    && let Some(span) = &symbol.span
                    && span.path == snapshot.path
                    && !contexts.iter().any(|context| {
                        context.range.start <= span.start_byte && context.range.end >= span.end_byte
                    })
                {
                    contexts.push(ContextRange {
                        range: ByteRange {
                            start: span.start_byte,
                            end: span.end_byte,
                        },
                        reasons: vec![ExpansionReason::ReferencedSymbol],
                        note: format!("statically resolved definition of {}", symbol.name),
                    });
                }
                if request.scope == AnalysisScopeKind::EnclosingBlock && !found_block {
                    if let Some(base) = contexts.first_mut() {
                        base.reasons = vec![ExpansionReason::OtherExplicitReason];
                        base.note = "requested range".into();
                    }
                    notes.push(
                        "No enclosing block was proven; the requested line range is the fallback scope."
                            .into(),
                    );
                }
            }
        }
        let merged = merge_contexts(contexts);
        let effective: Vec<EffectiveRange> = merged
            .iter()
            .map(|context| {
                let (start_line, _) = index.position(context.range.start);
                let (end_line, _) = index.position(context.range.end);
                EffectiveRange {
                    start_line,
                    start_column: index.column(context.range.start, unit),
                    end_line,
                    end_column: index.column(context.range.end, unit),
                    start_byte: context.range.start,
                    end_byte: context.range.end,
                    reasons: context.reasons.clone(),
                    note: context.note.clone(),
                }
            })
            .collect();
        let tokens: Vec<_> = file
            .tokens
            .iter()
            .filter(|token| merged.iter().any(|range| range.range.hits(&token.span)))
            .cloned()
            .collect();
        let statements: Vec<_> = file
            .statements
            .iter()
            .filter(|statement| merged.iter().any(|range| range.range.hits(&statement.span)))
            .cloned()
            .collect();
        let blocks: Vec<_> = file
            .blocks
            .iter()
            .filter(|block| merged.iter().any(|range| range.range.hits(&block.span)))
            .cloned()
            .collect();
        let mut anchors = Vec::new();
        if let Some(token) = token_at(file, requested_byte.start) {
            anchors.push(self.token_anchor(
                file,
                token,
                Vec::new(),
                glyphibe_core::AnchorStatus::Complete,
            ));
        }
        if requested.start_line <= snapshot.line_count {
            anchors.push(self.line_anchor(file, requested.start_line));
        }
        if let Some(block) = super::block_at(
            file,
            requested.start_line,
            request.start_column.map(|_| requested_byte.start),
        ) {
            anchors.push(self.block_anchor(file, block));
        }
        let mut seen = Vec::new();
        anchors.retain(|anchor| {
            if seen.contains(&anchor.id) {
                false
            } else {
                seen.push(anchor.id.clone());
                true
            }
        });
        anchors.truncate(MAX_ANCHORS);
        let effective_lines: usize = effective.iter().map(EffectiveRange::line_count).sum();
        let complete = !file.limitations.iter().any(|s| {
            s.starts_with("Extraction stopped at a safety budget")
                || s.starts_with("Syntax errors in this snapshot")
        }) && snapshot.complete
            && requested.end_line <= snapshot.line_count
            && effective.iter().any(|range| {
                range.start_byte <= requested_byte.start && range.end_byte >= requested_byte.end
            });
        notes.push(
            "The file was parsed once for syntax boundaries; only the requested range and the named context ranges are returned as analysis objects."
                .into(),
        );
        if document_kind == DocumentKind::ConfigDocument {
            notes.push(
                "Configuration values are parsed as data. Declared programs, arguments and scripts are never executed."
                    .into(),
            );
        }
        let mut limitations = file.limitations.clone();
        limitations.push("Coverage is explicit: omitted lines are outside the effective range, not unanalyzed proof.".into());
        limitations.sort();
        limitations.dedup();
        let requested_lines = requested.line_count();
        let analysis = RangeAnalysis {
            schema_version: SCOPE_SCHEMA_VERSION,
            snapshot: snapshot.id(),
            document_kind,
            language: file.language.clone(),
            scope: request.scope,
            profile,
            requested,
            effective,
            coverage: AnalysisCoverage {
                requested_lines,
                effective_lines,
                parsed_lines: snapshot.line_count,
                analyzed_tokens: tokens.len(),
                analyzed_statements: statements.len(),
                analyzed_blocks: blocks.len(),
                complete,
                notes,
            },
            anchors,
            tokens,
            statements,
            blocks,
            limitations,
        };
        // Full-file results can hold tens of thousands of objects; caching them
        // would dominate memory for little reuse. Focused ranges are the useful
        // and bounded cache entries.
        let object_count =
            analysis.tokens.len() + analysis.statements.len() + analysis.blocks.len();
        if profile != AnalysisProfile::RepositoryProjection && object_count <= 4_000 {
            if self.range_cache.len() >= MAX_RANGE_CACHE
                && !self.range_cache.contains_key(&cache_key)
                && let Some(oldest) = self.range_cache.keys().next().cloned()
            {
                self.range_cache.remove(&oldest);
            }
            self.range_cache.insert(cache_key, analysis.clone());
        }
        Ok(analysis)
    }

    fn requested_range(
        &self,
        request: &AnalysisScopeRequest,
        file: &LearningFile,
        source: &str,
        index: &LineIndex<'_>,
        unit: CoordinateUnit,
    ) -> Result<(RequestedRange, ByteRange)> {
        let snapshot = &file.snapshot;
        if matches!(
            request.scope,
            AnalysisScopeKind::File | AnalysisScopeKind::Repository
        ) {
            let requested = RequestedRange {
                start_line: 1,
                start_column: 0,
                end_line: snapshot.line_count,
                end_column: index.column(source.len(), unit),
                unit,
            };
            return Ok((
                requested,
                ByteRange {
                    start: 0,
                    end: source.len(),
                },
            ));
        }
        let Some(start_line) = request.start_line else {
            bail!("a start line is required for selection, line range or block scope");
        };
        if start_line == 0 || start_line > snapshot.line_count {
            bail!(
                "start line {} is outside the observed 1-{}",
                start_line,
                snapshot.line_count
            );
        }
        let end_line = request.end_line.unwrap_or(start_line);
        if end_line < start_line || end_line > snapshot.line_count {
            bail!(
                "end line {} is outside the observed range starting at {}",
                end_line,
                start_line
            );
        }
        if !snapshot.observed(start_line) || !snapshot.observed(end_line) {
            bail!("the requested range was not observed in this snapshot");
        }
        let start_column = request.start_column.unwrap_or(0);
        let start = index
            .offset(start_line, start_column, unit, file)
            .context("start column is outside the observed source")?;
        let end = match (request.scope, request.end_column) {
            (AnalysisScopeKind::LineRange, _) => index.line_end(end_line).unwrap_or(start),
            (_, Some(column)) => index.offset(end_line, column, unit, file).unwrap_or(start),
            (_, None) if end_line > start_line => index.line_end(end_line).unwrap_or(start),
            _ => {
                let span = token_at(file, start).map(|token| token.span.clone());
                span.map(|span| span.end_byte)
                    .or_else(|| index.line_end(end_line))
                    .unwrap_or(start)
            }
        };
        let requested = RequestedRange {
            start_line,
            start_column,
            end_line,
            end_column: request
                .end_column
                .unwrap_or_else(|| index.column(end, unit)),
            unit,
        };
        Ok((
            requested,
            ByteRange {
                start,
                end: end.max(start),
            },
        ))
    }
}

fn merge_contexts(mut contexts: Vec<ContextRange>) -> Vec<ContextRange> {
    contexts.retain(|context| context.range.start < context.range.end);
    contexts.sort_by_key(|context| (context.range.start, context.range.end));
    let mut merged: Vec<ContextRange> = Vec::new();
    for context in contexts {
        if let Some(last) = merged.last_mut()
            && context.range.start <= last.range.end
        {
            last.range.end = last.range.end.max(context.range.end);
            for reason in context.reasons {
                if !last.reasons.contains(&reason) {
                    last.reasons.push(reason);
                }
            }
            if !last.note.contains(&context.note) {
                last.note.push_str("; ");
                last.note.push_str(&context.note);
            }
            continue;
        }
        merged.push(context);
        if merged.len() >= MAX_CONTEXT_RANGES {
            break;
        }
    }
    merged
}

fn token_at(file: &LearningFile, offset: usize) -> Option<&glyphibe_core::LearningToken> {
    file.tokens
        .iter()
        .find(|token| token.span.start_byte <= offset && token.span.end_byte > offset)
}

#[cfg(test)]
mod tests {
    use super::*;
    use glyphibe_core::{AnalysisScopeKind, DocumentKind};
    use glyphibe_parser::{AnalyzeOptions, SourceFile};

    const PYTHON: &str = "from os import path\n\ndef helper():\n    value = 1\n    return value\n\ndef target(flag):\n    total = helper()\n    if flag:\n        total += 1\n    return total\n";

    const TOML: &str = "[commands.syntax]\nprogram = \"cargo\"\nargs = [\"check\"]\n\n[commands.test]\nprogram = \"cargo\"\nargs = [\"test\"]\n";

    fn engine(sources: &[(&str, &str)]) -> LearningEngine {
        let files: Vec<SourceFile> = sources
            .iter()
            .map(|(path, source)| SourceFile {
                path: (*path).to_owned(),
                source: (*source).to_owned(),
                crate_root: None,
            })
            .collect();
        let (graph, resolver) = glyphibe_parser::analyze_sources_with_resolver(
            "acme/range",
            "rev-range",
            &files,
            &AnalyzeOptions::default(),
        )
        .expect("range fixture analysis");
        LearningEngine::new(
            "acme/range",
            "rev-range",
            resolver,
            &graph,
            sources
                .iter()
                .map(|(path, source)| crate::RegisterSource {
                    path: (*path).to_owned(),
                    source: (*source).to_owned(),
                    snapshot: None,
                })
                .collect(),
        )
        .expect("range fixture registration")
    }

    fn request(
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

    #[test]
    fn selection_keeps_requested_range_and_named_context_separate() {
        let mut engine = engine(&[("src/main.py", PYTHON)]);
        let request = AnalysisScopeRequest {
            path: "src/main.py".into(),
            scope: AnalysisScopeKind::Selection,
            start_line: Some(8),
            start_column: Some(12),
            end_line: Some(8),
            end_column: Some(18),
            unit: Some(CoordinateUnit::Utf16CodeUnit),
        };
        let analysis = engine.analyze_scope(request).expect("selection analysis");
        assert_eq!(analysis.document_kind, DocumentKind::SourceCode);
        assert_eq!(analysis.requested.start_line, 8);
        assert_eq!(analysis.requested.end_line, 8);
        assert!(analysis.effective.iter().any(|range| {
            range.reasons.contains(&ExpansionReason::EnclosingBlock)
                && range.note.contains("target")
        }));
        assert!(
            analysis
                .effective
                .iter()
                .any(|range| { range.reasons.contains(&ExpansionReason::ImportContext) })
        );
        assert!(analysis.effective.iter().any(|range| {
            range.reasons.contains(&ExpansionReason::ReferencedSymbol)
                && range.note.contains("helper")
        }));
        assert!(analysis.effective.iter().any(|range| {
            range
                .reasons
                .contains(&ExpansionReason::OtherExplicitReason)
        }));
        assert!(analysis.coverage.complete);
        assert_eq!(analysis.coverage.requested_lines, 1);
        for token in &analysis.tokens {
            assert!(analysis.effective.iter().any(|range| {
                range.start_byte <= token.span.start_byte && range.end_byte >= token.span.end_byte
            }));
        }
        assert!(analysis.tokens.iter().any(|token| token.text == "helper"));
    }

    #[test]
    fn line_range_uses_line_ends_and_reports_coverage() {
        let mut engine = engine(&[("src/main.py", PYTHON)]);
        let analysis = engine
            .analyze_scope(request(
                "src/main.py",
                AnalysisScopeKind::LineRange,
                8,
                Some(9),
            ))
            .expect("line range analysis");
        assert_eq!(analysis.requested.start_line, 8);
        assert_eq!(analysis.requested.end_line, 9);
        assert_eq!(analysis.profile, AnalysisProfile::Focused);
        assert!(
            analysis
                .effective
                .iter()
                .any(|range| { range.start_line <= 8 && range.end_line >= 9 })
        );
        assert!(analysis.coverage.complete);
        assert!(analysis.statements.iter().all(|statement| {
            analysis.effective.iter().any(|range| {
                range.start_byte <= statement.span.start_byte
                    && range.end_byte >= statement.span.end_byte
            })
        }));
    }

    #[test]
    fn enclosing_block_finds_function_without_fallback_note() {
        let mut engine = engine(&[("src/main.py", PYTHON)]);
        let analysis = engine
            .analyze_scope(request(
                "src/main.py",
                AnalysisScopeKind::EnclosingBlock,
                8,
                None,
            ))
            .expect("block analysis");
        assert!(analysis.effective.iter().any(|range| {
            range.reasons.contains(&ExpansionReason::EnclosingBlock)
                && range.note.contains("target")
                && range.start_line == 7
                && range.end_line == 11
        }));
        assert!(
            !analysis
                .coverage
                .notes
                .iter()
                .any(|note| note.contains("No enclosing block"))
        );
    }

    #[test]
    fn toml_tables_are_structure_not_execution() {
        let mut engine = engine(&[("config.toml", TOML)]);
        let analysis = engine
            .analyze_scope(request(
                "config.toml",
                AnalysisScopeKind::Selection,
                6,
                None,
            ))
            .expect("toml analysis");
        assert_eq!(analysis.document_kind, DocumentKind::ConfigDocument);
        assert_eq!(analysis.language, "toml");
        assert!(
            analysis
                .effective
                .iter()
                .any(|range| { range.reasons.contains(&ExpansionReason::ConfigurationTable) })
        );
        for statement in &analysis.statements {
            assert_eq!(statement.kind, StatementKind::ConfigEntry);
            assert!(statement.limitation.contains("never executed"));
        }
        assert!(
            analysis
                .coverage
                .notes
                .iter()
                .any(|note| { note.contains("never executed") })
        );
        let capabilities = engine
            .capabilities(crate::CapabilityRequest {
                path: "config.toml".into(),
            })
            .expect("toml capabilities");
        assert!(capabilities.token && capabilities.block && !capabilities.control_flow);
    }

    #[test]
    fn file_scope_is_explicit_and_repository_projection_is_named() {
        let mut engine = engine(&[("src/main.py", PYTHON)]);
        let file = engine
            .analyze_scope(request("src/main.py", AnalysisScopeKind::File, 1, None))
            .expect("file analysis");
        assert_eq!(file.profile, AnalysisProfile::FullFile);
        assert_eq!(file.requested.start_line, 1);
        assert_eq!(file.requested.end_line, 11);
        assert!(file.coverage.complete);
        let repository = engine
            .analyze_scope(request(
                "src/main.py",
                AnalysisScopeKind::Repository,
                1,
                None,
            ))
            .expect("repository projection");
        assert_eq!(repository.profile, AnalysisProfile::RepositoryProjection);
        assert!(
            repository
                .coverage
                .notes
                .iter()
                .any(|note| note.contains("session analysis"))
        );
    }

    #[test]
    fn out_of_range_and_unobserved_lines_are_rejected() {
        let mut engine = engine(&[("src/main.py", PYTHON)]);
        assert!(
            engine
                .analyze_scope(request(
                    "src/main.py",
                    AnalysisScopeKind::LineRange,
                    99,
                    None
                ))
                .is_err()
        );
        assert!(
            engine
                .analyze_scope(request(
                    "src/main.py",
                    AnalysisScopeKind::LineRange,
                    0,
                    None
                ))
                .is_err()
        );
    }

    #[test]
    fn columns_follow_the_declared_coordinate_unit() {
        let source = "text = \"🚀é\"\n";
        let mut engine = engine(&[("src/uni.py", source)]);
        let utf16 = engine
            .analyze_scope(request(
                "src/uni.py",
                AnalysisScopeKind::LineRange,
                1,
                Some(1),
            ))
            .expect("utf16 line range");
        assert_eq!(utf16.requested.end_column, 12);
        assert!(utf16.effective.iter().all(|range| range.end_column <= 12));
        let mut bytes = request("src/uni.py", AnalysisScopeKind::LineRange, 1, Some(1));
        bytes.unit = Some(CoordinateUnit::Utf8Byte);
        let utf8 = engine.analyze_scope(bytes).expect("utf8 line range");
        assert_eq!(utf8.requested.unit, CoordinateUnit::Utf8Byte);
        assert_eq!(utf8.requested.end_column, 15);
        assert!(utf8.effective.iter().all(|range| range.end_column <= 15));
    }

    #[test]
    fn range_cache_reuses_only_the_same_snapshot_range_and_profile() {
        let mut engine = engine(&[("src/main.py", PYTHON)]);
        let first = engine
            .analyze_scope(request(
                "src/main.py",
                AnalysisScopeKind::LineRange,
                8,
                Some(9),
            ))
            .expect("first range analysis");
        assert_eq!(engine.range_cache_len(), 1);
        let again = engine
            .analyze_scope(request(
                "src/main.py",
                AnalysisScopeKind::LineRange,
                8,
                Some(9),
            ))
            .expect("cached range analysis");
        assert_eq!(first, again);
        assert_eq!(engine.range_cache_len(), 1);
        engine
            .analyze_scope(request(
                "src/main.py",
                AnalysisScopeKind::LineRange,
                9,
                Some(9),
            ))
            .expect("different range");
        assert_eq!(engine.range_cache_len(), 2);
        engine
            .analyze_scope(request("src/main.py", AnalysisScopeKind::File, 1, None))
            .expect("different profile");
        assert_eq!(engine.range_cache_len(), 3);
    }

    #[test]
    fn replacing_a_source_invalidates_its_range_cache() {
        let mut engine = engine(&[("src/main.py", PYTHON)]);
        let before = engine
            .analyze_scope(request(
                "src/main.py",
                AnalysisScopeKind::LineRange,
                8,
                Some(9),
            ))
            .expect("range analysis");
        assert_eq!(engine.range_cache_len(), 1);
        engine
            .register_source(crate::RegisterSource {
                path: "src/main.py".into(),
                source: PYTHON.replace("total += 1", "total += 2"),
                snapshot: None,
            })
            .expect("replacement source");
        assert_eq!(engine.range_cache_len(), 0);
        let after = engine
            .analyze_scope(request(
                "src/main.py",
                AnalysisScopeKind::LineRange,
                8,
                Some(9),
            ))
            .expect("fresh range analysis");
        assert_ne!(before.snapshot.content_hash, after.snapshot.content_hash);
    }
}
