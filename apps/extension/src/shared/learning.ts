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
  | "unknown";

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

export interface LearningExplanation {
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
