// SPDX-License-Identifier: MPL-2.0
//! Explicit nearby-use query. This never changes the active semantic view.
use super::*;
use glyphibe_core::SemanticKind;

#[derive(Debug, Serialize)]
pub struct LocalReference {
    #[serde(flatten)]
    pub related: RelatedObject,
    pub access: SemanticKind,
}

impl LearningEngine {
    /// A separate request is required because the normal token view intentionally
    /// indexes only the selected bytes and their ancestors.
    pub fn local_references(&mut self, anchor: &LearningAnchor) -> Result<Vec<LocalReference>> {
        self.ensure_anchor_view(anchor, false)?;
        let path = &anchor.snapshot.path;
        let file = self.file(path)?;
        if anchor.scale != Scale::Token || !file.snapshot.complete || file.language == "toml" {
            return Ok(Vec::new());
        }
        // Ignore caller-supplied symbol evidence. Resolve again from the same
        // snapshot-bound token and require the exact declaration location.
        let Some(id) = &anchor.token_id else {
            return Ok(Vec::new());
        };
        let selected = file
            .tokens
            .iter()
            .find(|t| &t.id == id && t.span == anchor.primary)
            .context("token does not match the current source")?;
        let Some(target) = selected
            .symbol
            .as_ref()
            .filter(|s| s.resolved)
            .and_then(|s| s.span.as_ref())
            .filter(|s| &s.path == path)
        else {
            return Ok(Vec::new());
        };
        let loaded = &self.sources[path];
        let center = selected.span.start_line;
        let mut first = center;
        let mut last = center;
        let mut size = loaded.line(center).context("selection is absent")?.0.len();
        const BYTES: usize = 64 * 1024;
        if size > BYTES {
            bail!("reference search exceeds the byte budget");
        }
        for _ in 0..128 {
            if first > 1
                && let Some((s, _)) = loaded.line(first - 1)
                && size + s.len() <= BYTES
            {
                size += s.len();
                first -= 1;
            }
            if last < file.snapshot.line_count
                && let Some((s, _)) = loaded.line(last + 1)
                && size + s.len() <= BYTES
            {
                size += s.len();
                last += 1;
            }
        }
        let syntax = self
            .syntax
            .get(path)
            .context("syntax tree is unavailable")?;
        let nearby = syntax.extract(
            &self.resolver,
            RangeOptions {
                first_line: first,
                last_line: last,
                bytes: None,
                enclosing_block: false,
                include_imports: false,
                include_control_flow: false,
            },
        )?;
        Ok(nearby.tokens.iter().filter(|t| {
            t.is_reference && t.span.start_line >= first && t.span.end_line <= last &&
            t.symbol.as_ref().is_some_and(|s| s.resolved && s.span.as_ref()==Some(target))
        }).take(32).map(|t| {
            let mut access = SemanticKind::Read;
            if matches!(t.role,TokenRole::FunctionName|TokenRole::MethodName) {
                access = SemanticKind::Call;
            } else if let Some(node) = syntax.root().descendant_for_byte_range(t.span.start_byte, t.span.end_byte)
                && let Some(parent) = node.parent() {
                if parent.kind() == "update_expression" {
                    access = SemanticKind::ReadWrite;
                } else if parent.child_by_field_name("left") == Some(node) {
                    access = match parent.kind() {
                        "assignment_expression" | "assignment" => SemanticKind::Write,
                        "augmented_assignment_expression" | "augmented_assignment" | "compound_assignment_expr" => SemanticKind::ReadWrite,
                        _ => SemanticKind::Read,
                    };
                }
            }
            LocalReference {
                access,
                related: RelatedObject {
                    scale: Scale::Token,
                    id: t.id.clone(),
                    label: t.text.clone(),
                    span: Some(t.span.clone()),
                    relation: RelatedRelation::Reference,
                    evidence: EvidenceKind::Inferred,
                    note: "Nearby uniquely resolved uses only. Aliasing and runtime dispatch remain unknown.".into(),
                },
            }
        }).collect())
    }
}
