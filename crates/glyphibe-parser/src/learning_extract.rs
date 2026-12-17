// SPDX-License-Identifier: MPL-2.0
//! Lazy, per-file learning extraction. Tokens and flow stay out of the global
//! graph and are produced only for the file a person is currently reading.
mod range_extract;
mod toml_extract;
use anyhow::{Context, Result, bail};
use glyphibe_core::{
    BlockKind, CallSite, Capabilities, ControlFlow, FlowEdge, FlowEdgeKind, FlowNode, FlowNodeKind,
    LearningBlock, LearningFile, LearningStatement, LearningToken, NameUse, SourceSnapshot,
    SourceSpan, StatementKind, SymbolKind, SymbolRef, TokenRole, fingerprint, stable_id,
};
use range_extract::Window;
pub use range_extract::{LearningSyntax, RangeOptions};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
pub use toml_extract::toml_overview;
use tree_sitter::{Language, Node as Syntax, Tree};

use super::span as syntax_span;
use super::{SymbolResolver, language, text};

const MAX_TOKENS: usize = 60_000;
const MAX_STATEMENTS: usize = 20_000;
const MAX_BLOCKS: usize = 8_000;
const MAX_FLOW_NODES: usize = 6_000;
const MAX_READS: usize = 96;
const MAX_TEXT: usize = 400;
const MAX_TOKEN_TEXT: usize = 240;
const MAX_REFERENCES: usize = 32;
const MAX_BLOCK_NAMES: usize = 96;

#[derive(Clone)]
struct DeclInfo {
    scope: String,
    role: TokenRole,
    symbol: SymbolRef,
    parameter: bool,
}

#[derive(Clone)]
struct BlockDraft {
    id: String,
    kind: BlockKind,
    name: String,
    span: SourceSpan,
    parent: Option<usize>,
    children: Vec<usize>,
    parameters: Vec<String>,
    locals: Vec<String>,
    calls: Vec<CallSite>,
    statement_ids: Vec<String>,
}

#[derive(Clone)]
enum ItemKind {
    Statement(String),
    Definition(usize),
    Control(usize),
}

#[derive(Clone)]
struct FlowScope {
    exit: String,
    continue_to: Option<String>,
    break_to: Option<String>,
}

fn flow_statement_kind(statement: &LearningStatement) -> (FlowNodeKind, String) {
    match statement.kind {
        StatementKind::Return => (FlowNodeKind::Return, "return".into()),
        StatementKind::Throw => (FlowNodeKind::Throw, "throw".into()),
        StatementKind::Break => (FlowNodeKind::Break, "break".into()),
        StatementKind::Continue => (FlowNodeKind::Continue, "continue".into()),
        StatementKind::Conditional => (FlowNodeKind::Branch, statement.text.clone()),
        StatementKind::Loop => (FlowNodeKind::Loop, statement.text.clone()),
        _ => (FlowNodeKind::Statement, statement.text.clone()),
    }
}

struct Extractor<'a> {
    path: &'a str,
    source: &'a str,
    language: &'a str,
    repository: &'a str,
    revision: &'a str,
    resolver: &'a SymbolResolver,
    snapshot: SourceSnapshot,
    tokens: Vec<LearningToken>,
    statements: Vec<LearningStatement>,
    blocks: Vec<BlockDraft>,
    block_by_node: BTreeMap<usize, usize>,
    declarations: BTreeMap<usize, DeclInfo>,
    local_symbols: BTreeMap<(String, String), Vec<SymbolRef>>,
    call_names: BTreeMap<usize, (String, TokenRole)>,
    statement_bounds: BTreeMap<String, (usize, usize)>,
    statement_lines: BTreeMap<usize, Vec<String>>,
    flow: Vec<ControlFlow>,
    limitations: Vec<String>,
    truncated: bool,
    window: Option<Window>,
    depth_limited: BTreeSet<usize>,
}

impl<'a> Extractor<'a> {
    fn new(
        repository: &'a str,
        revision: &'a str,
        path: &'a str,
        source: &'a str,
        language: &'a str,
        resolver: &'a SymbolResolver,
        snapshot: SourceSnapshot,
    ) -> Self {
        Self {
            path,
            source,
            language,
            repository,
            revision,
            resolver,
            snapshot,
            tokens: Vec::new(),
            statements: Vec::new(),
            blocks: Vec::new(),
            block_by_node: BTreeMap::new(),
            declarations: BTreeMap::new(),
            local_symbols: BTreeMap::new(),
            call_names: BTreeMap::new(),
            statement_bounds: BTreeMap::new(),
            statement_lines: BTreeMap::new(),
            flow: Vec::new(),
            limitations: Vec::new(),
            truncated: false,
            window: None,
            depth_limited: BTreeSet::new(),
        }
    }

    fn run(&mut self, tree: &Tree, include_control_flow: bool) -> Result<()> {
        self.init_root_block(tree);
        let root = tree.root_node();
        self.collect_structure(root, 0, "", None)?;
        self.collect_calls(root, "", 0)?;
        self.collect_statements(root, 0, "")?;
        self.collect_tokens(root, "", 0, None, None)?;
        self.finish_tokens();
        self.finish_blocks();
        if include_control_flow {
            self.build_control_flow()?;
        }
        self.limitations.sort();
        self.limitations.dedup();
        Ok(())
    }

    /// Builds only the statement/block structure needed for a bounded CFG.
    /// Used when a block explanation asks for flow after a file was loaded
    /// without paying for flow up front.
    fn run_flow_only(&mut self, tree: &Tree) -> Result<()> {
        self.init_root_block(tree);
        let root = tree.root_node();
        self.collect_structure(root, 0, "", None)?;
        self.collect_calls(root, "", 0)?;
        self.collect_statements(root, 0, "")?;
        self.build_control_flow()?;
        Ok(())
    }

    fn init_root_block(&mut self, tree: &Tree) {
        let root = tree.root_node();
        let root_id = stable_id(&[
            "block",
            self.repository,
            self.revision,
            self.path,
            &self.snapshot.content_hash,
            "module",
            "0",
        ]);
        self.blocks.push(BlockDraft {
            id: root_id,
            kind: BlockKind::Module,
            name: self.path.to_owned(),
            span: syntax_span(root, self.path),
            parent: None,
            children: Vec::new(),
            parameters: Vec::new(),
            locals: Vec::new(),
            calls: Vec::new(),
            statement_ids: Vec::new(),
        });
        self.block_by_node.insert(root.id(), 0);
    }

    fn take_file(self) -> LearningFile {
        let mut statements_by_line = BTreeMap::new();
        let mut blocks_by_line = BTreeMap::new();
        for (line, statements) in &self.statement_lines {
            statements_by_line.insert(*line, statements.clone());
        }
        for block in &self.blocks {
            let (first, last) =
                self.window
                    .as_ref()
                    .map_or((block.span.start_line, block.span.end_line), |w| {
                        (
                            block.span.start_line.max(w.first_line),
                            block.span.end_line.min(w.last_line),
                        )
                    });
            for line in first..=last {
                blocks_by_line
                    .entry(line)
                    .or_insert_with(Vec::new)
                    .push(block.id.clone());
            }
        }
        let mut limitations = self.limitations;
        if self.truncated {
            limitations.push(
                "Extraction stopped at a safety budget; omitted objects are not shown as complete."
                    .into(),
            );
        }
        if !self.snapshot.complete {
            limitations.push(
                "The browser observed only part of this file; missing lines are not fabricated."
                    .into(),
            );
        }
        limitations.sort();
        limitations.dedup();
        let mut tokens = self.tokens;
        tokens.sort_by_key(|token| (token.span.start_byte, token.span.end_byte));
        let mut statements = self.statements;
        statements.sort_by_key(|statement| (statement.span.start_byte, statement.span.end_byte));
        let ids: Vec<String> = self.blocks.iter().map(|block| block.id.clone()).collect();
        let blocks = self
            .blocks
            .into_iter()
            .map(|draft| LearningBlock {
                id: draft.id,
                kind: draft.kind,
                name: draft.name,
                span: draft.span,
                parent: draft.parent.map(|index| ids[index].clone()),
                children: draft
                    .children
                    .into_iter()
                    .map(|index| ids[index].clone())
                    .collect(),
                statement_ids: draft.statement_ids,
                parameters: draft.parameters,
                locals: draft.locals,
                calls: draft.calls,
                limitation: if draft.kind == BlockKind::Module {
                    "Module scope; control flow is approximate across top-level definitions.".into()
                } else {
                    "Nested syntax is summarized as a bounded model, not a full compiler IR.".into()
                },
            })
            .collect();
        LearningFile {
            config_fields: Vec::new(),
            schema_version: glyphibe_core::LEARNING_SCHEMA_VERSION,
            snapshot: self.snapshot,
            language: self.language.to_owned(),
            tokens,
            statements,
            blocks,
            control_flow: self.flow,
            statements_by_line,
            blocks_by_line,
            limitations,
        }
    }

    fn push_limitation(&mut self, note: impl Into<String>) {
        if self.limitations.len() < 24 {
            let note = note.into();
            if !self.limitations.contains(&note) {
                self.limitations.push(note);
            }
        }
    }

    fn collect_structure(
        &mut self,
        node: Syntax<'_>,
        parent_block: usize,
        scope: &str,
        parent_block_kind: Option<BlockKind>,
    ) -> Result<()> {
        let mut stack = vec![(
            node,
            parent_block,
            scope.to_owned(),
            parent_block_kind,
            0usize,
        )];
        let mut visited = 0usize;
        while let Some((node, current_block, current_scope, parent_kind, depth)) = stack.pop() {
            if depth > super::MAX_AST_DEPTH {
                self.truncated = true;
                self.depth_limited.insert(node.id());
                self.push_limitation("Syntax depth budget reached; deeper nodes are omitted.");
                continue;
            }
            visited += 1;
            if visited > 120_000 {
                self.truncated = true;
                self.push_limitation("Syntax structure budget reached; deeper nodes are omitted.");
                break;
            }
            if current_scope.len() > super::MAX_SCOPE_BYTES {
                bail!("learning scope depth budget exceeded");
            }
            let kind = node.kind();
            let mut child_scope = current_scope.clone();
            let mut child_block = current_block;
            let block_kind = Self::block_kind(kind, parent_kind).filter(|_| {
                self.window.is_none()
                    || (!node.has_error()
                        && (self.snapshot.complete
                            || self.snapshot.observed_ranges.iter().any(|r| {
                                r.start_line <= node.start_position().row + 1
                                    && r.end_line > node.end_position().row
                            })))
            });
            let declaration = self.declaration_kind(kind);
            let name_node = self.declaration_name_node(node, kind);
            let block_name = name_node
                .map(|n| text(n, self.source).trim().to_owned())
                .filter(|n| !n.is_empty());
            if let Some(block_kind) = block_kind {
                if self.blocks.len() >= MAX_BLOCKS {
                    self.truncated = true;
                    self.push_limitation("Block budget reached; deeper blocks are omitted.");
                } else {
                    let block_id = stable_id(&[
                        "block",
                        self.repository,
                        self.revision,
                        self.path,
                        &self.snapshot.content_hash,
                        block_kind_word(block_kind),
                        &node.start_byte().to_string(),
                    ]);
                    let index = self.blocks.len();
                    self.blocks.push(BlockDraft {
                        id: block_id,
                        kind: block_kind,
                        name: block_name.clone().unwrap_or_else(|| {
                            format!(
                                "{} @ line {}",
                                block_kind_word(block_kind),
                                node.start_position().row + 1
                            )
                        }),
                        span: syntax_span(node, self.path),
                        parent: Some(current_block),
                        children: Vec::new(),
                        parameters: Vec::new(),
                        locals: Vec::new(),
                        calls: Vec::new(),
                        statement_ids: Vec::new(),
                    });
                    self.blocks[current_block].children.push(index);
                    self.block_by_node.insert(node.id(), index);
                    child_block = index;
                }
                if matches!(
                    block_kind,
                    BlockKind::Function | BlockKind::Method | BlockKind::Class
                ) && let Some(name) = &block_name
                {
                    child_scope = if current_scope.is_empty() {
                        name.clone()
                    } else {
                        format!("{current_scope}::{name}")
                    };
                }
            }
            if let (Some(declaration), Some(name_node)) = (declaration, name_node) {
                let name = text(name_node, self.source).trim().to_owned();
                if !name.is_empty() {
                    let method = matches!(declaration, SymbolKind::Function)
                        && matches!(parent_kind, Some(BlockKind::Class | BlockKind::Method))
                        || kind == "method_definition";
                    let effective = if method {
                        SymbolKind::Method
                    } else {
                        declaration
                    };
                    let role = match effective {
                        SymbolKind::Class | SymbolKind::Type => TokenRole::TypeIdentifier,
                        SymbolKind::Method => TokenRole::MethodName,
                        _ => TokenRole::FunctionName,
                    };
                    self.register_declaration(
                        name_node,
                        name,
                        current_scope.clone(),
                        effective,
                        role,
                        false,
                        child_block,
                    );
                }
            } else if matches!(declaration_kind(kind), Some(SymbolKind::Function))
                && !matches!(
                    kind,
                    "arrow_function" | "function_expression" | "generator_function"
                )
                && self.is_binding_parent(node)
            {
                // A named function expression keeps the name introduced by its
                // own syntax; anonymous arrows bind through the declarator.
                self.push_limitation(
                    "An anonymous function whose binding cannot be proven stays unbound.",
                );
            }
            if self.window.is_some()
                && let Some(params) = node.child_by_field_name("parameters")
            {
                self.collect_parameters(params, &child_scope, child_block);
            }
            if self.is_parameters_node(kind) {
                self.collect_parameters(node, &child_scope, child_block);
            }
            if self.is_binding_node(kind) {
                self.collect_binding(node, kind, &current_scope, child_block);
            }
            if self.is_import_node(kind) {
                self.collect_imports(node, &current_scope, child_block);
            }
            for (child, _) in self.children(node).into_iter().rev() {
                stack.push((
                    child,
                    child_block,
                    child_scope.clone(),
                    block_kind.or(parent_kind),
                    depth + 1,
                ));
            }
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn register_declaration(
        &mut self,
        node: Syntax<'_>,
        name: String,
        scope: String,
        kind: SymbolKind,
        role: TokenRole,
        parameter: bool,
        block_index: usize,
    ) {
        if self.declarations.contains_key(&node.id()) {
            return;
        }
        let span = syntax_span(node, self.path);
        let symbol = self
            .resolver
            .resolve_declaration(self.path, &scope, &name)
            .filter(|decl| {
                decl.span.as_ref().is_some_and(|decl_span| {
                    decl_span.start_byte <= span.start_byte && decl_span.end_byte >= span.end_byte
                })
            })
            .unwrap_or_else(|| {
                let mut symbol = SymbolRef::local(name.clone(), kind, self.path, &scope);
                symbol.span = Some(span.clone());
                symbol.resolved = true;
                symbol
            });
        let declaration = DeclInfo {
            scope: scope.clone(),
            role,
            symbol: symbol.clone(),
            parameter,
        };
        self.declarations.insert(node.id(), declaration);
        let key = (scope.clone(), name.clone());
        let symbols = self.local_symbols.entry(key).or_default();
        if !symbols
            .iter()
            .any(|existing| existing.id == symbol.id && existing.span == symbol.span)
        {
            symbols.push(symbol);
        }
        if let Some(block) = self.blocks.get_mut(block_index) {
            let target = if parameter {
                &mut block.parameters
            } else {
                &mut block.locals
            };
            if target.len() < MAX_BLOCK_NAMES && !target.contains(&name) {
                target.push(name);
            }
        }
    }

    fn declaration_name_node<'b>(&self, node: Syntax<'b>, kind: &str) -> Option<Syntax<'b>> {
        if let Some(name) = node.child_by_field_name("name") {
            return Some(name);
        }
        match kind {
            "arrow_function" | "function_expression" | "generator_function" => {
                let parent = node.parent()?;
                if matches!(parent.kind(), "variable_declarator" | "assignment" | "pair") {
                    parent
                        .child_by_field_name("name")
                        .or_else(|| parent.child_by_field_name("left"))
                } else {
                    None
                }
            }
            "impl_item" => node.child_by_field_name("type"),
            _ => None,
        }
    }

    fn declaration_kind(&self, kind: &str) -> Option<SymbolKind> {
        declaration_kind(kind)
    }

    fn block_kind(kind: &str, parent: Option<BlockKind>) -> Option<BlockKind> {
        let function = matches!(
            kind,
            "function_definition"
                | "function_item"
                | "function_signature_item"
                | "function_declaration"
                | "generator_function_declaration"
                | "method_definition"
                | "method_signature"
        );
        let class = matches!(
            kind,
            "class_definition"
                | "class_declaration"
                | "struct_item"
                | "enum_item"
                | "trait_item"
                | "interface_declaration"
                | "type_alias_declaration"
                | "impl_item"
        );
        if function {
            return Some(
                if kind == "method_definition" || matches!(parent, Some(BlockKind::Class)) {
                    BlockKind::Method
                } else {
                    BlockKind::Function
                },
            );
        }
        if class {
            return Some(BlockKind::Class);
        }
        match kind {
            "arrow_function" | "function_expression" | "generator_function" => {
                Some(BlockKind::Closure)
            }
            "if_statement" | "if_expression" | "elif_clause" | "else_if_clause"
            | "switch_statement" | "match_expression" => Some(BlockKind::Conditional),
            "else_clause" => Some(BlockKind::Conditional),
            "for_statement" | "for_expression" | "for_in_statement" | "while_statement"
            | "while_expression" | "loop_expression" | "do_statement" => Some(BlockKind::Loop),
            "try_statement" | "with_statement" => Some(BlockKind::Scope),
            "except_clause" | "catch_clause" | "finally_clause" => {
                Some(BlockKind::ExceptionHandler)
            }
            _ => None,
        }
    }

    fn is_parameters_node(&self, kind: &str) -> bool {
        matches!(kind, "parameters" | "formal_parameters" | "type_parameters")
    }

    fn is_binding_node(&self, kind: &str) -> bool {
        matches!(
            kind,
            "variable_declarator"
                | "let_declaration"
                | "const_item"
                | "static_item"
                | "field_definition"
                | "public_field_definition"
                | "assignment"
                | "for_statement"
                | "for_expression"
                | "for_in_statement"
        )
    }

    fn is_binding_parent(&self, _node: Syntax<'_>) -> bool {
        false
    }

    fn is_import_node(&self, kind: &str) -> bool {
        matches!(
            kind,
            "import_statement" | "import_from_statement" | "use_declaration"
        )
    }

    fn collect_parameters(&mut self, node: Syntax<'_>, scope: &str, block: usize) {
        let mut stack = vec![node];
        let mut visited = 0;
        while let Some(node) = stack.pop() {
            visited += 1;
            if visited > 2000 {
                self.push_limitation("Parameter syntax budget reached.");
                break;
            }
            let kind = node.kind();
            if matches!(
                kind,
                "string" | "string_literal" | "comment" | "line_comment" | "block_comment"
            ) {
                continue;
            }
            let name = if let Some(named) = node.child_by_field_name("name") {
                Some(named)
            } else if kind == "identifier" || kind == "self_parameter" {
                Some(node)
            } else if matches!(
                kind,
                "typed_parameter"
                    | "default_parameter"
                    | "typed_default_parameter"
                    | "list_splat_pattern"
                    | "dictionary_splat_pattern"
                    | "required_parameter"
                    | "optional_parameter"
                    | "rest_pattern"
                    | "parameter"
                    | "variadic_parameter"
            ) {
                node.child_by_field_name("pattern").or_else(|| {
                    node.named_child(0)
                        .filter(|c| matches!(c.kind(), "identifier" | "mut_pattern"))
                })
            } else {
                None
            };
            if let Some(name_node) = name {
                let name_text = text(name_node, self.source).trim().to_owned();
                if !name_text.is_empty() {
                    self.register_declaration(
                        name_node,
                        name_text,
                        scope.to_owned(),
                        SymbolKind::Parameter,
                        TokenRole::Parameter,
                        true,
                        block,
                    );
                }
            }
            let mut children = Vec::new();
            for index in 0..node.named_child_count() {
                if let Some(child) = node.named_child(index as u32) {
                    children.push(child);
                }
            }
            for child in children.into_iter().rev() {
                stack.push(child);
            }
        }
    }

    fn collect_binding(&mut self, node: Syntax<'_>, kind: &str, scope: &str, block: usize) {
        let target = match kind {
            "const_item" | "static_item" => node.child_by_field_name("name"),
            "field_definition" | "public_field_definition" => node.child_by_field_name("property"),
            "for_statement" | "for_expression" | "for_in_statement" => node
                .child_by_field_name("left")
                .or_else(|| node.child_by_field_name("pattern"))
                .or_else(|| node.child_by_field_name("value")),
            _ => node
                .child_by_field_name("left")
                .or_else(|| node.child_by_field_name("pattern"))
                .or_else(|| node.child_by_field_name("name")),
        };
        let Some(target) = target else {
            return;
        };
        let constant = kind == "const_item"
            || kind == "static_item"
            || node.parent().is_some_and(|p| {
                p.kind() == "lexical_declaration"
                    && text(p, self.source).trim_start().starts_with("const")
            });
        let mut nodes = vec![target];
        let mut visited = 0;
        while let Some(current) = nodes.pop() {
            visited += 1;
            if visited > 128 {
                break;
            }
            match current.kind() {
                "identifier" | "shorthand_property_identifier_pattern" => {
                    let name = text(current, self.source).trim().to_owned();
                    if name.is_empty() || name == "_" || name == "self" {
                        continue;
                    }
                    if kind == "assignment" && !self.can_declare_in(scope, &name) {
                        continue;
                    }
                    self.register_declaration(
                        current,
                        name,
                        scope.to_owned(),
                        if constant {
                            SymbolKind::Constant
                        } else {
                            SymbolKind::Variable
                        },
                        TokenRole::LocalVariable,
                        false,
                        block,
                    );
                }
                "mut_pattern" | "reference_pattern" | "tuple_pattern" | "list_pattern"
                | "pattern_list" | "tuple" | "list" | "array_pattern" | "object_pattern"
                | "pair_pattern" | "pair" | "rest_pattern" | "assignment_pattern" => {
                    if let Some(key) = current.child_by_field_name("key") {
                        nodes.push(key);
                    }
                    if let Some(value) = current.child_by_field_name("value") {
                        nodes.push(value);
                    }
                    let mut children = Vec::new();
                    for index in 0..current.named_child_count() {
                        if let Some(child) = current.named_child(index as u32) {
                            children.push(child);
                        }
                    }
                    for child in children {
                        if Some(child) != current.child_by_field_name("key") {
                            nodes.push(child);
                        }
                    }
                }
                _ => {}
            }
        }
    }

    fn can_declare_in(&self, scope: &str, name: &str) -> bool {
        // Python assigns to a simple name in a new function scope as an implicit
        // declaration; other languages use explicit binding syntax.
        if self.language == "python" {
            !self
                .local_symbols
                .contains_key(&(scope.to_owned(), name.to_owned()))
        } else {
            true
        }
    }

    fn collect_imports(&mut self, node: Syntax<'_>, scope: &str, block: usize) {
        let mut stack = vec![node];
        let mut visited = 0;
        while let Some(current) = stack.pop() {
            visited += 1;
            if visited > 500 {
                break;
            }
            let kind = current.kind();
            if matches!(kind, "string" | "string_literal" | "comment") {
                continue;
            }
            if kind == "identifier" {
                // Only names introduced into this module are bindings; module
                // path components stay syntax names, not local declarations.
                let named = current
                    .parent()
                    .is_some_and(|p| p.child_by_field_name("name") == Some(current));
                if named {
                    let name = text(current, self.source).trim().to_owned();
                    if !name.is_empty() {
                        self.register_declaration(
                            current,
                            name,
                            scope.to_owned(),
                            SymbolKind::Import,
                            TokenRole::ImportName,
                            false,
                            block,
                        );
                    }
                }
            }
            let mut children = Vec::new();
            for index in 0..current.named_child_count() {
                if let Some(child) = current.named_child(index as u32) {
                    children.push(child);
                }
            }
            for child in children.into_iter().rev() {
                stack.push(child);
            }
        }
    }

    fn collect_calls(&mut self, node: Syntax<'_>, scope: &str, block: usize) -> Result<()> {
        let mut stack = vec![(node, scope.to_owned(), block)];
        let mut visited = 0;
        while let Some((current, current_scope, current_block)) = stack.pop() {
            visited += 1;
            if visited > 120_000 {
                self.truncated = true;
                break;
            }
            let kind = current.kind();
            let mut child_scope = current_scope.clone();
            let mut child_block = current_block;
            if let Some(index) = self.block_by_node.get(&current.id()) {
                child_block = *index;
                if let Some(name) = current.child_by_field_name("name") {
                    let name = text(name, self.source).trim();
                    if !name.is_empty()
                        && matches!(
                            self.blocks[*index].kind,
                            BlockKind::Function | BlockKind::Method | BlockKind::Class
                        )
                    {
                        child_scope = if current_scope.is_empty() {
                            name.to_owned()
                        } else {
                            format!("{current_scope}::{name}")
                        };
                    }
                }
            }
            if matches!(kind, "call" | "call_expression" | "new_expression")
                && let Some(function) = current
                    .child_by_field_name("function")
                    .or_else(|| current.child_by_field_name("constructor"))
            {
                let spelling = text(function, self.source).trim();
                let role = if spelling.contains('.') || spelling.contains("::") {
                    TokenRole::MethodName
                } else {
                    TokenRole::FunctionName
                };
                if let Some(name_node) = rightmost_name_node(function) {
                    self.call_names
                        .insert(name_node.id(), (spelling.to_owned(), role));
                }
                if self.tokens.len() < MAX_TOKENS {
                    let call = CallSite {
                        name: compact(spelling, MAX_TEXT),
                        span: syntax_span(current, self.path),
                        target: self.call_target(current, &current_scope, spelling),
                        note: "Static call site; dynamic dispatch or reflection may change the runtime target.".into(),
                    };
                    self.blocks[current_block].calls.push(call);
                }
            }
            for (child, _) in self.children(current).into_iter().rev() {
                stack.push((child, child_scope.clone(), child_block));
            }
        }
        Ok(())
    }

    fn collect_statements(&mut self, node: Syntax<'_>, block: usize, scope: &str) -> Result<()> {
        let mut stack = vec![(node, block, scope.to_owned())];
        let mut visited = 0;
        while let Some((current, current_block, current_scope)) = stack.pop() {
            visited += 1;
            if visited > 120_000 {
                self.truncated = true;
                break;
            }
            let kind = current.kind();
            let mut child_block = current_block;
            let mut child_scope = current_scope.clone();
            if let Some(index) = self.block_by_node.get(&current.id()) {
                child_block = *index;
                let name = current
                    .child_by_field_name("name")
                    .map(|n| text(n, self.source).trim())
                    .unwrap_or("");
                if !name.is_empty()
                    && matches!(
                        self.blocks[*index].kind,
                        BlockKind::Function | BlockKind::Method | BlockKind::Class
                    )
                {
                    child_scope = if current_scope.is_empty() {
                        name.to_owned()
                    } else {
                        format!("{current_scope}::{name}")
                    };
                }
            }
            if let Some(statement) =
                self.statement_for(current, kind, child_block, &current_scope, &child_scope)
            {
                if self.statements.len() >= MAX_STATEMENTS {
                    self.truncated = true;
                    self.push_limitation("Statement budget reached; later statements are omitted.");
                } else {
                    self.statement_bounds.insert(
                        statement.id.clone(),
                        (statement.span.start_byte, statement.span.end_byte),
                    );
                    for line in &statement.lines {
                        if self.statement_lines.len() < 200_000 {
                            self.statement_lines
                                .entry(*line)
                                .or_default()
                                .push(statement.id.clone());
                        }
                    }
                    self.blocks[child_block]
                        .calls
                        .extend(statement.calls.clone());
                    self.statements.push(statement);
                }
            }
            for (child, _) in self.children(current).into_iter().rev() {
                stack.push((child, child_block, child_scope.clone()));
            }
        }
        Ok(())
    }

    fn statement_for(
        &mut self,
        node: Syntax<'_>,
        kind: &str,
        block: usize,
        scope: &str,
        child_scope: &str,
    ) -> Option<LearningStatement> {
        let (statement_kind, target, span, header_only) = self.statement_shape(node, kind)?;
        let target_id = target.map(|node| node.id());
        let span = if header_only {
            header_span(node, self.source, self.path)?
        } else {
            span
        };
        if span.end_byte <= span.start_byte
            || self
                .window
                .as_ref()
                .is_some_and(|w| !w.intersects(span.start_byte, span.end_byte))
        {
            return None;
        }
        let text_value = compact(&self.source[span.start_byte..span.end_byte], MAX_TEXT);
        let mut reads = Vec::new();
        let mut writes = Vec::new();
        let mut calls = Vec::new();
        let scan_scope = if matches!(
            kind,
            "function_definition" | "class_definition" | "function_item" | "class_declaration"
        ) {
            child_scope
        } else {
            scope
        };
        let _ = scan_scope;
        if header_only {
            self.scan_uses(
                node,
                span.end_byte,
                &mut reads,
                &mut writes,
                &mut calls,
                scope,
            );
        } else {
            self.scan_uses(node, usize::MAX, &mut reads, &mut writes, &mut calls, scope);
        }
        let condition = node
            .child_by_field_name("condition")
            .or_else(|| {
                if kind == "switch_statement" {
                    node.child_by_field_name("value")
                } else {
                    None
                }
            })
            .map(|n| compact(text(n, self.source), 240));
        let lines = line_list(span.start_line, span.end_line);
        let id = stable_id(&[
            "statement",
            self.repository,
            self.revision,
            self.path,
            &self.snapshot.content_hash,
            &span.start_byte.to_string(),
            &span.end_byte.to_string(),
            statement_word(statement_kind),
        ]);
        let limitation = match statement_kind {
            StatementKind::Conditional | StatementKind::Loop | StatementKind::Try => {
                "This is the construct's header; body statements are separate objects. Runtime path selection is not proven.".into()
            }
            StatementKind::Call => {
                "Static call syntax is observed; the runtime callee and side effects are not proven.".into()
            }
            _ => {
                "Reads and writes are bounded from visible identifiers; aliasing and interprocedural effects are not modeled.".into()
            }
        };
        let _ = target_id;
        Some(LearningStatement {
            id,
            kind: statement_kind,
            span,
            lines,
            block_id: self.blocks.get(block).map(|b| b.id.clone()),
            text: text_value,
            reads,
            writes,
            calls,
            condition,
            limitation,
        })
    }

    fn statement_shape(
        &self,
        node: Syntax<'_>,
        kind: &str,
    ) -> Option<(StatementKind, Option<Syntax<'_>>, SourceSpan, bool)> {
        let span = syntax_span(node, self.path);
        let value = match kind {
            "expression_statement" => {
                let mut cursor = node.walk();
                let child = node.named_children(&mut cursor).next();
                if child.is_some_and(|c| {
                    matches!(
                        c.kind(),
                        "assignment"
                            | "augmented_assignment"
                            | "return_statement"
                            | "return_expression"
                            | "yield"
                            | "await"
                            | "raise_statement"
                    )
                }) {
                    return None;
                }
                let kind = if contains_kind(node, "call") || contains_kind(node, "call_expression")
                {
                    StatementKind::Call
                } else {
                    StatementKind::Expression
                };
                (kind, None)
            }
            "assignment" | "augmented_assignment" => {
                if node
                    .parent()
                    .is_some_and(|p| p.kind() == "expression_statement")
                {
                    // The assignment is the semantic statement; skip its wrapper.
                }
                (StatementKind::Assignment, None)
            }
            "variable_declarator" => (StatementKind::Declaration, None),
            "let_declaration" => (StatementKind::Declaration, None),
            "lexical_declaration" | "variable_declaration" => {
                if contains_direct_kind(node, "variable_declarator") {
                    return None;
                }
                (StatementKind::Declaration, None)
            }
            "return_statement" | "return_expression" => (StatementKind::Return, None),
            "throw_statement" | "raise_statement" => (StatementKind::Throw, None),
            "break_statement" => (StatementKind::Break, None),
            "continue_statement" => (StatementKind::Continue, None),
            "import_statement" | "import_from_statement" | "use_declaration" => {
                (StatementKind::Import, None)
            }
            "export_statement" => {
                if contains_direct_kind(node, "function_declaration")
                    || contains_direct_kind(node, "class_declaration")
                {
                    return None;
                }
                (StatementKind::Export, None)
            }
            "comment" | "line_comment" | "block_comment" => (StatementKind::Comment, None),
            "if_statement" | "if_expression" | "elif_clause" | "else_clause" => {
                (StatementKind::Conditional, None)
            }
            "for_statement" | "for_expression" | "for_in_statement" | "while_statement"
            | "while_expression" | "loop_expression" | "do_statement" => {
                (StatementKind::Loop, None)
            }
            "try_statement" | "with_statement" => (StatementKind::Try, None),
            "except_clause" | "catch_clause" => (StatementKind::Try, None),
            "switch_statement" | "match_expression" => (StatementKind::Conditional, None),
            _ => return None,
        };
        let header_only = matches!(
            value.0,
            StatementKind::Conditional | StatementKind::Loop | StatementKind::Try
        );
        Some((value.0, value.1, span, header_only))
    }

    fn scan_uses(
        &mut self,
        node: Syntax<'_>,
        limit_end: usize,
        reads: &mut Vec<NameUse>,
        writes: &mut Vec<NameUse>,
        calls: &mut Vec<CallSite>,
        scope: &str,
    ) {
        let mut stack = vec![node];
        let mut visited = 0usize;
        let mut seen_reads = BTreeSet::new();
        let mut seen_writes = BTreeSet::new();
        while let Some(current) = stack.pop() {
            if current.start_byte() >= limit_end {
                continue;
            }
            visited += 1;
            if self.depth_limited.contains(&current.id()) {
                continue;
            }
            if visited > 5000 {
                self.truncated = true;
                self.push_limitation("Per-statement scan budget reached; some uses were omitted.");
                break;
            }
            let kind = current.kind();
            if matches!(
                kind,
                "comment" | "line_comment" | "block_comment" | "string" | "string_literal"
            ) {
                continue;
            }
            if matches!(kind, "call" | "call_expression" | "new_expression")
                && let Some(function) = current
                    .child_by_field_name("function")
                    .or_else(|| current.child_by_field_name("constructor"))
            {
                let spelling = text(function, self.source).trim();
                if calls.len() < 64 {
                    calls.push(CallSite {
                        name: compact(spelling, 240),
                        span: syntax_span(current, self.path),
                        target: self.call_target(current, scope, spelling),
                        note: "Static call syntax; runtime dispatch is not proven.".into(),
                    });
                }
            }
            if matches!(
                kind,
                "identifier" | "type_identifier" | "shorthand_property_identifier"
            ) && !is_member_property(current)
                && !self.declarations.contains_key(&current.id())
            {
                let name = text(current, self.source).trim();
                let span = syntax_span(current, self.path);
                if !name.is_empty() {
                    let symbol = self.resolve_name(current, scope, name);
                    let writes_here = is_write_target(current);
                    let consumes_previous = current.parent().is_some_and(|parent| {
                        matches!(
                            parent.kind(),
                            "compound_assignment_expr"
                                | "augmented_assignment"
                                | "augmented_assignment_expression"
                                | "update_expression"
                        )
                    });
                    if writes_here
                        && writes.len() < MAX_READS
                        && seen_writes.insert((name.to_owned(), span.start_byte))
                    {
                        writes.push(NameUse {
                            name: name.to_owned(),
                            span: span.clone(),
                            symbol: symbol.clone(),
                        });
                    }
                    if (!writes_here || consumes_previous)
                        && reads.len() < MAX_READS
                        && seen_reads.insert((name.to_owned(), span.start_byte))
                    {
                        reads.push(NameUse {
                            name: name.to_owned(),
                            span,
                            symbol,
                        });
                    }
                }
            }
            let mut children = Vec::new();
            for index in 0..current.named_child_count() {
                if let Some(child) = current.named_child(index as u32) {
                    children.push(child);
                }
            }
            for child in children.into_iter().rev() {
                stack.push(child);
            }
        }
    }

    fn resolve_name(&self, node: Syntax<'_>, scope: &str, name: &str) -> Option<SymbolRef> {
        if self.window.is_some() {
            if let Some(symbol) = self.focused_binding(node, scope, name, false) {
                return Some(symbol);
            }
            return self.resolver.resolve(self.path, scope, name);
        }
        if let Some(local) = self.local_symbols.get(&(scope.to_owned(), name.to_owned())) {
            if local.len() == 1 {
                return Some(local[0].clone());
            }
            return None;
        }
        self.resolver.resolve(self.path, scope, name)
    }

    fn collect_tokens(
        &mut self,
        node: Syntax<'_>,
        scope: &str,
        block: usize,
        parent_kind: Option<&str>,
        field: Option<&str>,
    ) -> Result<()> {
        let mut stack = vec![(
            node,
            scope.to_owned(),
            block,
            parent_kind.map(str::to_owned),
            field.map(str::to_owned),
        )];
        let mut visited = 0usize;
        while let Some((current, current_scope, current_block, parent_kind, field)) = stack.pop() {
            visited += 1;
            if visited > 200_000 {
                self.truncated = true;
                self.push_limitation("Token budget reached; later tokens are omitted.");
                break;
            }
            let kind = current.kind();
            let mut child_scope = current_scope.clone();
            let mut child_block = current_block;
            if let Some(index) = self.block_by_node.get(&current.id()) {
                child_block = *index;
                if let Some(name) = current.child_by_field_name("name") {
                    let name = text(name, self.source).trim();
                    if !name.is_empty()
                        && matches!(
                            self.blocks[*index].kind,
                            BlockKind::Function | BlockKind::Method | BlockKind::Class
                        )
                    {
                        child_scope = if current_scope.is_empty() {
                            name.to_owned()
                        } else {
                            format!("{current_scope}::{name}")
                        };
                    }
                }
            }
            if self.tokens.len() >= MAX_TOKENS {
                self.truncated = true;
                break;
            }
            let is_string = kind.contains("string") && !kind.contains("interpolation");
            let is_comment = kind.contains("comment");
            if current.child_count() == 0 || is_string || is_comment {
                if !is_whitespace_text(text(current, self.source)) && self.tokens.len() < MAX_TOKENS
                {
                    let decl = self.declarations.get(&current.id()).cloned();
                    let call = self.call_names.get(&current.id()).cloned();
                    let role = self.role(
                        current,
                        kind,
                        parent_kind.as_deref(),
                        field.as_deref(),
                        decl.as_ref(),
                        call.as_ref(),
                    );
                    let resolved = self.token_symbol(
                        current,
                        &current_scope,
                        role,
                        decl.as_ref(),
                        call.as_ref(),
                    );
                    let span = syntax_span(current, self.path);
                    let start_line = span.start_line;
                    let statement_ids =
                        self.statements_at(span.start_line, span.start_byte, span.end_byte);
                    let token = LearningToken {
                        id: stable_id(&[
                            "token",
                            self.repository,
                            self.revision,
                            self.path,
                            &self.snapshot.content_hash,
                            &span.start_byte.to_string(),
                            &span.end_byte.to_string(),
                            kind,
                        ]),
                        text: compact(text(current, self.source), MAX_TOKEN_TEXT),
                        role,
                        span,
                        syntax_kind: kind.to_owned(),
                        parent_kind: parent_kind.clone().unwrap_or_default(),
                        field_name: field.clone(),
                        scope: decl
                            .as_ref()
                            .map(|d| d.scope.clone())
                            .unwrap_or_else(|| current_scope.clone()),
                        is_declaration: decl.is_some(),
                        is_reference: is_name_like(role) && decl.is_none(),
                        symbol: resolved.clone(),
                        references: Vec::new(),
                        block_id: self.blocks.get(current_block).map(|b| b.id.clone()),
                        statement_ids,
                        note: token_note(role, resolved.as_ref(), decl.as_ref()),
                    };
                    if self.snapshot.observed(start_line) {
                        self.tokens.push(token);
                    }
                }
                if is_string || is_comment {
                    continue;
                }
            }
            for (child, name) in self.children(current).into_iter().rev() {
                stack.push((
                    child,
                    child_scope.clone(),
                    child_block,
                    Some(kind.to_owned()),
                    name.map(str::to_owned),
                ));
            }
        }
        Ok(())
    }

    fn role(
        &self,
        node: Syntax<'_>,
        kind: &str,
        parent_kind: Option<&str>,
        field: Option<&str>,
        decl: Option<&DeclInfo>,
        call: Option<&(String, TokenRole)>,
    ) -> TokenRole {
        if let Some(decl) = decl {
            return decl.role;
        }
        if let Some((_, role)) = call {
            return *role;
        }
        if kind.contains("comment") {
            return TokenRole::Comment;
        }
        if kind.contains("string") || kind == "char_literal" || kind == "raw_string_literal" {
            return TokenRole::StringLiteral;
        }
        if kind.contains("integer")
            || kind.contains("float")
            || kind == "number"
            || kind == "integer_literal"
            || kind == "float_literal"
        {
            return TokenRole::NumberLiteral;
        }
        if matches!(
            kind,
            "true" | "false" | "boolean_literal" | "True" | "False"
        ) {
            return TokenRole::BooleanLiteral;
        }
        if matches!(kind, "none" | "null" | "nil" | "None" | "null_literal") {
            return TokenRole::NullLiteral;
        }
        if matches!(
            kind,
            "type_identifier" | "primitive_type" | "predefined_type"
        ) {
            return TokenRole::TypeIdentifier;
        }
        if matches!(
            kind,
            "identifier"
                | "field_identifier"
                | "property_identifier"
                | "shorthand_property_identifier"
                | "shorthand_property_identifier_pattern"
                | "name"
        ) {
            if parent_kind.is_some_and(is_member_parent) {
                return TokenRole::Member;
            }
            if field.is_some_and(|f| matches!(f, "type" | "return_type" | "superclasses")) {
                return TokenRole::TypeIdentifier;
            }
            if is_parameter_context(node) {
                return TokenRole::Parameter;
            }
            return TokenRole::Identifier;
        }
        if !node.is_named() {
            let value = text(node, self.source);
            if value.chars().all(|c| c.is_alphabetic() || c == '_') {
                return TokenRole::Keyword;
            }
            if is_operator(value) {
                return TokenRole::Operator;
            }
            return TokenRole::Punctuation;
        }
        if is_operator(text(node, self.source)) {
            return TokenRole::Operator;
        }
        TokenRole::Unknown
    }

    fn token_symbol(
        &self,
        node: Syntax<'_>,
        scope: &str,
        role: TokenRole,
        decl: Option<&DeclInfo>,
        call: Option<&(String, TokenRole)>,
    ) -> Option<SymbolRef> {
        if let Some(decl) = decl {
            return Some(decl.symbol.clone());
        }
        if let Some((spelling, _)) = call {
            return self.call_target(node, scope, spelling);
        }
        if !is_name_like(role) || role == TokenRole::Member {
            return None;
        }
        if matches!(role, TokenRole::TypeIdentifier) {
            return self
                .resolver
                .resolve(self.path, scope, text(node, self.source));
        }
        self.resolve_name(node, scope, text(node, self.source).trim())
    }

    fn statements_at(&self, line: usize, start: usize, end: usize) -> Vec<String> {
        let mut hits = Vec::new();
        for id in self.statement_lines.get(&line).into_iter().flatten() {
            if let Some((from, to)) = self.statement_bounds.get(id)
                && *from <= start
                && *to >= end
            {
                hits.push((to - from, id.clone()));
            }
        }
        hits.sort_by_key(|(length, _)| *length);
        hits.into_iter().take(3).map(|(_, id)| id).collect()
    }

    fn finish_tokens(&mut self) {
        let mut references = BTreeMap::new();
        for token in &self.tokens {
            if token.is_reference
                && let Some(symbol) = &token.symbol
            {
                let list: &mut Vec<SourceSpan> = references
                    .entry((
                        symbol.id.clone(),
                        symbol.span.as_ref().map(|s| s.start_byte),
                    ))
                    .or_default();
                if list.len() < MAX_REFERENCES {
                    list.push(token.span.clone());
                }
            }
        }
        for token in &mut self.tokens {
            if token.is_declaration
                && let Some(symbol) = &token.symbol
                && let Some(list) = references.get(&(
                    symbol.id.clone(),
                    symbol.span.as_ref().map(|s| s.start_byte),
                ))
            {
                token.references = list
                    .iter()
                    .filter(|span| {
                        !(span.start_byte == token.span.start_byte
                            && span.end_byte == token.span.end_byte)
                    })
                    .cloned()
                    .collect();
            }
        }
    }

    fn finish_blocks(&mut self) {
        let mut by_block: BTreeMap<String, Vec<(usize, String)>> = BTreeMap::new();
        for statement in &self.statements {
            if let Some(block) = &statement.block_id {
                by_block
                    .entry(block.clone())
                    .or_default()
                    .push((statement.span.start_byte, statement.id.clone()));
            }
        }
        let starts: Vec<usize> = self
            .blocks
            .iter()
            .map(|block| block.span.start_byte)
            .collect();
        let mut statement_ids = vec![Vec::new(); self.blocks.len()];
        for (index, block) in self.blocks.iter_mut().enumerate() {
            if let Some(statements) = by_block.remove(&block.id) {
                let mut sorted = statements;
                sorted.sort_by_key(|(offset, _)| *offset);
                statement_ids[index] = sorted.into_iter().map(|(_, id)| id).take(512).collect();
            }
            block.children.sort_by(|a, b| starts[*b].cmp(&starts[*a]));
        }
        for (index, ids) in statement_ids.into_iter().enumerate() {
            self.blocks[index].statement_ids = ids;
        }
    }

    fn build_control_flow(&mut self) -> Result<()> {
        let candidates: Vec<usize> = self
            .blocks
            .iter()
            .enumerate()
            .filter(|(_, block)| {
                if let Some(window) = &self.window {
                    return window.flow_block == Some((block.span.start_byte, block.span.end_byte))
                        && block.kind != BlockKind::Module;
                }
                matches!(
                    block.kind,
                    BlockKind::Module
                        | BlockKind::Function
                        | BlockKind::Method
                        | BlockKind::Closure
                        | BlockKind::Lambda
                )
            })
            .map(|(index, _)| index)
            .collect();
        for index in candidates {
            if self.flow.len() > 400 {
                self.push_limitation("Control-flow rendering budget reached.");
                break;
            }
            let block = self.blocks[index].clone();
            let exit_id = stable_id(&["flow", &block.id, "exit"]);
            let mut nodes = vec![FlowNode {
                id: exit_id.clone(),
                kind: FlowNodeKind::Exit,
                label: "exit".into(),
                span: Some(block.span.clone()),
                block_id: Some(block.id.clone()),
            }];
            let mut edges = Vec::new();
            let mut truncated = false;
            let scope = FlowScope {
                exit: exit_id.clone(),
                continue_to: None,
                break_to: None,
            };
            let entry = self.build_block_flow(
                index,
                &exit_id,
                &mut nodes,
                &mut edges,
                &mut truncated,
                &scope,
                0,
            );
            if nodes.len() > MAX_FLOW_NODES {
                nodes.truncate(MAX_FLOW_NODES);
                truncated = true;
            }
            dedupe_edges(&mut edges);
            self.flow.push(ControlFlow {
                function_block: Some(block.id.clone()),
                entry,
                exit: exit_id,
                nodes,
                edges,
                truncated,
                limitation: if truncated {
                    "Control flow was truncated at the safety budget; paths may be missing.".into()
                } else if block.kind == BlockKind::Module {
                    "Top-level flow is approximate; declarations are ordered as a model, not as a runtime trace.".into()
                } else {
                    "Bounded structured CFG: sequence, branch, loop, return, break, continue and confirmed exception syntax. No exception propagation, alias or interprocedural flow.".into()
                },
            });
        }
        Ok(())
    }

    fn header_statement(&self, block_id: &str) -> Option<LearningStatement> {
        self.statements
            .iter()
            .find(|statement| {
                statement.block_id.as_deref() == Some(block_id)
                    && matches!(
                        statement.kind,
                        StatementKind::Conditional | StatementKind::Loop | StatementKind::Try
                    )
            })
            .cloned()
    }

    fn ensure_flow_node(
        &self,
        nodes: &mut Vec<FlowNode>,
        statement: Option<&LearningStatement>,
        block: &BlockDraft,
        kind: FlowNodeKind,
    ) -> String {
        let id = statement
            .map(|statement| stable_id(&["flow", &statement.id, "node"]))
            .unwrap_or_else(|| stable_id(&["flow", &block.id, "header"]));
        if !nodes.iter().any(|node| node.id == id) {
            nodes.push(FlowNode {
                id: id.clone(),
                kind,
                label: statement
                    .map(|statement| statement.text.clone())
                    .unwrap_or_else(|| block.name.clone()),
                span: statement
                    .map(|statement| statement.span.clone())
                    .or_else(|| Some(block.span.clone())),
                block_id: Some(block.id.clone()),
            });
        }
        id
    }

    #[allow(clippy::too_many_arguments)]
    fn build_block_flow(
        &mut self,
        block_index: usize,
        next: &str,
        nodes: &mut Vec<FlowNode>,
        edges: &mut Vec<FlowEdge>,
        truncated: &mut bool,
        scope: &FlowScope,
        depth: usize,
    ) -> Option<String> {
        if depth > 64 || nodes.len() > MAX_FLOW_NODES {
            *truncated = true;
            return None;
        }
        let block = self.blocks[block_index].clone();
        let skip_header = matches!(
            block.kind,
            BlockKind::Conditional
                | BlockKind::Loop
                | BlockKind::Scope
                | BlockKind::ExceptionHandler
        );
        let header = if skip_header {
            self.header_statement(&block.id)
        } else {
            None
        };
        let mut items: Vec<(usize, ItemKind)> = Vec::new();
        for statement in &self.statements {
            if statement.block_id.as_deref() == Some(block.id.as_str()) {
                if header.as_ref().is_some_and(|head| head.id == statement.id) {
                    continue;
                }
                items.push((
                    statement.span.start_byte,
                    ItemKind::Statement(statement.id.clone()),
                ));
            }
        }
        for child in &block.children {
            let child_block = &self.blocks[*child];
            if block.kind == BlockKind::Conditional && child_block.kind == BlockKind::Conditional {
                // Else/elif branches are attached by build_condition.
                continue;
            }
            if matches!(block.kind, BlockKind::Scope | BlockKind::ExceptionHandler)
                && child_block.kind == BlockKind::ExceptionHandler
            {
                continue;
            }
            match child_block.kind {
                BlockKind::Function
                | BlockKind::Method
                | BlockKind::Class
                | BlockKind::Closure
                | BlockKind::Lambda => {
                    items.push((child_block.span.start_byte, ItemKind::Definition(*child)));
                }
                BlockKind::Conditional
                | BlockKind::Loop
                | BlockKind::Scope
                | BlockKind::ExceptionHandler => {
                    items.push((child_block.span.start_byte, ItemKind::Control(*child)));
                }
                BlockKind::Module | BlockKind::Table | BlockKind::Unknown => {}
            }
        }
        items.sort_by_key(|(offset, _)| *offset);
        let mut current_next = next.to_owned();
        let mut entry = None;
        for (_, item) in items.into_iter().rev() {
            if nodes.len() > MAX_FLOW_NODES {
                *truncated = true;
                break;
            }
            let next_entry = match item {
                ItemKind::Statement(id) => {
                    let Some(statement) = self.statements.iter().find(|s| s.id == id).cloned()
                    else {
                        continue;
                    };
                    let (kind, label) = flow_statement_kind(&statement);
                    let node_id = stable_id(&["flow", &statement.id, "node"]);
                    if !nodes.iter().any(|node| node.id == node_id) {
                        nodes.push(FlowNode {
                            id: node_id.clone(),
                            kind,
                            label,
                            span: Some(statement.span.clone()),
                            block_id: statement.block_id.clone(),
                        });
                    }
                    match statement.kind {
                        StatementKind::Return => {
                            edges.push(FlowEdge {
                                from: node_id.clone(),
                                to: scope.exit.clone(),
                                kind: FlowEdgeKind::Return,
                                label: None,
                            });
                        }
                        StatementKind::Throw => {
                            edges.push(FlowEdge {
                                from: node_id.clone(),
                                to: scope.exit.clone(),
                                kind: FlowEdgeKind::Throw,
                                label: Some("exception path; propagation is not modeled".into()),
                            });
                        }
                        StatementKind::Break | StatementKind::Continue => {
                            let target = if statement.kind == StatementKind::Break {
                                scope.break_to.clone()
                            } else {
                                scope.continue_to.clone()
                            };
                            if let Some(target) = target {
                                edges.push(FlowEdge {
                                    from: node_id.clone(),
                                    to: target,
                                    kind: if statement.kind == StatementKind::Break {
                                        FlowEdgeKind::Break
                                    } else {
                                        FlowEdgeKind::Continue
                                    },
                                    label: None,
                                });
                            } else {
                                edges.push(FlowEdge {
                                    from: node_id.clone(),
                                    to: scope.exit.clone(),
                                    kind: FlowEdgeKind::Sequence,
                                    label: Some("unbound break/continue".into()),
                                });
                                self.push_limitation(
                                    "A break/continue outside a modeled loop has no proven target.",
                                );
                            }
                        }
                        _ => {
                            edges.push(FlowEdge {
                                from: node_id.clone(),
                                to: current_next.clone(),
                                kind: FlowEdgeKind::Sequence,
                                label: None,
                            });
                        }
                    }
                    Some(node_id)
                }
                ItemKind::Definition(child_index) => {
                    let child = self.blocks[child_index].clone();
                    let node_id = stable_id(&["flow", &child.id, "definition"]);
                    if !nodes.iter().any(|node| node.id == node_id) {
                        nodes.push(FlowNode {
                            id: node_id.clone(),
                            kind: FlowNodeKind::Statement,
                            label: if child.kind == BlockKind::Class {
                                format!("class {}", child.name)
                            } else {
                                format!("define {}", child.name)
                            },
                            span: Some(child.span.clone()),
                            block_id: Some(child.id.clone()),
                        });
                    }
                    edges.push(FlowEdge {
                        from: node_id.clone(),
                        to: current_next.clone(),
                        kind: FlowEdgeKind::Sequence,
                        label: Some("definition executes".into()),
                    });
                    Some(node_id)
                }
                ItemKind::Control(child_index) => match self.blocks[child_index].kind {
                    BlockKind::Conditional => self.build_condition(
                        child_index,
                        &current_next,
                        nodes,
                        edges,
                        truncated,
                        scope,
                        depth + 1,
                    ),
                    BlockKind::Loop => self.build_loop(
                        child_index,
                        &current_next,
                        nodes,
                        edges,
                        truncated,
                        scope,
                        depth + 1,
                    ),
                    _ => self.build_scope(
                        child_index,
                        &current_next,
                        nodes,
                        edges,
                        truncated,
                        scope,
                        depth + 1,
                    ),
                },
            };
            if let Some(value) = next_entry {
                current_next = value;
                entry = Some(current_next.clone());
            }
        }
        entry
    }

    #[allow(clippy::too_many_arguments)]
    fn build_condition(
        &mut self,
        block_index: usize,
        next: &str,
        nodes: &mut Vec<FlowNode>,
        edges: &mut Vec<FlowEdge>,
        truncated: &mut bool,
        scope: &FlowScope,
        depth: usize,
    ) -> Option<String> {
        if depth > 64 {
            *truncated = true;
            return None;
        }
        let block = self.blocks[block_index].clone();
        let header = self.header_statement(&block.id);
        let head = self.ensure_flow_node(nodes, header.as_ref(), &block, FlowNodeKind::Branch);
        let true_entry =
            self.build_block_flow(block_index, next, nodes, edges, truncated, scope, depth + 1);
        let else_child = block
            .children
            .iter()
            .copied()
            .find(|child| self.blocks[*child].kind == BlockKind::Conditional);
        let false_entry = if let Some(child) = else_child {
            let child_block = self.blocks[child].clone();
            let child_header = self.header_statement(&child_block.id);
            if child_header
                .as_ref()
                .is_some_and(|header| header.condition.is_some())
            {
                self.build_condition(child, next, nodes, edges, truncated, scope, depth + 1)
            } else {
                self.build_block_flow(child, next, nodes, edges, truncated, scope, depth + 1)
            }
        } else {
            None
        };
        if let Some(true_entry) = true_entry {
            edges.push(FlowEdge {
                from: head.clone(),
                to: true_entry,
                kind: FlowEdgeKind::True,
                label: Some("condition true".into()),
            });
        } else {
            edges.push(FlowEdge {
                from: head.clone(),
                to: next.to_owned(),
                kind: FlowEdgeKind::True,
                label: Some("empty true branch".into()),
            });
        }
        edges.push(FlowEdge {
            from: head.clone(),
            to: false_entry.unwrap_or_else(|| next.to_owned()),
            kind: FlowEdgeKind::False,
            label: Some("condition false".into()),
        });
        Some(head)
    }

    #[allow(clippy::too_many_arguments)]
    fn build_loop(
        &mut self,
        block_index: usize,
        next: &str,
        nodes: &mut Vec<FlowNode>,
        edges: &mut Vec<FlowEdge>,
        truncated: &mut bool,
        scope: &FlowScope,
        depth: usize,
    ) -> Option<String> {
        if depth > 64 {
            *truncated = true;
            return None;
        }
        let block = self.blocks[block_index].clone();
        let header = self.header_statement(&block.id);
        let head = self.ensure_flow_node(nodes, header.as_ref(), &block, FlowNodeKind::Loop);
        let body_scope = FlowScope {
            exit: scope.exit.clone(),
            continue_to: Some(head.clone()),
            break_to: Some(next.to_owned()),
        };
        let body_entry = self.build_block_flow(
            block_index,
            &head,
            nodes,
            edges,
            truncated,
            &body_scope,
            depth + 1,
        );
        if let Some(body_entry) = body_entry {
            edges.push(FlowEdge {
                from: head.clone(),
                to: body_entry,
                kind: FlowEdgeKind::LoopBody,
                label: Some("loop body".into()),
            });
        }
        edges.push(FlowEdge {
            from: head.clone(),
            to: next.to_owned(),
            kind: FlowEdgeKind::LoopExit,
            label: Some("loop finishes or is skipped".into()),
        });
        Some(head)
    }

    #[allow(clippy::too_many_arguments)]
    fn build_scope(
        &mut self,
        block_index: usize,
        next: &str,
        nodes: &mut Vec<FlowNode>,
        edges: &mut Vec<FlowEdge>,
        truncated: &mut bool,
        scope: &FlowScope,
        depth: usize,
    ) -> Option<String> {
        if depth > 64 {
            *truncated = true;
            return None;
        }
        let block = self.blocks[block_index].clone();
        let header = self.header_statement(&block.id);
        let head = header
            .as_ref()
            .map(|header| self.ensure_flow_node(nodes, Some(header), &block, FlowNodeKind::Branch));
        let body_entry =
            self.build_block_flow(block_index, next, nodes, edges, truncated, scope, depth + 1);
        if let Some(head) = &head {
            if let Some(body_entry) = &body_entry {
                edges.push(FlowEdge {
                    from: head.clone(),
                    to: body_entry.clone(),
                    kind: FlowEdgeKind::True,
                    label: Some("body".into()),
                });
            }
            for child in &block.children {
                if self.blocks[*child].kind != BlockKind::ExceptionHandler {
                    continue;
                }
                if let Some(handler) =
                    self.build_block_flow(*child, next, nodes, edges, truncated, scope, depth + 1)
                {
                    edges.push(FlowEdge {
                        from: head.clone(),
                        to: handler,
                        kind: FlowEdgeKind::Catch,
                        label: Some("confirmed handler syntax".into()),
                    });
                }
            }
        }
        head.or(body_entry)
    }
}

fn declaration_kind(kind: &str) -> Option<SymbolKind> {
    match kind {
        "function_definition"
        | "function_item"
        | "function_signature_item"
        | "function_declaration"
        | "generator_function_declaration"
        | "method_definition"
        | "method_signature"
        | "arrow_function"
        | "function_expression"
        | "generator_function" => Some(SymbolKind::Function),
        "class_definition"
        | "class_declaration"
        | "struct_item"
        | "enum_item"
        | "trait_item"
        | "interface_declaration"
        | "type_alias_declaration" => Some(SymbolKind::Class),
        _ => None,
    }
}

fn block_kind_word(kind: BlockKind) -> &'static str {
    match kind {
        BlockKind::Module => "module",
        BlockKind::Function => "function",
        BlockKind::Method => "method",
        BlockKind::Class => "class",
        BlockKind::Lambda => "lambda",
        BlockKind::Closure => "closure",
        BlockKind::Conditional => "conditional",
        BlockKind::Loop => "loop",
        BlockKind::ExceptionHandler => "handler",
        BlockKind::Scope => "scope",
        BlockKind::Table => "table",
        BlockKind::Unknown => "unknown",
    }
}

fn statement_word(kind: StatementKind) -> &'static str {
    match kind {
        StatementKind::Declaration => "declaration",
        StatementKind::Assignment => "assignment",
        StatementKind::Expression => "expression",
        StatementKind::Call => "call",
        StatementKind::Return => "return",
        StatementKind::Throw => "throw",
        StatementKind::Break => "break",
        StatementKind::Continue => "continue",
        StatementKind::Conditional => "conditional",
        StatementKind::Loop => "loop",
        StatementKind::Try => "try",
        StatementKind::Import => "import",
        StatementKind::Export => "export",
        StatementKind::Comment => "comment",
        StatementKind::Empty => "empty",
        StatementKind::ConfigEntry => "config_entry",
        StatementKind::Unknown => "unknown",
    }
}

fn compact(text: &str, max: usize) -> String {
    let mut chars = text
        .split_whitespace()
        .enumerate()
        .flat_map(|(i, word)| (i > 0).then_some(' ').into_iter().chain(word.chars()));
    let mut value: String = chars.by_ref().take(max).collect();
    if chars.next().is_some() {
        value.push('…');
    }
    value
}

fn is_whitespace_text(text: &str) -> bool {
    text.trim().is_empty()
}

fn is_name_like(role: TokenRole) -> bool {
    matches!(
        role,
        TokenRole::Identifier
            | TokenRole::TypeIdentifier
            | TokenRole::FunctionName
            | TokenRole::MethodName
            | TokenRole::Parameter
            | TokenRole::LocalVariable
            | TokenRole::ImportName
            | TokenRole::Member
    )
}

fn token_note(
    role: TokenRole,
    symbol: Option<&SymbolRef>,
    declaration: Option<&DeclInfo>,
) -> String {
    match (declaration, symbol) {
        (Some(decl), _) => format!(
            "Declaration in scope {}; {}",
            if decl.scope.is_empty() { "<module>" } else { &decl.scope },
            if decl.parameter { "function parameter" } else { "binding introduced here" }
        ),
        (None, Some(symbol)) => format!(
            "Resolved by {} binding to {}:{}; runtime dispatch is not implied.",
            symbol_kind_word(symbol.kind),
            symbol.path,
            symbol.span.as_ref().map(|s| s.start_line).unwrap_or(0)
        ),
        (None, None) if is_name_like(role) => {
            "No unique static declaration was proven from this position; it may be external, dynamic or shadowed.".into()
        }
        _ => String::new(),
    }
}

fn symbol_kind_word(kind: SymbolKind) -> &'static str {
    match kind {
        SymbolKind::Function => "function",
        SymbolKind::Method => "method",
        SymbolKind::Class => "class",
        SymbolKind::Variable => "variable",
        SymbolKind::Constant => "constant",
        SymbolKind::Parameter => "parameter",
        SymbolKind::Type => "type",
        SymbolKind::Import => "import",
        SymbolKind::Unknown => "symbol",
    }
}

fn is_operator(value: &str) -> bool {
    matches!(
        value,
        "+" | "-"
            | "*"
            | "/"
            | "%"
            | "**"
            | "//"
            | "="
            | "=="
            | "!="
            | "<"
            | ">"
            | "<="
            | ">="
            | "&&"
            | "||"
            | "!"
            | "&"
            | "|"
            | "^"
            | "~"
            | "<<"
            | ">>"
            | "+="
            | "-="
            | "*="
            | "/="
            | "%="
            | "=>"
            | "->"
            | "::"
            | "and"
            | "or"
            | "not"
            | "in"
            | "is"
    )
}

fn is_member_parent(kind: &str) -> bool {
    matches!(
        kind,
        "member_expression"
            | "attribute"
            | "field_expression"
            | "scoped_identifier"
            | "qualified_identifier"
            | "field_access"
            | "subscript_expression"
    )
}

fn is_member_property(node: Syntax<'_>) -> bool {
    node.parent().is_some_and(|parent| {
        if matches!(parent.kind(), "attribute") {
            parent.child_by_field_name("attribute") == Some(node)
        } else if matches!(
            parent.kind(),
            "member_expression" | "field_expression" | "field_access"
        ) {
            parent.child_by_field_name("property") == Some(node)
                || parent.child_by_field_name("field") == Some(node)
        } else if matches!(parent.kind(), "pair" | "keyword_argument") {
            parent.child_by_field_name("key") == Some(node)
                || parent.child_by_field_name("name") == Some(node)
        } else {
            false
        }
    })
}

fn is_parameter_context(node: Syntax<'_>) -> bool {
    let mut current = node.parent();
    let mut depth = 0;
    while let Some(parent) = current {
        depth += 1;
        if depth > 12 {
            return false;
        }
        if matches!(
            parent.kind(),
            "parameters" | "formal_parameters" | "type_parameters"
        ) {
            return true;
        }
        if matches!(
            parent.kind(),
            "function_definition"
                | "function_item"
                | "function_declaration"
                | "method_definition"
                | "arrow_function"
                | "function_expression"
                | "class_definition"
                | "class_declaration"
        ) {
            return false;
        }
        current = parent.parent();
    }
    false
}

fn rightmost_name_node(node: Syntax<'_>) -> Option<Syntax<'_>> {
    let mut stack = vec![node];
    for _ in 0..5000 {
        let next = stack.pop()?;
        if matches!(
            next.kind(),
            "identifier" | "field_identifier" | "property_identifier" | "type_identifier" | "name"
        ) {
            return Some(next);
        }
        let mut cursor = next.walk();
        stack.extend(next.named_children(&mut cursor));
    }
    None
}

fn contains_kind(node: Syntax<'_>, kind: &str) -> bool {
    let mut stack = vec![node];
    for _ in 0..5000 {
        let Some(next) = stack.pop() else {
            break;
        };
        if next.kind() == kind {
            return true;
        }
        let mut cursor = next.walk();
        stack.extend(next.named_children(&mut cursor));
    }
    false
}

fn contains_direct_kind(node: Syntax<'_>, kind: &str) -> bool {
    let mut cursor = node.walk();
    node.named_children(&mut cursor)
        .into_iter()
        .any(|child| child.kind() == kind)
}

fn is_write_target(node: Syntax<'_>) -> bool {
    let mut current = node;
    let mut depth = 0;
    while let Some(parent) = current.parent() {
        depth += 1;
        if depth > 8 {
            return false;
        }
        match parent.kind() {
            // A receiver or index in a place expression is an input, not a new
            // binding for the container. Model only the direct identifier.
            "assignment_expression"
            | "compound_assignment_expr"
            | "augmented_assignment_expression" => {
                return parent.child_by_field_name("left") == Some(node);
            }
            "update_expression" => return parent.child_by_field_name("argument") == Some(node),
            "attribute"
            | "subscript"
            | "member_expression"
            | "subscript_expression"
            | "field_expression"
            | "index_expression" => return false,
            "assignment" | "augmented_assignment" | "named_expression" => {
                if let Some(left) = parent
                    .child_by_field_name("left")
                    .or_else(|| parent.child_by_field_name("name"))
                {
                    return left.start_byte() <= node.start_byte()
                        && left.end_byte() >= node.end_byte();
                }
            }
            "variable_declarator" => {
                if let Some(name) = parent
                    .child_by_field_name("name")
                    .or_else(|| parent.child_by_field_name("pattern"))
                {
                    return name.start_byte() <= node.start_byte()
                        && name.end_byte() >= node.end_byte();
                }
            }
            "for_statement" | "for_expression" | "for_in_statement" => {
                if let Some(left) = parent
                    .child_by_field_name("left")
                    .or_else(|| parent.child_by_field_name("pattern"))
                {
                    return left.start_byte() <= node.start_byte()
                        && left.end_byte() >= node.end_byte();
                }
            }
            "let_declaration" => {
                if let Some(pattern) = parent.child_by_field_name("pattern") {
                    return pattern.start_byte() <= node.start_byte()
                        && pattern.end_byte() >= node.end_byte();
                }
            }
            "expression_statement" | "block" | "statement_block" => return false,
            _ => {}
        }
        current = parent;
    }
    false
}

fn header_span(node: Syntax<'_>, source: &str, path: &str) -> Option<SourceSpan> {
    let body = node
        .child_by_field_name("body")
        .or_else(|| node.child_by_field_name("consequence"))
        .or_else(|| {
            if matches!(node.kind(), "switch_statement" | "match_expression") {
                node.child_by_field_name("value")
            } else {
                None
            }
        });
    let end = if let Some(body) = body {
        let mut bytes = body.start_byte();
        while bytes > node.start_byte() && source.as_bytes().get(bytes - 1) == Some(&b'\n') {
            bytes -= 1;
        }
        bytes.max(node.start_byte() + 1)
    } else {
        node.end_byte()
    };
    if end <= node.start_byte() {
        return None;
    }
    let start = node.start_position();
    let mut line = start.row + 1;
    let mut column = start.column + 1;
    let mut current = node.start_byte();
    for ch in source[node.start_byte()..end].chars() {
        if ch == '\n' {
            line += 1;
            column = 1;
        } else {
            column += 1;
        }
        current += ch.len_utf8();
    }
    let _ = current;
    Some(SourceSpan {
        path: path.to_owned(),
        start_line: start.row + 1,
        start_column: start.column + 1,
        end_line: line,
        end_column: column,
        start_byte: node.start_byte(),
        end_byte: end,
    })
}

fn line_list(start: usize, end: usize) -> Vec<usize> {
    if end < start {
        return Vec::new();
    }
    (start..=end).take(4000).collect()
}

fn dedupe_edges(edges: &mut Vec<FlowEdge>) {
    let mut seen = BTreeSet::new();
    edges.retain(|edge| {
        seen.insert((
            edge.from.clone(),
            edge.to.clone(),
            flow_kind_word(edge.kind),
            edge.label.clone(),
        ))
    });
}

fn flow_kind_word(kind: FlowEdgeKind) -> &'static str {
    match kind {
        FlowEdgeKind::Sequence => "sequence",
        FlowEdgeKind::True => "true",
        FlowEdgeKind::False => "false",
        FlowEdgeKind::LoopBody => "loop_body",
        FlowEdgeKind::LoopBack => "loop_back",
        FlowEdgeKind::LoopExit => "loop_exit",
        FlowEdgeKind::Break => "break",
        FlowEdgeKind::Continue => "continue",
        FlowEdgeKind::Return => "return",
        FlowEdgeKind::Throw => "throw",
        FlowEdgeKind::Catch => "catch",
    }
}

fn parse_tree(path: &str, source: &str) -> Result<(String, Tree)> {
    let (lang, grammar): (&'static str, Language) =
        language(path).context("unsupported language")?;
    let (tree, _) = super::parse_cached(lang, &grammar, source, None)?;
    Ok((lang.to_owned(), tree))
}

/// Controls which learning objects are built eagerly.
#[derive(Debug, Clone, Copy)]
pub struct LearningOptions {
    /// Bounded CFG construction. Callers can defer it until a block or file
    /// explanation actually asks for mechanism-level flow.
    pub include_control_flow: bool,
}

impl Default for LearningOptions {
    fn default() -> Self {
        Self {
            include_control_flow: true,
        }
    }
}

fn bind_snapshot(
    repository: &str,
    revision: &str,
    path: &str,
    source: &str,
    snapshot: Option<SourceSnapshot>,
) -> Result<SourceSnapshot> {
    if source.len() > 8 * 1024 * 1024 {
        bail!("file exceeds the learning parser budget");
    }
    let snapshot =
        snapshot.unwrap_or_else(|| SourceSnapshot::new(repository, revision, path, source));
    if snapshot.path != path {
        bail!("snapshot path does not match the parsed file");
    }
    if snapshot.content_hash != fingerprint(source) {
        bail!("source changed since the snapshot was bound");
    }
    if !snapshot.complete && snapshot.observed_ranges.is_empty() {
        bail!("partial snapshot must declare observed line ranges");
    }
    Ok(snapshot)
}

pub fn config_language(path: &str) -> Option<&'static str> {
    match Path::new(path).extension()?.to_str()? {
        "toml" => Some("toml"),
        _ => None,
    }
}

/// Parses one current file and produces its learning objects. Supplying a
/// snapshot allows a browser host to keep observed line ranges and a content
/// hash even when the rendered source is partial.
pub fn parse_learning_file(
    repository: &str,
    revision: &str,
    path: &str,
    source: &str,
    resolver: &SymbolResolver,
    snapshot: Option<SourceSnapshot>,
) -> Result<LearningFile> {
    parse_learning_file_with(
        repository,
        revision,
        path,
        source,
        resolver,
        snapshot,
        LearningOptions::default(),
    )
}

pub fn parse_learning_file_with(
    repository: &str,
    revision: &str,
    path: &str,
    source: &str,
    resolver: &SymbolResolver,
    snapshot: Option<SourceSnapshot>,
    options: LearningOptions,
) -> Result<LearningFile> {
    let snapshot = bind_snapshot(repository, revision, path, source, snapshot)?;
    if config_language(path).is_some() {
        let mut file =
            toml_extract::parse_toml_learning(repository, revision, path, source, snapshot)?;
        add_known_limitations(&mut file);
        return Ok(file);
    }
    let (lang, tree) = parse_tree(path, source)?;
    let mut extractor = Extractor::new(
        repository, revision, path, source, &lang, resolver, snapshot,
    );
    extractor.run(&tree, options.include_control_flow)?;
    let mut file = extractor.take_file();
    add_known_limitations(&mut file);
    file.validate()?;
    Ok(file)
}

/// Builds only the bounded control-flow view for an already loaded snapshot.
/// The parse tree comes from the in-process content-keyed cache, so this never
/// re-parses an unchanged file.
pub fn parse_learning_flow(
    repository: &str,
    revision: &str,
    path: &str,
    source: &str,
    resolver: &SymbolResolver,
    snapshot: Option<SourceSnapshot>,
) -> Result<Vec<ControlFlow>> {
    let snapshot = bind_snapshot(repository, revision, path, source, snapshot)?;
    if config_language(path).is_some() {
        return Ok(Vec::new());
    }
    let (lang, tree) = parse_tree(path, source)?;
    let mut extractor = Extractor::new(
        repository, revision, path, source, &lang, resolver, snapshot,
    );
    extractor.run_flow_only(&tree)?;
    Ok(extractor.flow)
}

pub fn capabilities(language: &str) -> Capabilities {
    if language == "toml" {
        return Capabilities {
            language: language.to_owned(),
            token: true,
            line: true,
            block: true,
            symbols: false,
            control_flow: false,
            data_flow: false,
            supported_syntax: vec![
                "keys and scalar values".into(),
                "key-value pairs".into(),
                "standard and inline tables".into(),
                "arrays and arrays of tables".into(),
                "dates and times as written".into(),
            ],
            unsupported_syntax: vec![
                "command execution, including declared program/args".into(),
                "resolving or opening script paths".into(),
                "cross-file configuration graph edges".into(),
            ],
            limitations: vec![
                "TOML is parsed as configuration data; declared commands are never executed."
                    .into(),
                "Only structure is analyzed; semantic validation is left to the tool that owns the format."
                    .into(),
            ],
        };
    }
    let supported = matches!(
        language,
        "python" | "rust" | "javascript" | "typescript" | "tsx"
    );
    let mut unsupported = vec![
        "macro expansion, generated code and preprocessor output".into(),
        "reflection, eval and dynamic property lookup".into(),
        "runtime values, execution counts and timing".into(),
    ];
    let limitations = match language {
        "python" => vec![
            "Decorators are syntax; their runtime effects are not applied.".into(),
            "Dynamic imports, getattr and monkey patching remain unresolved.".into(),
            "f-string interpolation is treated as string content for token binding.".into(),
        ],
        "rust" => vec![
            "Macros, procedural macros and trait method dispatch are not expanded.".into(),
            "Ownership and borrow checking are not reimplemented.".into(),
            "Pattern matching exhaustiveness is not proven.".into(),
        ],
        "javascript" | "typescript" | "tsx" => vec![
            "JavaScript runtime dispatch, prototypes and eval are not simulated.".into(),
            "TypeScript types are syntax-level here; no full type checker is run.".into(),
            "JSX/TSX element semantics are summarized, not executed.".into(),
        ],
        _ => vec!["This language is not supported by the local parser.".into()],
    };
    if language == "tsx" {
        unsupported.push("JSX runtime component resolution".into());
    }
    Capabilities {
        language: language.to_owned(),
        token: supported,
        line: supported,
        block: supported,
        symbols: supported,
        control_flow: supported,
        data_flow: supported,
        supported_syntax: vec![
            "declarations".into(),
            "simple references".into(),
            "statement boundaries".into(),
            "nested blocks".into(),
            "sequence/branch/loop/return/break/continue".into(),
        ],
        unsupported_syntax: unsupported,
        limitations,
    }
}

fn add_known_limitations(file: &mut LearningFile) {
    let mut add = |note: &str| {
        if !file.limitations.iter().any(|existing| existing == note) {
            file.limitations.push(note.to_owned());
        }
    };
    if file.snapshot.complete {
        add("Static syntax only: values, execution counts and runtime types are not observed.");
    } else {
        add(
            "Only the rendered part of this file was observed; offsets use the concatenated visible text and missing lines are not invented.",
        );
    }
    if file.limitations.len() > 40 {
        file.limitations.truncate(40);
    }
}
