// SPDX-License-Identifier: MPL-2.0
//! A line-focused slice of the structured control-flow model. No execution or value prediction.
use super::*;
use glyphibe_core::{FlowEdgeKind, FlowNodeKind, SymbolRef};

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SemanticRequest {
    pub path: String,
    pub line: usize,
    pub expected_hash: Option<String>,
    pub budget: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SemanticSlice {
    pub schema_version: u32,
    pub snapshot: SourceSnapshot,
    pub line: usize,
    pub language: String,
    pub operations: Vec<Operation>,
    pub data_flow: Vec<PossibleUse>,
    pub control_flow: Vec<Transfer>,
    pub truncated: bool,
    pub limitations: Vec<String>,
    pub verification: &'static str,
}

#[derive(Debug, Clone, Serialize)]
pub struct Operation {
    pub kind: StatementKind,
    pub span: SourceSpan,
    pub accesses: Vec<Access>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Access {
    pub kind: &'static str,
    pub span: SourceSpan,
    pub symbol: Option<SymbolRef>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub annotation: Option<TypeAnnotation>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub call_result: Option<&'static str>,
}

#[derive(Debug, Clone, Serialize)]
pub struct TypeAnnotation {
    pub span: SourceSpan,
    pub spelling: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct PossibleUse {
    pub symbol_id: String,
    pub origin: SourceSpan,
    pub read: SourceSpan,
    pub confidence: &'static str,
}

#[derive(Debug, Clone, Serialize)]
pub struct Transfer {
    pub kind: FlowEdgeKind,
    pub from: SourceSpan,
    pub to: Option<SourceSpan>,
    pub exits_scope: bool,
}

impl LearningEngine {
    pub fn last_semantic_cache_hit(&self) -> bool {
        self.last_semantic_cache_hit
    }

    pub fn semantics(&mut self, request: SemanticRequest) -> Result<SemanticSlice> {
        self.last_semantic_cache_hit = false;
        let SemanticRequest {
            path,
            line,
            expected_hash,
            budget,
        } = request;
        let budget = budget.unwrap_or(24);
        if !(1..=64).contains(&budget) {
            bail!("semantic budget must be 1..64");
        }
        let snapshot = self
            .snapshot(&path)
            .context("source is not available")?
            .clone();
        if !snapshot.complete
            || expected_hash
                .as_ref()
                .is_some_and(|hash| hash != &snapshot.content_hash)
        {
            bail!("semantic query requires a complete matching source snapshot");
        }
        if config_language(&path).is_some() {
            bail!("configuration has no executable flow");
        }
        if let Some((prior, cached)) = &self.semantic_cache
            && *prior == budget
            && cached.line == line
            && cached.snapshot == snapshot
        {
            self.last_semantic_cache_hit = true;
            return Ok(cached.clone());
        }
        self.ensure_syntax(&path)?;
        let file = self.syntax[&path].extract(
            &self.resolver,
            RangeOptions {
                first_line: self.syntax[&path].callable_start(line)?,
                last_line: line,
                bytes: None,
                enclosing_block: true,
                include_control_flow: true,
                include_imports: false,
            },
        )?;
        let mut result = slice(file, line, budget);
        let root = self.syntax[&path].root();
        for access in result.operations.iter_mut().flat_map(|op| &mut op.accesses) {
            if access.kind == "call" {
                access.call_result = call_result(root, &access.span);
            } else if let Some(symbol) = &access.symbol {
                access.annotation = annotation(root, &self.sources[&path].source, &path, symbol);
            }
        }
        // One recent small projection, scoped to the engine. Never persist this view.
        self.semantic_cache = (snapshot.byte_len <= 64 * 1024
            && budget <= 32
            && result
                .operations
                .iter()
                .map(|op| op.accesses.len())
                .sum::<usize>()
                <= 128)
            .then(|| (budget, result.clone()));
        Ok(result)
    }
}

// Only explicit annotations on the exact declaration. Do not assume a callee's return
// type or infer a runtime value from a type hint.
fn annotation(
    root: glyphibe_parser::SyntaxNode<'_>,
    source: &str,
    path: &str,
    symbol: &SymbolRef,
) -> Option<TypeAnnotation> {
    let declaration = symbol.span.as_ref().filter(|s| s.path == path)?;
    let ident = root.descendant_for_byte_range(declaration.start_byte, declaration.end_byte)?;
    if ident.byte_range() != (declaration.start_byte..declaration.end_byte) {
        return None;
    }
    let parent = ident.parent()?;
    if !matches!(
        parent.kind(),
        "typed_parameter"
            | "typed_default_parameter"
            | "parameter"
            | "required_parameter"
            | "optional_parameter"
            | "let_declaration"
            | "variable_declarator"
            | "assignment"
    ) {
        return None;
    }
    let node = parent.child_by_field_name("type")?;
    if node.has_error() || node.start_byte() < ident.end_byte() || node.byte_range().len() > 96 {
        return None;
    }
    let spelling = source
        .get(node.byte_range())?
        .trim_start_matches(':')
        .trim();
    if spelling.is_empty()
        || !spelling
            .chars()
            .all(|c| c.is_alphanumeric() || "_[]<>., :&|?".contains(c))
    {
        return None;
    }
    Some(TypeAnnotation {
        span: SourceSpan {
            path: path.into(),
            start_line: node.start_position().row + 1,
            start_column: node.start_position().column + 1,
            end_line: node.end_position().row + 1,
            end_column: node.end_position().column + 1,
            start_byte: node.start_byte(),
            end_byte: node.end_byte(),
        },
        spelling: spelling.to_owned(),
    })
}

fn call_result(root: glyphibe_parser::SyntaxNode<'_>, span: &SourceSpan) -> Option<&'static str> {
    let call = root.descendant_for_byte_range(span.start_byte, span.end_byte)?;
    if !matches!(call.kind(), "call" | "call_expression")
        || call.byte_range() != (span.start_byte..span.end_byte)
    {
        return None;
    }
    let parent = call.parent()?;
    match parent.kind() {
        "return_statement" | "return_expression" => Some("returned"),
        "arguments" | "argument_list" => Some("argument"),
        "assignment" | "assignment_expression" | "let_declaration" | "variable_declarator"
            if ["right", "value"]
                .iter()
                .any(|field| parent.child_by_field_name(field) == Some(call)) =>
        {
            Some("assigned")
        }
        _ => None,
    }
}

fn resolved(symbol: &Option<SymbolRef>) -> Option<&SymbolRef> {
    symbol.as_ref().filter(|s| s.resolved && s.span.is_some())
}

fn slice(file: LearningFile, line: usize, budget: usize) -> SemanticSlice {
    let mut limits = file.limitations;
    let mut statements: Vec<_> = file.statements.iter().collect();
    statements.sort_by_key(|s| {
        (
            line.clamp(s.span.start_line, s.span.end_line)
                .abs_diff(line),
            s.span.end_byte - s.span.start_byte,
            s.span.start_byte,
        )
    });
    let mut truncated = statements.len() > budget;
    statements.truncate(budget);
    let mut incomplete = BTreeSet::new();
    let operations: Vec<_> = statements
        .iter()
        .map(|s| {
            let declarations = file
                .tokens
                .iter()
                .filter(|token| {
                    token.is_declaration
                        && token.statement_ids.contains(&s.id)
                        && matches!(
                            s.kind,
                            StatementKind::Assignment | StatementKind::Declaration
                        )
                        && resolved(&token.symbol).is_some_and(|symbol| {
                            matches!(symbol.kind, SymbolKind::Variable | SymbolKind::Constant)
                        })
                })
                .map(|t| ("declare", &t.span, &t.symbol));
            let accesses = declarations
                .chain(s.reads.iter().map(|a| ("read", &a.span, &a.symbol)))
                .chain(s.writes.iter().map(|a| ("write", &a.span, &a.symbol)))
                .chain(s.calls.iter().map(|a| ("call", &a.span, &a.target)));
            if accesses.clone().nth(budget).is_some() {
                truncated = true;
                incomplete.insert((s.span.start_byte, s.span.end_byte));
            }
            Operation {
                kind: s.kind,
                span: s.span.clone(),
                accesses: accesses
                    .take(budget)
                    .map(|(kind, span, symbol)| Access {
                        kind,
                        span: span.clone(),
                        symbol: resolved(symbol).cloned(),
                        annotation: None,
                        call_result: None,
                    })
                    .collect(),
            }
        })
        .collect();
    let mut control_flow = Vec::new();
    let mut data_flow = Vec::new();
    if file.control_flow.is_empty() {
        limits.push("No structured flow was available for this selection.".into());
    }
    for graph in &file.control_flow {
        limits.push(graph.limitation.clone());
        truncated |= graph.truncated;
        let nodes: BTreeMap<_, _> = graph.nodes.iter().map(|n| (&n.id, n)).collect();
        let mut previous = BTreeMap::<_, Vec<_>>::new();
        for edge in &graph.edges {
            let (Some(from), Some(to)) = (nodes.get(&edge.from), nodes.get(&edge.to)) else {
                truncated = true;
                continue;
            };
            previous.entry(&to.id).or_default().push(&from.id);
            if let Some(span) = &from.span {
                control_flow.push(Transfer {
                    kind: edge.kind,
                    from: span.clone(),
                    to: to.span.clone().filter(|_| to.kind != FlowNodeKind::Exit),
                    exits_scope: to.kind == FlowNodeKind::Exit,
                });
            }
        }
        // Walk backwards from each modeled read, stopping at the first write on each path.
        // A loop can reach the same statement again. Keep the incoming and outgoing
        // effects distinct, and never link identifiers by spelling.
        let indexed: BTreeMap<_, _> = graph
            .nodes
            .iter()
            .filter(|n| n.kind != FlowNodeKind::Exit)
            .filter_map(|n| {
                operations
                    .iter()
                    .find(|op| Some(&op.span) == n.span.as_ref())
                    .map(|op| (&n.id, op))
            })
            .collect();
        // Node IDs depend on the snapshot. Spending a small link budget in
        // ID order can drop a selected operand just because a function was
        // renamed. Rank reads by their own source location, including when
        // the enclosing expression spans several lines.
        let mut reads: Vec<_> = indexed
            .iter()
            .flat_map(|(id, op)| {
                op.accesses
                    .iter()
                    .filter(|a| a.kind == "read" && a.symbol.is_some())
                    .map(move |a| (id, a))
            })
            .collect();
        reads.sort_by_key(|(_, read)| (read.span.start_line.abs_diff(line), read.span.start_byte));
        let mut work = 8192usize;
        'queries: for (id, read) in reads {
            let Some(symbol) = resolved(&read.symbol) else {
                continue;
            };
            let mut seen = BTreeSet::new();
            let mut stack = previous.get(id).cloned().unwrap_or_default();
            let mut entry = graph.entry.as_ref() == Some(*id);
            while let Some(key) = stack.pop() {
                if !seen.insert(key) {
                    continue;
                }
                if work == 0 || data_flow.len() >= budget {
                    truncated = true;
                    break 'queries;
                }
                work -= 1;
                // Don't skip over a statement omitted by the projection budget.
                let Some(other) = indexed.get(key) else {
                    continue;
                };
                // A projected statement can hide a later write. Do not walk
                // past it or assume a visible write is the last one.
                if incomplete.contains(&(other.span.start_byte, other.span.end_byte)) {
                    continue;
                }
                if let Some(write) = other.accesses.iter().find(|a| {
                    matches!(a.kind, "write" | "declare")
                        && resolved(&a.symbol)
                            .is_some_and(|s| s.id == symbol.id && s.span == symbol.span)
                }) {
                    data_flow.push(PossibleUse {
                        symbol_id: symbol.id.clone(),
                        origin: write.span.clone(),
                        read: read.span.clone(),
                        confidence: "possible_on_modeled_path",
                    });
                    continue;
                }
                entry |= graph.entry.as_ref() == Some(key);
                stack.extend(previous.get(key).into_iter().flatten().copied());
            }
            if entry
                && symbol.kind == SymbolKind::Parameter
                && let Some(origin) = &symbol.span
            {
                if data_flow.len() >= budget {
                    truncated = true;
                    break 'queries;
                }
                data_flow.push(PossibleUse {
                    symbol_id: symbol.id.clone(),
                    origin: origin.clone(),
                    read: read.span.clone(),
                    confidence: "possible_parameter_input",
                });
            }
        }
    }
    control_flow.sort_by_key(|t| t.from.start_line.abs_diff(line));
    truncated |= control_flow.len() > budget;
    control_flow.truncate(budget);
    limits.push("Local static candidates only. Null symbols are unresolved. Aliases, dynamic dispatch, runtime types, path feasibility and runtime values are unknown.".into());
    SemanticSlice {
        schema_version: 1,
        snapshot: file.snapshot,
        line,
        language: file.language,
        operations,
        data_flow,
        control_flow,
        truncated,
        limitations: limits,
        verification: "Inspect each cited write and read. Test both branch outcomes and zero and multiple loop iterations.",
    }
}
