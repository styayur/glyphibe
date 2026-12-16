// SPDX-License-Identifier: MPL-2.0
// Wire types mirroring glyphibe-core learning serde output. These are views of
// the shared Rust kernel; the panel never derives token, line, block or symbol
// semantics on its own.

import type { EvidenceKind, SourceSpan } from "./graph";

export type Scale = "token" | "line" | "block" | "file" | "architecture";
export type AnchorStatus = "complete" | "partial" | "ambiguous" | "unknown" | "stale";
export type CoordinateUnit = "utf8_byte" | "utf16_code_unit" | "char";
export type TokenRole =
  | "keyword"
  | "identifier"
  | "type_identifier"
  | "function_name"
  | "method_name"
  | "parameter"
  | "local_variable"
  | "member"
  | "import_name"
  | "operator"
  | "number_literal"
  | "string_literal"
  | "boolean_literal"
  | "null_literal"
  | "comment"
  | "punctuation"
  | "config_key"
  | "config_value"
  | "unknown";

export type SymbolKind =
  | "function"
  | "method"
  | "class"
  | "variable"
  | "constant"
  | "parameter"
  | "type"
  | "import"
  | "unknown";

export type StatementKind =
  | "declaration"
  | "assignment"
  | "expression"
  | "call"
  | "return"
  | "throw"
  | "break"
  | "continue"
  | "conditional"
  | "loop"
  | "try"
  | "import"
  | "export"
  | "comment"
  | "empty"
  | "config_entry"
  | "unknown";

export type BlockKind =
  | "module"
  | "function"
  | "method"
  | "class"
  | "lambda"
  | "closure"
  | "conditional"
  | "loop"
  | "exception_handler"
  | "scope"
  | "table"
  | "unknown";

export interface LearningToken {
  id: string;
  text: string;
  role: TokenRole;
  span: SourceSpan;
  syntax_kind: string;
  parent_kind: string;
  is_declaration: boolean;
  is_reference: boolean;
  symbol: SymbolRef | null;
  block_id: string | null;
  statement_ids: string[];
  note: string;
}

export interface LearningStatement {
  id: string;
  kind: StatementKind;
  span: SourceSpan;
  lines: number[];
  block_id: string | null;
  text: string;
  condition: string | null;
  limitation: string;
}

export interface LearningBlock {
  id: string;
  kind: BlockKind;
  name: string;
  span: SourceSpan;
  parent: string | null;
  children: string[];
  statement_ids: string[];
  parameters: string[];
  locals: string[];
  limitation: string;
}

export type AnalysisScopeKind =
  | "selection"
  | "line_range"
  | "enclosing_block"
  | "file"
  | "repository";
export type DocumentKind = "source_code" | "config_document";
export type AnalysisProfile = "focused" | "full_file" | "repository_projection";
export type ExpansionReason =
  | "enclosing_block"
  | "declaration_context"
  | "import_context"
  | "referenced_symbol"
  | "control_flow_context"
  | "configuration_table"
  | "other_explicit_reason";

export interface AnalysisScopeRequest {
  path: string;
  scope: AnalysisScopeKind;
  start_line?: number;
  start_column?: number;
  end_line?: number;
  end_column?: number;
  unit?: CoordinateUnit;
}

export interface RequestedRange {
  start_line: number;
  start_column: number;
  end_line: number;
  end_column: number;
  unit: CoordinateUnit;
}

export interface EffectiveRange {
  start_line: number;
  start_column: number;
  end_line: number;
  end_column: number;
  start_byte: number;
  end_byte: number;
  reasons: ExpansionReason[];
  note: string;
}

export interface AnalysisCoverage {
  requested_lines: number;
  effective_lines: number;
  parsed_lines: number;
  analyzed_tokens: number;
  analyzed_statements: number;
  analyzed_blocks: number;
  complete: boolean;
  notes: string[];
}

export interface RangeAnalysis {
  schema_version: number;
  snapshot: SnapshotId;
  document_kind: DocumentKind;
  language: string;
  scope: AnalysisScopeKind;
  profile: AnalysisProfile;
  cache_hit?: boolean;
  requested: RequestedRange;
  effective: EffectiveRange[];
  coverage: AnalysisCoverage;
  anchors: LearningAnchor[];
  tokens: LearningToken[];
  statements: LearningStatement[];
  blocks: LearningBlock[];
  limitations: string[];
}

// Private worker projection. Keep range navigation, coverage and diagnostics.
// The complete RangeAnalysis remains available over the WASM API.
export type PanelRange = Omit<RangeAnalysis, "statements" | "blocks" | "tokens" | "anchors"> & {
  tokens: Pick<LearningToken, "id" | "span" | "syntax_kind" | "parent_kind">[];
  anchors: Pick<LearningAnchor, "scale">[];
};

export function panelRange(value: RangeAnalysis): PanelRange {
  const { schema_version, snapshot, document_kind, language, scope, profile,
    cache_hit, requested, effective, coverage, limitations } = value;
  return { schema_version, snapshot, document_kind, language, scope, profile,
    cache_hit, requested, effective, coverage, limitations,
    tokens: value.tokens.map(({ id, span, syntax_kind, parent_kind }) => ({ id, span, syntax_kind, parent_kind })),
    anchors: value.anchors.some(a => a.scale === "token") ? [{ scale: "token" }] : [],
  };
}

export type RelatedRelation =
  | "contains"
  | "contained_by"
  | "next"
  | "previous"
  | "definition"
  | "reference"
  | "call_target"
  | "caller"
  | "callee"
  | "parent_block"
  | "child_block"
  | "file"
  | "architecture";

export interface SnapshotId {
  repository: string;
  revision: string;
  path: string;
  content_hash: string;
}

export interface SymbolRef {
  id: string;
  key: string | null;
  name: string;
  kind: SymbolKind;
  path: string;
  scope: string;
  span: SourceSpan | null;
  resolved: boolean;
  note: string;
}

export interface LearningAnchor {
  id: string;
  scale: Scale;
  status: AnchorStatus;
  snapshot: SnapshotId;
  primary: SourceSpan;
  spans: SourceSpan[];
  token_id: string | null;
  symbol: SymbolRef | null;
  statement_ids: string[];
  block_ids: string[];
  file_id: string | null;
  architecture_id: string | null;
  candidates: string[];
  notes: string[];
}

export interface RelatedObject {
  access?: "read" | "write" | "read_write" | "call";
  scale: Scale;
  id: string;
  label: string;
  span: SourceSpan | null;
  relation: RelatedRelation;
  evidence: EvidenceKind;
  note: string;
}

export interface LearningEvidence {
  kind: EvidenceKind;
  method: string;
  sources: SourceSpan[];
  note: string;
  limitations: string[];
}

export interface Capabilities {
  language: string;
  token: boolean;
  line: boolean;
  block: boolean;
  symbols: boolean;
  control_flow: boolean;
  data_flow: boolean;
  supported_syntax: string[];
  unsupported_syntax: string[];
  limitations: string[];
}

export interface ExplanationSection {
  id: string;
  title: string;
  body: string;
  evidence: SourceSpan[];
}

export interface KnowledgeRef {
  id: string;
  label: string;
  description: string;
  prerequisites: string[];
  evidence: string;
}

export type PartKind =
  | "read" | "write" | "read_write" | "call" | "operator"
  | "input" | "output" | "step" | "branch" | "loop"
  | "definition" | "import" | "export" | "table" | "entry" | "context";

export interface SemanticPart {
  kind: PartKind;
  text: string;
  detail: string;
  span: SourceSpan;
}

export interface PresentationDocument {
  version: 1;
  role: TokenRole | null;
  kind: BlockKind | null;
  parts: SemanticPart[];
  example: string | null;
  uncertainties: string[];
  truncated: boolean;
}

export interface LearningExplanation {
  presentation?: PresentationDocument;
  scale: Scale;
  anchor: LearningAnchor;
  depth: number;
  language: string;
  title: string;
  summary: string;
  sections: ExplanationSection[];
  knowledge: KnowledgeRef[];
  navigation: RelatedObject[];
  evidence: LearningEvidence;
  limitations: string[];
}

export interface ScaleProjection {
  scale: Scale;
  anchors: LearningAnchor[];
  omitted: number;
  note: string;
}

export interface LearningTarget {
  path: string;
  scale?: Scale;
  line?: number;
  column?: number;
  end_line?: number;
  end_column?: number;
  unit?: CoordinateUnit;
  token_id?: string;
  block_id?: string;
}

export const SCALE_ORDER: Scale[] = ["token", "line", "block", "file", "architecture"];
