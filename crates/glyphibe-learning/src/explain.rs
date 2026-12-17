// SPDX-License-Identifier: MPL-2.0
//! Meaning first. The wire envelope stays compatible with older consumers.
//! All displayed facts below are assembled from a validated local snapshot.
use anyhow::{Result, bail};
use glyphibe_core::{
    AnchorStatus, BlockKind, ExplanationSection, LearningAnchor, LearningBlock,
    LearningExplanation, LearningFile, LearningToken, PresentationDocument, Scale,
    SemanticKind as Part, SemanticPart, SourceSpan, TokenRole,
};
use glyphibe_parser::SyntaxNode;

use crate::{ExplainRequest, LearningEngine, block_code, knowledge_refs, role_code};

macro_rules! say {
    ($reader:expr, $en:literal, $zh:literal) => {
        if $reader.zh {
            format!($zh)
        } else {
            format!($en)
        }
    };
}

mod code;
mod config;
mod lexicon;

const PART_LIMIT: usize = 96;

struct Reader<'a> {
    file: &'a LearningFile,
    source: &'a str,
    anchor: &'a LearningAnchor,
    token: Option<&'a LearningToken>,
    block: Option<&'a LearningBlock>,
    depth: u8,
    zh: bool,
    doc: PresentationDocument,
    concepts: Vec<&'static str>,
}

impl Reader<'_> {
    fn t(&self, en: &'static str, zh: &'static str) -> &'static str {
        if self.zh { zh } else { en }
    }

    fn warn(&mut self, en: &'static str, zh: &'static str) {
        let text = self.t(en, zh);
        if !self.doc.uncertainties.iter().any(|s| s == text) {
            self.doc.uncertainties.push(text.into());
        }
    }

    fn add(&mut self, kind: Part, text: String, detail: impl Into<String>, span: SourceSpan) {
        if self.doc.parts.len() >= PART_LIMIT {
            self.doc.truncated = true;
            return;
        }
        self.doc.parts.push(SemanticPart {
            kind,
            text,
            detail: detail.into(),
            span,
        });
    }

    fn read(&mut self, root: Option<SyntaxNode<'_>>) -> (String, String) {
        let a = self.anchor;
        let start = a.primary.start_line;
        let end = a.primary.end_line;
        let path = &self.file.snapshot.path;
        let title = match a.scale {
            Scale::Token if self.token.is_some() => self.token.unwrap().text.clone(),
            Scale::Block if self.block.is_some() => {
                let b = self.block.unwrap();
                let label = self.block_label(b.kind);
                let name = clip(&b.name, 120);
                format!("{label} {name}").trim().into()
            }
            Scale::File | Scale::Architecture => path.clone(),
            _ if start == end => say!(self, "Line {start}", "第 {start} 行"),
            _ => say!(self, "Lines {start}–{end}", "第 {start}–{end} 行"),
        };
        let primary = if self.file.language == "toml" {
            self.configuration()
        } else if let Some(root) = root {
            if root.has_error() {
                self.warn("The parser found incomplete or invalid syntax. Boundaries and names may be uncertain.",
                          "源码存在残缺或语法错误，代码边界和名称可能无法确认。");
            }
            match a.scale {
                Scale::File | Scale::Architecture => self.outline(root),
                Scale::Token => self.word(root),
                Scale::Block | Scale::Line => self.passages(root),
            }
        } else {
            self.t(
                "No syntax is available for this selection.",
                "当前选区缺少可用的语法信息。",
            )
            .into()
        };
        if !self.file.snapshot.complete || a.status == AnchorStatus::Partial {
            self.warn(
                "This source is incomplete. Missing lines may change the interpretation.",
                "仅能看到部分源码，缺失的行可能改变这里的含义。",
            );
        }
        if a.status == AnchorStatus::Ambiguous {
            self.warn(
                "Several tokens overlap the selection. Showing the first one.",
                "选区覆盖多个词，当前解释第一个。",
            );
        }
        if a.status == AnchorStatus::Unknown {
            self.warn(
                "Could not identify this object. Check the selection or choose another scale.",
                "无法确定选中的对象，请检查选区或换一个阅读尺度。",
            );
        }
        if self.file.limitations.iter().any(|s| s.contains("budget"))
            || self.file.control_flow.iter().any(|flow| flow.truncated)
        {
            self.warn(
                "Analysis reached its limit. Some relationships may be missing.",
                "分析已达到预算上限，部分关系可能缺失。",
            );
        }
        if self.doc.truncated {
            self.warn(
                "Showing a limited set of details. Select fewer lines to inspect the rest.",
                "仅展示部分细节，可缩小范围继续查看。",
            );
        }
        (title, primary)
    }

    fn technical(&self, summary: &str) -> Vec<ExplanationSection> {
        let (id, title) = match self.depth {
            1 => ("intuition", self.t("Meaning", "看懂")),
            2 => ("syntax", self.t("Syntax", "语法")),
            3 => ("mechanism", self.t("Mechanism", "机制")),
            _ => ("design", self.t("Design", "设计")),
        };
        let mut body = summary.to_owned();
        if let Some(tok) = self.token {
            if self.depth >= 2 {
                body.push_str(&format!("\n{} · {}", tok.syntax_kind, tok.parent_kind));
            }
        } else if self.anchor.scale == Scale::Block && self.depth >= 3 {
            for flow in self.file.control_flow.iter().take(1) {
                let nodes = flow.nodes.len();
                let edges = flow.edges.len();
                body.push_str(&say!(
                    self,
                    "\nStatic control flow · {nodes} nodes, {edges} edges",
                    "\n静态控制流 · {nodes} 个节点，{edges} 条边"
                ));
            }
        }
        let primary = &self.anchor.primary;
        let mut evidence = vec![primary.clone()];
        evidence.extend(self.doc.parts.iter().map(|p| p.span.clone()));
        evidence.dedup();
        let mut limits = self.file.limitations.clone();
        limits.extend(self.anchor.notes.iter().filter(|s| !s.is_empty()).cloned());
        limits.extend(self.doc.uncertainties.iter().cloned());
        limits.sort();
        limits.dedup();
        vec![
            ExplanationSection {
                id: id.into(),
                title: title.into(),
                body,
                evidence,
            },
            ExplanationSection {
                id: "evidence".into(),
                title: self.t("Evidence", "证据").into(),
                body: format!(
                    "{}:{}–{} · {}",
                    primary.path,
                    primary.start_line,
                    primary.end_line,
                    self.anchor.snapshot.content_hash
                ),
                evidence: vec![primary.clone()],
            },
            ExplanationSection {
                id: "limits".into(),
                title: self.t("Limits", "限制").into(),
                body: limits.join("\n"),
                evidence: vec![],
            },
        ]
    }
}

impl LearningEngine {
    pub fn explain(&mut self, request: ExplainRequest) -> Result<LearningExplanation> {
        if !(1..=4).contains(&request.depth) {
            bail!(
                "explanation depth must be 1 (intuition), 2 (syntax), 3 (mechanism) or 4 (design)"
            );
        }
        let language = request.language.unwrap_or_else(|| "en".into());
        let anchor = request.anchor;
        let path = &anchor.snapshot.path;
        self.ensure_anchor_view(&anchor, request.depth >= 3)?;
        let file = self.file(path)?;
        let token = anchor
            .token_id
            .as_ref()
            .and_then(|id| file.tokens.iter().find(|t| &t.id == id));
        let block = anchor
            .block_ids
            .first()
            .and_then(|id| file.blocks.iter().find(|b| &b.id == id));
        let mut reader = Reader {
            file,
            source: self.source_of(path)?,
            anchor: &anchor,
            token,
            block,
            depth: request.depth,
            zh: language.starts_with("zh"),
            doc: PresentationDocument {
                version: 1,
                role: token.map(|t| t.role),
                kind: block
                    .filter(|b| anchor.scale == Scale::Block || b.kind == BlockKind::Table)
                    .map(|b| b.kind),
                parts: vec![],
                example: None,
                uncertainties: vec![],
                truncated: false,
            },
            concepts: vec![],
        };
        let (title, mut summary) = reader.read(self.syntax.get(path).map(|s| s.root()));
        let mut sections = reader.technical(&summary);
        // An indexed CLI/MCP session may already have independent graph
        // evidence. Keep it available without starting a graph for source-only readers.
        if anchor.scale == Scale::Architecture
            && let Some(id) = self.graph.file_nodes.get(path)
        {
            let mut links = Vec::new();
            let mut sites = Vec::new();
            let mut incoming = None;
            let mut outgoing = None;
            for edge in self
                .graph
                .dependencies
                .iter()
                .filter(|e| &e.from == id || &e.to == id)
                .take(32)
            {
                let Some(from) = self.graph.labels.get(&edge.from) else {
                    continue;
                };
                let Some(to) = self.graph.labels.get(&edge.to) else {
                    continue;
                };
                links.push(format!("{from} → {to}"));
                if let Some(site) = &edge.site {
                    sites.push(site.clone());
                    if &edge.from == id {
                        outgoing.get_or_insert((to, site.start_line));
                    } else {
                        incoming.get_or_insert((from, site.start_line));
                    }
                }
            }
            if reader.depth == 1 {
                let mut directions = Vec::new();
                if let Some((name, line)) = incoming {
                    directions.push(say!(reader,"{name} references this file at line {line}. Check that use before changing its interface.","{name} 第 {line} 行引用了当前文件。改动接口前，请先检查这处使用。"));
                }
                if let Some((name, line)) = outgoing {
                    directions.push(say!(reader,"Line {line} references {name}. Follow that link to inspect what this file relies on.","第 {line} 行引用了 {name}。沿这条引用可查看当前文件依赖的代码。"));
                }
                if !directions.is_empty() {
                    summary = directions.join(" ");
                    sections[0].body.clone_from(&summary);
                    sections[0].evidence.extend(sites.iter().cloned());
                }
            }
            if !links.is_empty() {
                sections.push(ExplanationSection {
                    id: "dependencies".into(),
                    title: reader.t("Indexed dependencies", "已索引的依赖").into(),
                    body: links.join("\n"),
                    evidence: if sites.is_empty() {
                        vec![anchor.primary.clone()]
                    } else {
                        sites
                    },
                });
            }
        }
        let registry = glyphibe_knowledge::bundled();
        let mut ids: Vec<String> = reader.concepts.iter().map(|s| (*s).into()).collect();
        if let Some(token) = token {
            let key = if token.role == TokenRole::Keyword {
                token.text.clone()
            } else {
                format!("role:{}", role_code(token.role))
            };
            ids.extend(registry.concepts_for_syntax(&key));
            if token.is_reference && token.symbol.as_ref().is_some_and(|s| s.resolved) {
                ids.push("reference".into());
            }
        } else if anchor.scale == Scale::Block
            && let Some(block) = block
        {
            ids.extend(registry.concepts_for_syntax(&format!("block:{}", block_code(block.kind))));
        }
        let knowledge = knowledge_refs(&ids, &language);
        let presentation = Some(reader.doc);
        let evidence = self.evidence(&anchor)?;
        let limitations = evidence
            .limitations
            .iter()
            .filter(|s| !s.is_empty())
            .cloned()
            .collect();
        let navigation = self.related(&anchor)?;
        Ok(LearningExplanation {
            scale: anchor.scale,
            anchor,
            depth: request.depth,
            language,
            title,
            summary,
            presentation,
            sections,
            knowledge,
            navigation,
            evidence,
            limitations,
        })
    }
}

fn clip(value: &str, max: usize) -> String {
    let mut chars = value.chars();
    let mut text: String = chars.by_ref().take(max).collect();
    if chars.next().is_some() {
        text.push('…');
    }
    text
}
