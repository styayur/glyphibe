// SPDX-License-Identifier: MPL-2.0
//! Range-first analysis coordinates.
//!
//! A requested range is what a person pointed at. The effective ranges are the
//! evidence the engine actually returns: the request plus explicit, named
//! context. Partial coverage is never presented as complete analysis.
use serde::{Deserialize, Serialize};

use crate::{
    CoordinateUnit, LearningAnchor, LearningBlock, LearningStatement, LearningToken, SnapshotId,
    SourceSpan,
};

pub const SCOPE_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AnalysisScopeKind {
    Selection,
    LineRange,
    EnclosingBlock,
    File,
    Repository,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DocumentKind {
    SourceCode,
    ConfigDocument,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AnalysisProfile {
    Focused,
    FullFile,
    RepositoryProjection,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExpansionReason {
    EnclosingBlock,
    DeclarationContext,
    ImportContext,
    ReferencedSymbol,
    ControlFlowContext,
    ConfigurationTable,
    OtherExplicitReason,
}

impl ExpansionReason {
    pub fn label(self) -> &'static str {
        match self {
            Self::EnclosingBlock => "enclosing_block",
            Self::DeclarationContext => "declaration_context",
            Self::ImportContext => "import_context",
            Self::ReferencedSymbol => "referenced_symbol",
            Self::ControlFlowContext => "control_flow_context",
            Self::ConfigurationTable => "configuration_table",
            Self::OtherExplicitReason => "other_explicit_reason",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AnalysisScopeRequest {
    pub path: String,
    pub scope: AnalysisScopeKind,
    pub start_line: Option<usize>,
    /// Zero-based column in `unit`; defaults to UTF-16 code units for browser selections.
    pub start_column: Option<usize>,
    pub end_line: Option<usize>,
    pub end_column: Option<usize>,
    pub unit: Option<CoordinateUnit>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RequestedRange {
    pub start_line: usize,
    pub start_column: usize,
    pub end_line: usize,
    pub end_column: usize,
    pub unit: CoordinateUnit,
}

impl RequestedRange {
    pub fn line_count(&self) -> usize {
        self.end_line.saturating_sub(self.start_line) + 1
    }

    pub fn contains_line(&self, line: usize) -> bool {
        line >= self.start_line && line <= self.end_line
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EffectiveRange {
    pub start_line: usize,
    pub start_column: usize,
    pub end_line: usize,
    pub end_column: usize,
    pub start_byte: usize,
    pub end_byte: usize,
    pub reasons: Vec<ExpansionReason>,
    pub note: String,
}

impl EffectiveRange {
    pub fn line_count(&self) -> usize {
        self.end_line.saturating_sub(self.start_line) + 1
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AnalysisCoverage {
    pub requested_lines: usize,
    pub effective_lines: usize,
    pub parsed_lines: usize,
    pub analyzed_tokens: usize,
    pub analyzed_statements: usize,
    pub analyzed_blocks: usize,
    /// True only when the snapshot is complete and the request is fully covered.
    pub complete: bool,
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RangeAnalysis {
    pub schema_version: u32,
    pub snapshot: SnapshotId,
    pub document_kind: DocumentKind,
    pub language: String,
    pub scope: AnalysisScopeKind,
    pub profile: AnalysisProfile,
    pub requested: RequestedRange,
    pub effective: Vec<EffectiveRange>,
    pub coverage: AnalysisCoverage,
    pub anchors: Vec<LearningAnchor>,
    pub tokens: Vec<LearningToken>,
    pub statements: Vec<LearningStatement>,
    pub blocks: Vec<LearningBlock>,
    pub limitations: Vec<String>,
}

/// True when a span's bytes overlap a half-open effective interval.
pub fn overlaps(span: &SourceSpan, start: usize, end: usize) -> bool {
    span.start_byte < end && span.end_byte > start
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requested_ranges_count_lines_inclusively() {
        let range = RequestedRange {
            start_line: 3,
            start_column: 0,
            end_line: 5,
            end_column: 4,
            unit: CoordinateUnit::Utf16CodeUnit,
        };
        assert_eq!(range.line_count(), 3);
        assert!(range.contains_line(4));
        assert!(!range.contains_line(6));
    }

    #[test]
    fn expansion_reasons_have_stable_wire_labels() {
        assert_eq!(ExpansionReason::EnclosingBlock.label(), "enclosing_block");
        assert_eq!(
            ExpansionReason::ConfigurationTable.label(),
            "configuration_table"
        );
        let encoded = serde_json::to_string(&ExpansionReason::ImportContext).unwrap();
        assert_eq!(encoded, "\"import_context\"");
    }
}
