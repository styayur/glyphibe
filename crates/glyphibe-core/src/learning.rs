// SPDX-License-Identifier: MPL-2.0
//! Learning-scale coordinates shared by the native and browser kernels.
//!
//! A learning object is a snapshot-bound view over source syntax. It is never
//! merged into the repository graph: tokens, statements and control-flow edges
//! stay in a per-file cache so that selecting one word cannot grow the global
//! graph.
use serde::{Deserialize, Serialize};

use crate::{EvidenceKind, SourceSpan, stable_id};

pub const LEARNING_SCHEMA_VERSION: u32 = 1;
const MAX_SNAPSHOT_NOTE: usize = 400;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, Hash)]
#[serde(rename_all = "snake_case")]
pub enum Scale {
    Token,
    Line,
    Block,
    File,
    Architecture,
}

impl Scale {
    pub fn label(self) -> &'static str {
        match self {
            Self::Token => "token",
            Self::Line => "line",
            Self::Block => "block",
            Self::File => "file",
            Self::Architecture => "architecture",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AnchorStatus {
    Complete,
    Partial,
    Ambiguous,
    Unknown,
    Stale,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CoordinateUnit {
    Utf8Byte,
    Utf16CodeUnit,
    Char,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SnapshotId {
    pub repository: String,
    pub revision: String,
    pub path: String,
    pub content_hash: String,
}

impl SnapshotId {
    pub fn new(
        repository: impl Into<String>,
        revision: impl Into<String>,
        path: impl Into<String>,
        content_hash: impl Into<String>,
    ) -> Self {
        Self {
            repository: repository.into(),
            revision: revision.into(),
            path: path.into(),
            content_hash: content_hash.into(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ObservedRange {
    pub start_line: usize,
    pub end_line: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SourceSnapshot {
    pub schema_version: u32,
    pub repository: String,
    pub revision: String,
    pub path: String,
    pub content_hash: String,
    pub byte_len: usize,
    pub line_count: usize,
    /// False when the browser could only observe part of the rendered file.
    pub complete: bool,
    /// Rendered line ranges when the source is partial. Empty means unknown.
    pub observed_ranges: Vec<ObservedRange>,
    pub note: String,
}

impl SourceSnapshot {
    pub fn new(
        repository: impl Into<String>,
        revision: impl Into<String>,
        path: impl Into<String>,
        source: &str,
    ) -> Self {
        let line_count = source.lines().count().max(1);
        Self {
            schema_version: LEARNING_SCHEMA_VERSION,
            repository: repository.into(),
            revision: revision.into(),
            path: path.into(),
            content_hash: crate::fingerprint(source),
            byte_len: source.len(),
            line_count,
            complete: true,
            observed_ranges: Vec::new(),
            note: String::new(),
        }
    }

    pub fn id(&self) -> SnapshotId {
        SnapshotId::new(
            self.repository.clone(),
            self.revision.clone(),
            self.path.clone(),
            self.content_hash.clone(),
        )
    }

    pub fn observed(&self, line: usize) -> bool {
        self.complete
            || self
                .observed_ranges
                .iter()
                .any(|range| line >= range.start_line && line <= range.end_line)
    }

    pub fn validate(&self) -> anyhow::Result<()> {
        if self.schema_version != LEARNING_SCHEMA_VERSION {
            anyhow::bail!("unsupported learning schema version");
        }
        crate::validate_source_path(&self.path)?;
        if self.content_hash.len() != 64 {
            anyhow::bail!("snapshot content hash must be sha-256");
        }
        if self
            .observed_ranges
            .iter()
            .any(|r| r.start_line == 0 || r.end_line < r.start_line || r.end_line > self.line_count)
        {
            anyhow::bail!("observed range is outside the snapshot");
        }
        Ok(())
    }

    pub fn bind_note(&self, note: impl Into<String>) -> Self {
        let mut next = self.clone();
        let mut text = note.into();
        text.truncate(MAX_SNAPSHOT_NOTE);
        next.note = text;
        next
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TokenRole {
    Keyword,
    Identifier,
    TypeIdentifier,
    FunctionName,
    MethodName,
    Parameter,
    LocalVariable,
    Member,
    ImportName,
    Operator,
    NumberLiteral,
    StringLiteral,
    BooleanLiteral,
    NullLiteral,
    Comment,
    Punctuation,
    /// TOML key (bare or quoted) in a configuration document.
    ConfigKey,
    /// TOML value in a configuration document.
    ConfigValue,
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SymbolKind {
    Function,
    Method,
    Class,
    Variable,
    Constant,
    Parameter,
    Type,
    Import,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SymbolRef {
    pub id: String,
    /// Repository-graph fact key when this symbol has a graph node.
    pub key: Option<String>,
    pub name: String,
    pub kind: SymbolKind,
    pub path: String,
    pub scope: String,
    pub span: Option<SourceSpan>,
    /// True only when static name/scope resolution found exactly one target.
    pub resolved: bool,
    pub note: String,
}

impl SymbolRef {
    pub fn local(name: impl Into<String>, kind: SymbolKind, path: &str, scope: &str) -> Self {
        let name = name.into();
        Self {
            id: stable_id(&["symbol", path, scope, &name, kind_code(kind)]),
            key: None,
            name,
            kind,
            path: path.to_owned(),
            scope: scope.to_owned(),
            span: None,
            resolved: false,
            note: String::new(),
        }
    }
}

fn kind_code(kind: SymbolKind) -> &'static str {
    match kind {
        SymbolKind::Function => "function",
        SymbolKind::Method => "method",
        SymbolKind::Class => "class",
        SymbolKind::Variable => "variable",
        SymbolKind::Constant => "constant",
        SymbolKind::Parameter => "parameter",
        SymbolKind::Type => "type",
        SymbolKind::Import => "import",
        SymbolKind::Unknown => "unknown",
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LearningToken {
    pub id: String,
    pub text: String,
    pub role: TokenRole,
    pub span: SourceSpan,
    /// Tree-sitter node kind; anonymous tokens keep their literal kind.
    pub syntax_kind: String,
    pub parent_kind: String,
    pub field_name: Option<String>,
    pub scope: String,
    pub is_declaration: bool,
    pub is_reference: bool,
    pub symbol: Option<SymbolRef>,
    /// In-file confirmed references to the declaration introduced here.
    pub references: Vec<SourceSpan>,
    pub block_id: Option<String>,
    pub statement_ids: Vec<String>,
    pub note: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StatementKind {
    Declaration,
    Assignment,
    Expression,
    Call,
    Return,
    Throw,
    Break,
    Continue,
    Conditional,
    Loop,
    Try,
    Import,
    Export,
    Comment,
    Empty,
    /// One `key = value` entry in a configuration document.
    ConfigEntry,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NameUse {
    pub name: String,
    pub span: SourceSpan,
    pub symbol: Option<SymbolRef>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CallSite {
    pub name: String,
    pub span: SourceSpan,
    pub target: Option<SymbolRef>,
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LearningStatement {
    pub id: String,
    pub kind: StatementKind,
    pub span: SourceSpan,
    /// One-based physical lines covered by the statement.
    pub lines: Vec<usize>,
    pub block_id: Option<String>,
    pub text: String,
    pub reads: Vec<NameUse>,
    pub writes: Vec<NameUse>,
    pub calls: Vec<CallSite>,
    pub condition: Option<String>,
    pub limitation: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BlockKind {
    Module,
    Function,
    Method,
    Class,
    Lambda,
    Closure,
    Conditional,
    Loop,
    ExceptionHandler,
    Scope,
    /// A TOML document, standard table, inline table or array-of-tables entry.
    Table,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LearningBlock {
    pub id: String,
    pub kind: BlockKind,
    pub name: String,
    pub span: SourceSpan,
    pub parent: Option<String>,
    pub children: Vec<String>,
    pub statement_ids: Vec<String>,
    pub parameters: Vec<String>,
    pub locals: Vec<String>,
    pub calls: Vec<CallSite>,
    pub limitation: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FlowNodeKind {
    Entry,
    Exit,
    Statement,
    Branch,
    Loop,
    Return,
    Break,
    Continue,
    Throw,
    Catch,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FlowEdgeKind {
    Sequence,
    True,
    False,
    LoopBody,
    LoopBack,
    LoopExit,
    Break,
    Continue,
    Return,
    Throw,
    Catch,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FlowNode {
    pub id: String,
    pub kind: FlowNodeKind,
    pub label: String,
    pub span: Option<SourceSpan>,
    pub block_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FlowEdge {
    pub from: String,
    pub to: String,
    pub kind: FlowEdgeKind,
    pub label: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ControlFlow {
    pub function_block: Option<String>,
    pub entry: Option<String>,
    pub exit: String,
    pub nodes: Vec<FlowNode>,
    pub edges: Vec<FlowEdge>,
    pub truncated: bool,
    pub limitation: String,
}

impl ControlFlow {
    pub fn empty(block_id: Option<&str>, span: Option<SourceSpan>) -> Self {
        let exit = stable_id(&["flow", block_id.unwrap_or("module"), "exit"]);
        Self {
            function_block: block_id.map(str::to_owned),
            entry: None,
            exit: exit.clone(),
            nodes: vec![FlowNode {
                id: exit,
                kind: FlowNodeKind::Exit,
                label: "exit".into(),
                span,
                block_id: block_id.map(str::to_owned),
            }],
            edges: Vec::new(),
            truncated: false,
            limitation: "No statement-level control-flow path could be derived.".into(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConfigField {
    pub block_id: String,
    pub span: SourceSpan,
    pub key: String,
    pub value_type: String,
    pub value_start: usize,
    pub array_len: Option<usize>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LearningFile {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub config_fields: Vec<ConfigField>,
    pub schema_version: u32,
    pub snapshot: SourceSnapshot,
    pub language: String,
    pub tokens: Vec<LearningToken>,
    pub statements: Vec<LearningStatement>,
    pub blocks: Vec<LearningBlock>,
    pub control_flow: Vec<ControlFlow>,
    /// Physical line to directly enclosing semantic statements.
    pub statements_by_line: std::collections::BTreeMap<usize, Vec<String>>,
    /// Physical line to every block containing the line, outermost first.
    pub blocks_by_line: std::collections::BTreeMap<usize, Vec<String>>,
    pub limitations: Vec<String>,
}

impl LearningFile {
    pub fn validate(&self) -> anyhow::Result<()> {
        if self.schema_version != LEARNING_SCHEMA_VERSION {
            anyhow::bail!("unsupported learning schema version");
        }
        self.snapshot.validate()?;
        for field in &self.config_fields {
            field.span.validate()?;
            if field.span.path != self.snapshot.path
                || field.span.end_byte > self.snapshot.byte_len
                || !(field.span.start_byte..field.span.end_byte).contains(&field.value_start)
            {
                anyhow::bail!("configuration entry is outside the current source snapshot");
            }
        }
        for token in &self.tokens {
            token.span.validate()?;
            if token.span.path != self.snapshot.path {
                anyhow::bail!("token path does not match snapshot");
            }
            if token.span.end_byte > self.snapshot.byte_len {
                anyhow::bail!("token range exceeds snapshot");
            }
        }
        for statement in &self.statements {
            statement.span.validate()?;
            if statement.span.path != self.snapshot.path {
                anyhow::bail!("statement path does not match snapshot");
            }
        }
        for block in &self.blocks {
            block.span.validate()?;
            if block.span.path != self.snapshot.path {
                anyhow::bail!("block path does not match snapshot");
            }
        }
        for flow in &self.control_flow {
            for node in &flow.nodes {
                if let Some(span) = &node.span {
                    span.validate()?;
                }
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LearningAnchor {
    pub id: String,
    pub scale: Scale,
    pub status: AnchorStatus,
    pub snapshot: SnapshotId,
    pub primary: SourceSpan,
    pub spans: Vec<SourceSpan>,
    pub token_id: Option<String>,
    pub symbol: Option<SymbolRef>,
    pub statement_ids: Vec<String>,
    pub block_ids: Vec<String>,
    pub file_id: Option<String>,
    pub architecture_id: Option<String>,
    pub candidates: Vec<String>,
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RelatedRelation {
    Contains,
    ContainedBy,
    Next,
    Previous,
    Definition,
    Reference,
    CallTarget,
    Caller,
    Callee,
    ParentBlock,
    ChildBlock,
    SameLine,
    Concept,
    Snapshot,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RelatedObject {
    pub scale: Scale,
    pub id: String,
    pub label: String,
    pub span: Option<SourceSpan>,
    pub relation: RelatedRelation,
    pub evidence: EvidenceKind,
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LearningEvidence {
    pub kind: EvidenceKind,
    pub method: String,
    pub sources: Vec<SourceSpan>,
    pub note: String,
    pub limitations: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Capabilities {
    pub language: String,
    pub token: bool,
    pub line: bool,
    pub block: bool,
    pub symbols: bool,
    pub control_flow: bool,
    pub data_flow: bool,
    pub supported_syntax: Vec<String>,
    pub unsupported_syntax: Vec<String>,
    pub limitations: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleProjection {
    pub scale: Scale,
    pub anchors: Vec<LearningAnchor>,
    pub omitted: usize,
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExplanationSection {
    pub id: String,
    pub title: String,
    pub body: String,
    pub evidence: Vec<SourceSpan>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KnowledgeRef {
    pub id: String,
    pub label: String,
    pub description: String,
    pub prerequisites: Vec<String>,
    pub evidence: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SemanticKind {
    Read,
    Write,
    ReadWrite,
    Call,
    Operator,
    Input,
    Output,
    Step,
    Branch,
    Loop,
    Definition,
    Import,
    Export,
    Table,
    Entry,
    Context,
}

/// A local, navigable piece of syntax. Text can be clipped for display.
/// The span always addresses the original bytes of the explanation's snapshot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SemanticPart {
    pub kind: SemanticKind,
    pub text: String,
    pub detail: String,
    pub span: SourceSpan,
}

/// Additive to the v1 learning protocol. The subject, heading, summary,
/// knowledge, navigation, evidence and technical sections stay on the envelope.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PresentationDocument {
    pub version: u32,
    pub role: Option<TokenRole>,
    pub kind: Option<BlockKind>,
    pub parts: Vec<SemanticPart>,
    /// A separately authored example, never part of source evidence.
    pub example: Option<String>,
    pub uncertainties: Vec<String>,
    pub truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LearningExplanation {
    pub scale: Scale,
    pub anchor: LearningAnchor,
    pub depth: u8,
    pub language: String,
    pub title: String,
    pub summary: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub presentation: Option<PresentationDocument>,
    pub sections: Vec<ExplanationSection>,
    pub knowledge: Vec<KnowledgeRef>,
    pub navigation: Vec<RelatedObject>,
    pub evidence: LearningEvidence,
    pub limitations: Vec<String>,
}

/// Converts a line/column position to a UTF-8 byte offset.
///
/// Lines are one-based. Columns are zero-based in the requested unit. A column
/// past the end of the line is clamped to the line terminator, which mirrors a
/// DOM selection ending at the visual end of a line. Returns `None` when the
/// line does not exist or the snapshot did not observe it.
pub fn position_to_byte(
    source: &str,
    line: usize,
    column: usize,
    unit: CoordinateUnit,
    snapshot: Option<&SourceSnapshot>,
) -> Option<usize> {
    if line == 0 {
        return None;
    }
    if snapshot.is_some_and(|s| !s.observed(line)) {
        return None;
    }
    let mut offset = 0usize;
    for (current, segment) in (1usize..).zip(source.split_inclusive('\n')) {
        if current == line {
            let text = segment.trim_end_matches(['\r', '\n']);
            let byte_column = match unit {
                CoordinateUnit::Utf8Byte => column.min(text.len()),
                CoordinateUnit::Utf16CodeUnit => {
                    let mut units = 0usize;
                    let mut bytes = 0usize;
                    for ch in text.chars() {
                        if units >= column {
                            break;
                        }
                        units += ch.len_utf16();
                        bytes += ch.len_utf8();
                    }
                    bytes
                }
                CoordinateUnit::Char => text
                    .char_indices()
                    .nth(column)
                    .map(|(index, _)| index)
                    .unwrap_or(text.len()),
            };
            let byte_column = floor_char_boundary(text, byte_column);
            return Some(offset + byte_column);
        }
        offset += segment.len();
    }
    None
}

fn floor_char_boundary(text: &str, mut index: usize) -> usize {
    index = index.min(text.len());
    while index > 0 && !text.is_char_boundary(index) {
        index -= 1;
    }
    index
}

/// Builds a span for one physical line, excluding the newline.
pub fn line_span(snapshot: &SourceSnapshot, source: &str, line: usize) -> Option<SourceSpan> {
    if line == 0 {
        return None;
    }
    let mut offset = 0usize;
    for (current, segment) in (1usize..).zip(source.split_inclusive('\n')) {
        if current == line {
            let text = segment.trim_end_matches(['\r', '\n']);
            return Some(SourceSpan {
                path: snapshot.path.clone(),
                start_line: line,
                start_column: 1,
                end_line: line,
                end_column: text.chars().count() + 1,
                start_byte: offset,
                end_byte: offset + text.len(),
            });
        }
        offset += segment.len();
    }
    None
}

pub fn anchor_id(scale: Scale, snapshot: &SnapshotId, key: &str) -> String {
    stable_id(&[
        "anchor",
        scale.label(),
        &snapshot.repository,
        &snapshot.revision,
        &snapshot.path,
        &snapshot.content_hash,
        key,
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf16_columns_map_to_bytes() {
        let source = "let s = \"a😀b\";\nnext\n";
        let snapshot = SourceSnapshot::new("r", "rev", "a.ts", source);
        let value = position_to_byte(source, 1, 0, CoordinateUnit::Utf16CodeUnit, None).unwrap();
        assert_eq!(value, 0);
        // "let s = \"a" is 10 UTF-16 units and 10 bytes.
        let after_emoji =
            position_to_byte(source, 1, 12, CoordinateUnit::Utf16CodeUnit, None).unwrap();
        assert_eq!(&source[..after_emoji], "let s = \"a😀");
        assert_eq!(
            position_to_byte(source, 3, 0, CoordinateUnit::Char, None),
            None
        );
        assert_eq!(
            position_to_byte(source, 2, 0, CoordinateUnit::Char, Some(&snapshot)),
            Some(18)
        );
    }

    #[test]
    fn snapshot_observation_is_bounded() {
        let mut snapshot = SourceSnapshot::new("r", "rev", "a.py", "a\nb\nc\n");
        snapshot.complete = false;
        snapshot.observed_ranges = vec![ObservedRange {
            start_line: 2,
            end_line: 3,
        }];
        assert!(!snapshot.observed(1));
        assert!(snapshot.observed(2));
        assert!(snapshot.observed(3));
        assert!(!snapshot.observed(4));
    }

    #[test]
    fn line_spans_exclude_newlines() {
        let source = "a\nb\r\nc";
        let snapshot = SourceSnapshot::new("r", "rev", "a.txt", source);
        let span = line_span(&snapshot, source, 2).unwrap();
        assert_eq!((span.start_byte, span.end_byte), (2, 3));
        assert_eq!((span.start_line, span.end_column), (2, 2));
    }
}
