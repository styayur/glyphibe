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

#[derive(Debug, Serialize)]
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

#[derive(Debug, Serialize)]
pub struct Operation {
    pub kind: StatementKind,
    pub span: SourceSpan,
    pub accesses: Vec<Access>,
}

#[derive(Debug, Serialize)]
pub struct Access {
    pub kind: &'static str,
    pub span: SourceSpan,
    pub symbol: Option<SymbolRef>,
}

#[derive(Debug, Serialize)]
pub struct PossibleUse {
    pub symbol_id: String,
    pub origin: SourceSpan,
    pub read: SourceSpan,
    pub confidence: &'static str,
}

#[derive(Debug, Serialize)]
pub struct Transfer {
    pub kind: FlowEdgeKind,
    pub from: SourceSpan,
    pub to: Option<SourceSpan>,
    pub exits_scope: bool,
}

impl LearningEngine {
    pub fn semantics(&mut self, request: SemanticRequest) -> Result<SemanticSlice> {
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
        Ok(slice(file, line, budget))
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
            truncated |= accesses.clone().nth(budget).is_some();
            Operation {
                kind: s.kind,
                span: s.span.clone(),
                accesses: accesses
                    .take(budget)
                    .map(|(kind, span, symbol)| Access {
                        kind,
                        span: span.clone(),
                        symbol: resolved(symbol).cloned(),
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
        let mut work = 8192usize;
        'queries: for (id, op) in &indexed {
            for read in op.accesses.iter().filter(|a| a.kind == "read") {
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
    }
    control_flow.sort_by_key(|t| t.from.start_line.abs_diff(line));
    truncated |= control_flow.len() > budget;
    control_flow.truncate(budget);
    limits.push("Local static candidates only. Null symbols are unresolved. Aliases, dynamic dispatch, types, path feasibility and runtime values are unknown.".into());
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
