// SPDX-License-Identifier: MPL-2.0
//! Two complete source snapshots. No repository index is consulted.
use super::*;
use glyphibe_core::fingerprint;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SemanticDocument {
    pub snapshot: SourceSnapshot,
    pub source: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DiffRequest {
    pub before: SemanticDocument,
    pub after: SemanticDocument,
}

#[derive(Debug, Serialize)]
pub struct SemanticDiff {
    pub schema_version: u32,
    pub before: SourceSnapshot,
    pub after: SourceSnapshot,
    pub changes: Vec<DefinitionChange>,
    pub limitations: &'static str,
    pub verification: &'static str,
}

#[derive(Debug, Serialize)]
pub struct DefinitionChange {
    pub before: Option<Definition>,
    pub after: Option<Definition>,
    pub relation: &'static str,
    pub changed: Vec<&'static str>,
}

#[derive(Debug, Serialize, Clone)]
pub struct Definition {
    pub name: String,
    pub span: SourceSpan,
    pub kind: String,
    #[serde(skip)]
    signature: String,
    #[serde(skip)]
    body: String,
    #[serde(skip)]
    features: [Vec<String>; 4],
}

fn inventory(doc: &SemanticDocument) -> Result<Vec<Definition>> {
    let file = &doc.snapshot;
    if !file.complete
        || doc.source.len() > 128 * 1024
        || file.content_hash != fingerprint(&doc.source)
    {
        bail!("diff requires complete matching sources up to 128 KiB each");
    }
    let syntax = LearningSyntax::parse(Arc::from(doc.source.as_str()), file.clone())?;
    let root = syntax.root();
    if root.has_error() {
        bail!("cannot compare incomplete syntax");
    }
    let mut stack = vec![(root, None::<usize>)];
    let mut items = Vec::<Definition>::new();
    let mut remaining = 50000usize;
    let mut bytes = 4 * 1024 * 1024usize;
    while let Some((node, mut parent)) = stack.pop() {
        remaining = remaining
            .checked_sub(1)
            .context("diff node budget exceeded")?;
        bytes = bytes
            .checked_sub(node.byte_range().len())
            .context("diff traversal byte budget exceeded")?;
        if matches!(
            node.kind(),
            "function_definition"
                | "function_declaration"
                | "function_item"
                | "method_definition"
                | "generator_function_declaration"
        ) && let (Some(name), Some(body)) = (
            node.child_by_field_name("name"),
            node.child_by_field_name("body"),
        ) {
            if items.len() >= 128 {
                bail!("diff definition budget exceeded");
            }
            let name = &doc.source[name.byte_range()];
            if name.len() > 256
                || !name
                    .chars()
                    .all(|c| c.is_alphanumeric() || matches!(c, '_' | '$'))
            {
                bail!("unsupported computed or oversized definition name");
            }
            parent = Some(items.len());
            items.push(Definition {
                name: name.to_owned(),
                kind: node.kind().to_owned(),
                span: SourceSpan {
                    path: file.path.clone(),
                    start_byte: node.start_byte(),
                    end_byte: node.end_byte(),
                    start_line: node.start_position().row + 1,
                    end_line: node.end_position().row + 1,
                    start_column: node.start_position().column + 1,
                    end_column: node.end_position().column + 1,
                },
                signature: fingerprint(&doc.source[node.start_byte()..body.start_byte()]),
                body: fingerprint(&doc.source[body.byte_range()]),
                features: Default::default(),
            });
        } else if let Some(index) = parent {
            let feature = match node.kind() {
                "call" | "call_expression" => Some(0),
                "return_statement" | "return_expression" => Some(1),
                "variable_declarator"
                | "let_declaration"
                | "assignment"
                | "augmented_assignment"
                | "assignment_expression"
                | "compound_assignment_expr"
                | "augmented_assignment_expression"
                | "update_expression" => Some(2),
                "if_statement" | "if_expression" | "while_statement" | "for_statement"
                | "for_expression" | "match_expression" | "try_statement" => Some(3),
                _ => None,
            };
            if let Some(slot) = feature {
                let observed = if slot == 3 {
                    node.child_by_field_name("condition")
                        .or_else(|| node.child_by_field_name("right"))
                        .map(|n| &doc.source[n.byte_range()])
                        .unwrap_or(node.kind())
                } else {
                    &doc.source[node.byte_range()]
                };
                items[index].features[slot]
                    .push(glyphibe_core::stable_id(&[node.kind(), observed]));
            }
        }
        for i in (0..node.named_child_count()).rev() {
            if let Some(child) = node.named_child(i as u32) {
                stack.push((child, parent));
            }
        }
    }
    Ok(items)
}
/// Compare uniquely named definitions. Body similarity is only a rename hint.
/// Ambiguous overloads remain unpaired, even when their names match.
pub fn semantic_diff(request: DiffRequest) -> Result<SemanticDiff> {
    let DiffRequest { before, after } = request;
    if before.snapshot.repository != after.snapshot.repository
        || before.snapshot.repository.is_empty()
        || before.snapshot.revision.is_empty()
        || after.snapshot.revision.is_empty()
    {
        bail!("diff requires one repository and two identified revisions");
    }
    let left = inventory(&before)?;
    let right = inventory(&after)?;
    let mut changes = Vec::new();
    let mut used = BTreeSet::new();
    let unique = |items: &[Definition], key: &Definition, by_body: bool| {
        let mut found = items.iter().enumerate().filter(|(_, x)| {
            x.kind == key.kind
                && if by_body {
                    x.body == key.body
                } else {
                    x.name == key.name
                }
        });
        let first = found.next().map(|(i, _)| i);
        first.filter(|_| found.next().is_none())
    };
    for old in &left {
        let named = unique(&left, old, false).and_then(|_| unique(&right, old, false));
        let matched = named.or_else(|| {
            if right.iter().any(|x| x.name == old.name) {
                return None;
            }
            let candidate = unique(&right, old, true)?;
            (unique(&left, old, true).is_some()
                && !left.iter().any(|x| x.name == right[candidate].name))
            .then_some(candidate)
        });
        let Some(i) = matched.filter(|i| used.insert(*i)) else {
            changes.push(DefinitionChange {
                before: Some(old.clone()),
                after: None,
                relation: "removed_or_unmatched",
                changed: vec![],
            });
            continue;
        };
        let new = &right[i];
        let mut changed = Vec::new();
        if old.name != new.name {
            changed.push("name");
        }
        if old.signature != new.signature {
            changed.push("header");
        }
        if old.body != new.body {
            changed.push("body");
        }
        if old.span.path != new.span.path || old.span.start_line != new.span.start_line {
            changed.push("location");
        }
        for (index, label) in ["calls", "returns", "assignments", "conditions"]
            .iter()
            .enumerate()
        {
            if old.features[index] != new.features[index] {
                changed.push(*label);
            }
        }
        if !changed.is_empty() {
            changes.push(DefinitionChange {
                before: Some(old.clone()),
                after: Some(new.clone()),
                relation: if named.is_some() {
                    "unique_kind_and_name"
                } else {
                    "possible_rename_same_body"
                },
                changed,
            });
        }
    }
    for (i, new) in right.into_iter().enumerate() {
        if !used.contains(&i) {
            changes.push(DefinitionChange {
                before: None,
                after: Some(new),
                relation: "added_or_unmatched",
                changed: vec![],
            });
        }
    }
    Ok(SemanticDiff {
        schema_version: 1,
        before: before.snapshot,
        after: after.snapshot,
        changes,
        limitations: "Named functions with bodies only. Textual syntax differences include formatting. A matching name or body cannot prove identity, runtime effects or complete coverage. Containing scopes, anonymous functions and implicit returns may be missing.",
        verification: "Review both spans, verify bindings at each revision and inspect callers and tests in a graph pinned to the new source.",
    })
}
