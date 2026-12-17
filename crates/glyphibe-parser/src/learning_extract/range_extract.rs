// SPDX-License-Identifier: MPL-2.0
//! Range extraction retains the complete syntax tree. Semantic walks seek through
//! child byte ranges and visit the selected descendants and their ancestor paths.
use super::*;
use std::{cell::Cell, ops::Range, sync::Arc};

/// The immutable bytes, coordinates and tree must share one identity. Neither
/// a caller-supplied hash nor another file with the same path can replace them.
pub struct LearningSyntax {
    source: Arc<str>,
    snapshot: SourceSnapshot,
    tree: Tree,
    language: String,
    lines: Vec<usize>,
    imports: Vec<Range<usize>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RangeOptions {
    pub first_line: usize,
    pub last_line: usize,
    /// Half-open selection in the original UTF-8 bytes. A caret selects its containing leaf.
    pub bytes: Option<(usize, usize)>,
    pub enclosing_block: bool,
    pub include_control_flow: bool,
    pub include_imports: bool,
}

pub(super) struct Window {
    ranges: Vec<Range<usize>>,
    binding_budget: Cell<usize>,
    pub(super) first_line: usize,
    pub(super) last_line: usize,
    pub(super) flow_block: Option<(usize, usize)>,
}

impl Window {
    pub(super) fn intersects(&self, start: usize, end: usize) -> bool {
        self.ranges.iter().any(|r| start < r.end && r.start < end)
    }
}

impl LearningSyntax {
    pub fn parse(source: Arc<str>, snapshot: SourceSnapshot) -> Result<Self> {
        snapshot.validate()?;
        if source.len() > 8 * 1024 * 1024
            || source.len() != snapshot.byte_len
            || source.lines().count().max(1) != snapshot.line_count
        {
            bail!("source exceeds byte budget or disagrees with snapshot size or line count");
        }
        let (lang, grammar) = language(&snapshot.path).context("unsupported language")?;
        let (tree, hash) = super::super::parse_cached(lang, &grammar, &source, None)?;
        if hash != snapshot.content_hash {
            bail!("source changed since the snapshot was bound");
        }
        let mut lines = vec![0];
        lines.extend(source.match_indices('\n').map(|(i, _)| i + 1));
        // Only module-child metadata is needed for import context. Import
        // operands and function bodies remain unvisited here.
        let root = tree.root_node();
        let mut cursor = root.walk();
        let imports = root
            .named_children(&mut cursor)
            .filter(|n| {
                matches!(
                    n.kind(),
                    "import_statement" | "import_from_statement" | "use_declaration"
                )
            })
            .take(12)
            .map(|n| n.byte_range())
            .collect();
        drop(cursor);
        Ok(Self {
            source,
            snapshot,
            tree,
            language: lang.into(),
            lines,
            imports,
        })
    }

    /// Borrow the same immutable tree used for range extraction. The borrow
    /// cannot outlive the source snapshot held by this handle.
    pub fn root(&self) -> Syntax<'_> {
        self.tree.root_node()
    }

    /// File and architecture headings need a module identity, not all the
    /// tokens, statements, per-line maps and control-flow of a file.
    pub fn overview(&self, resolver: &SymbolResolver) -> LearningFile {
        let mut extractor = Extractor::new(
            &self.snapshot.repository,
            &self.snapshot.revision,
            &self.snapshot.path,
            &self.source,
            &self.language,
            resolver,
            self.snapshot.clone(),
        );
        extractor.init_root_block(&self.tree);
        if self.tree.root_node().has_error() {
            extractor.push_limitation(
                "Syntax errors in this snapshot can leave boundaries and bindings unproven.",
            );
        }
        extractor.window = Some(Window {
            ranges: vec![],
            binding_budget: Cell::new(0),
            first_line: 1,
            last_line: 0,
            flow_block: None,
        });
        let mut file = extractor.take_file();
        add_known_limitations(&mut file);
        file
    }

    fn enclosing(&self, line: usize, start: usize, end: usize) -> Option<Syntax<'_>> {
        // Leading indentation belongs to the containing body, not the first
        // syntax object on the line. Blank lines carry no new block evidence.
        let segment = &self.source[start..end];
        let at = start + segment.find(|c: char| !c.is_whitespace())?;
        let mut node = self
            .tree
            .root_node()
            .descendant_for_byte_range(at, at + 1)?;
        for _ in 0..super::super::MAX_AST_DEPTH {
            if Extractor::block_kind(node.kind(), None).is_some()
                && node.start_position().row < line
                && node.end_position().row + 1 >= line
                && !node.has_error()
                && self.observed(node)
            {
                return Some(node);
            }
            node = node.parent()?;
        }
        None
    }

    fn observed(&self, node: Syntax<'_>) -> bool {
        self.snapshot.complete
            || self.snapshot.observed_ranges.iter().any(|r| {
                r.start_line <= node.start_position().row + 1
                    && r.end_line > node.end_position().row
            })
    }

    /// Locate the nearest enclosing callable for a local data-flow question.
    /// Keep the original single-line range when no callable is proven.
    pub fn callable_start(&self, line: usize) -> Result<usize> {
        let index = line.checked_sub(1).context("lines start at one")?;
        let start = *self.lines.get(index).context("line is absent")?;
        let end = self.lines.get(line).copied().unwrap_or(self.source.len());
        let Some(offset) = self.source[start..end].find(|c: char| !c.is_whitespace()) else {
            return Ok(line);
        };
        let at = start + offset;
        let mut node = self.root().descendant_for_byte_range(at, at + 1);
        for _ in 0..super::super::MAX_AST_DEPTH {
            let Some(current) = node else { break };
            if matches!(
                Extractor::block_kind(current.kind(), None),
                Some(
                    BlockKind::Function
                        | BlockKind::Method
                        | BlockKind::Closure
                        | BlockKind::Lambda
                )
            ) && !current.has_error()
                && self.observed(current)
            {
                if current.end_byte() - current.start_byte() > 128 * 1024 {
                    bail!("function exceeds local flow budget");
                }
                return Ok(current.start_position().row + 1);
            }
            node = current.parent();
        }
        Ok(line)
    }

    /// Generate the requested line objects. The optional block expansion is
    /// chosen from the complete tree before any semantic walk begins.
    pub fn extract(
        &self,
        resolver: &SymbolResolver,
        options: RangeOptions,
    ) -> Result<LearningFile> {
        let first_line = options.first_line;
        let last_line = options.last_line;
        if first_line == 0 || last_line < first_line || last_line > self.snapshot.line_count {
            bail!("requested lines are outside the snapshot");
        }
        let start = *self
            .lines
            .get(first_line - 1)
            .context("start line is absent")?;
        let end = self
            .lines
            .get(last_line)
            .copied()
            .unwrap_or(self.source.len());
        let mut ranges = Vec::new();
        let mut flow_block = None;
        let mut indexed_first = first_line;
        let mut indexed_last = last_line;
        let selected = if let Some((from, to)) = options.bytes {
            if from < start
                || to > end
                || to < from
                || !self.source.is_char_boundary(from)
                || !self.source.is_char_boundary(to)
            {
                bail!("selected byte coordinates are outside the requested lines");
            }
            if from == to && from < end {
                from..from + 1
            } else {
                from..to
            }
        } else {
            start..end
        };
        ranges.push(selected.clone());
        if options.enclosing_block || options.include_control_flow {
            for line in [first_line, last_line] {
                let from = if options.bytes.is_some() && line == first_line {
                    selected.start
                } else {
                    self.lines[line - 1]
                };
                let to = self.lines.get(line).copied().unwrap_or(self.source.len());
                if let Some(node) = self.enclosing(line, from, to) {
                    ranges.push(node.byte_range());
                    indexed_first = indexed_first.min(node.start_position().row + 1);
                    indexed_last = indexed_last.max(node.end_position().row + 1);
                    if options.include_control_flow && flow_block.is_none() {
                        flow_block = Some((node.start_byte(), node.end_byte()));
                    }
                }
            }
        }
        if options.include_imports {
            ranges.extend(self.imports.iter().cloned());
        }
        ranges.sort_unstable_by_key(|r| r.start);
        let mut merged: Vec<Range<usize>> = Vec::new();
        for range in ranges {
            if let Some(prev) = merged.last_mut()
                && prev.end >= range.start
            {
                prev.end = prev.end.max(range.end);
            } else {
                merged.push(range);
            }
        }
        let mut extractor = Extractor::new(
            &self.snapshot.repository,
            &self.snapshot.revision,
            &self.snapshot.path,
            &self.source,
            &self.language,
            resolver,
            self.snapshot.clone(),
        );
        extractor.window = Some(Window {
            ranges: merged,
            binding_budget: Cell::new(80_000),
            first_line: indexed_first,
            last_line: indexed_last,
            flow_block,
        });
        extractor.run(&self.tree, options.include_control_flow)?;
        if self.tree.root_node().has_error() {
            extractor.push_limitation(
                "Syntax errors in this snapshot can leave boundaries and bindings unproven.",
            );
        }
        let mut file = extractor.take_file();
        add_known_limitations(&mut file);
        file.limitations.push("References, nested blocks and statements are collected within the selected context. An unresolved binding requires more evidence.".into());
        file.validate()?;
        Ok(file)
    }
}

impl Extractor<'_> {
    pub(super) fn children<'tree>(
        &self,
        node: Syntax<'tree>,
    ) -> Vec<(Syntax<'tree>, Option<&'tree str>)> {
        #[cfg(test)]
        VISITED.with(|v| v.set(v.get() + 1));
        let mut out = Vec::new();
        if self.depth_limited.contains(&node.id()) {
            return out;
        }
        let mut cursor = node.walk();
        if let Some(window) = &self.window {
            for range in &window.ranges {
                if range.end <= node.start_byte() || node.end_byte() <= range.start {
                    continue;
                }
                cursor.reset(node);
                if cursor.goto_first_child_for_byte(range.start).is_none() {
                    continue;
                }
                loop {
                    let child = cursor.node();
                    if child.start_byte() >= range.end {
                        break;
                    }
                    if out.last().is_none_or(|(previous, _)| *previous != child) {
                        out.push((child, cursor.field_name()));
                    }
                    if !cursor.goto_next_sibling() {
                        break;
                    }
                }
            }
        } else if cursor.goto_first_child() {
            loop {
                out.push((cursor.node(), cursor.field_name()));
                if !cursor.goto_next_sibling() {
                    break;
                }
            }
        }
        out
    }
}
// Evidence from a lexical container is usable only when all its immediate
// bindings could be inspected. An opaque pattern or exceeded budget leaves the
// lookup unresolved. In particular a matching spelling in another function,
// an attribute, or an import without its declaration never supplies a target.
impl Extractor<'_> {
    // Inspect the whole guard, including both arms. An ordinary assignment to a
    // different ASCII name cannot rebind the queried local. Opaque patterns,
    // normalization ambiguity and exhausted budgets stay unresolved.
    fn guard_preserves_binding(
        &self,
        guard: Syntax<'_>,
        name: &str,
        remaining: &mut usize,
    ) -> bool {
        let Some(window) = &self.window else {
            return false;
        };
        let mut stack = vec![guard];
        while let Some(node) = stack.pop() {
            let cost = node.named_child_count().saturating_add(1);
            if cost > *remaining || cost > window.binding_budget.get() {
                return false;
            }
            *remaining -= cost;
            window
                .binding_budget
                .set(window.binding_budget.get() - cost);
            if node.kind() == "assignment" {
                let Some(target) = node.child_by_field_name("left") else {
                    return false;
                };
                let assigned = text(target, self.source);
                if target.kind() != "identifier"
                    || !name.is_ascii()
                    || !assigned.is_ascii()
                    || assigned == name
                    || node.child_by_field_name("type").is_some()
                {
                    return false;
                }
            }
            if !matches!(
                node.kind(),
                "if_statement"
                    | "expression_statement"
                    | "assignment"
                    | "elif_clause"
                    | "else_clause"
                    | "block"
                    | "return_statement"
                    | "pass_statement"
                    | "comment"
                    | "comparison_operator"
                    | "boolean_operator"
                    | "binary_operator"
                    | "unary_operator"
                    | "not_operator"
                    | "parenthesized_expression"
                    | "integer"
                    | "float"
                    | "identifier"
                    | "true"
                    | "false"
                    | "none"
                    | "subscript"
                    | "attribute"
                    | "call"
                    | "argument_list"
            ) {
                return false;
            }
            let mut cursor = node.walk();
            stack.extend(node.named_children(&mut cursor));
        }
        true
    }

    pub(super) fn focused_binding(
        &self,
        use_node: Syntax<'_>,
        scope_name: &str,
        name: &str,
        callable: bool,
    ) -> Option<SymbolRef> {
        if !self.snapshot.complete
            || name.is_empty()
            || !name
                .chars()
                .all(|c| c.is_alphanumeric() || c == '_' || c == '$')
        {
            return None;
        }
        let mut parent = Some(use_node);
        let mut scope = scope_name;
        let mut remaining = 2048usize;
        while let Some(node) = parent {
            remaining = remaining.checked_sub(1)?;
            parent = node.parent();
            if node.is_error() || node.is_missing() {
                return None;
            }
            if !matches!(
                node.kind(),
                "module" | "program" | "source_file" | "block" | "statement_block"
            ) {
                // Lambda, catch and loop declarations have special bindings.
                // Their unsupported patterns must mask outer declarations.
                if matches!(
                    node.kind(),
                    "lambda"
                        | "arrow_function"
                        | "class_body"
                        | "class_definition"
                        | "class_declaration"
                        | "lambda_expression"
                        | "closure_expression"
                        | "for_statement"
                        | "for_in_statement"
                        | "for_expression"
                        | "catch_clause"
                        | "except_clause"
                        | "list_comprehension"
                        | "dictionary_comprehension"
                        | "set_comprehension"
                        | "generator_expression"
                ) {
                    return None;
                }
                continue;
            }
            if node.has_error() {
                return None;
            }
            // A file with thousands of sibling declarations must not multiply
            // a scan by every identifier on a selected line.
            let cost = node.named_child_count().saturating_add(1);
            let window = self.window.as_ref()?;
            if cost > remaining || cost > window.binding_budget.get() {
                return None;
            }
            window
                .binding_budget
                .set(window.binding_budget.get() - cost);
            let mut candidates = Vec::new();
            let mut opaque = false;
            let mut cursor = node.walk();
            for child in node.named_children(&mut cursor) {
                remaining = remaining.checked_sub(1)?;
                let child = if child.kind() == "export_statement" {
                    child.child_by_field_name("declaration").unwrap_or(child)
                } else if child.kind() == "expression_statement" {
                    child.named_child(0).unwrap_or(child)
                } else {
                    child
                };
                let mut record = |target: Syntax<'_>, kind: SymbolKind| {
                    if matches!(
                        target.kind(),
                        "identifier" | "type_identifier" | "shorthand_property_identifier_pattern"
                    ) {
                        if text(target, self.source) == name {
                            candidates.push((
                                syntax_span(target, self.path),
                                kind,
                                child.end_byte(),
                            ));
                        }
                    } else {
                        opaque = true;
                    }
                };
                match child.kind() {
                    "let_declaration" | "const_item" | "static_item" | "assignment" => {
                        if let Some(target) = child
                            .child_by_field_name("pattern")
                            .or_else(|| child.child_by_field_name("left"))
                            .or_else(|| child.child_by_field_name("name"))
                        {
                            record(target, SymbolKind::Variable);
                        }
                    }
                    "lexical_declaration" | "variable_declaration" => {
                        let mut cursor = child.walk();
                        for item in child.named_children(&mut cursor) {
                            remaining = remaining.checked_sub(1)?;
                            if let Some(name_node) = item.child_by_field_name("name") {
                                record(
                                    name_node,
                                    if text(child, self.source).trim_start().starts_with("const ") {
                                        SymbolKind::Constant
                                    } else {
                                        SymbolKind::Variable
                                    },
                                );
                            }
                        }
                    }
                    kind if declaration_kind(kind).is_some() => {
                        if let Some(target) = child.child_by_field_name("name") {
                            record(target, declaration_kind(kind)?);
                        }
                    }
                    "if_statement"
                        if self.language == "python"
                            && self.guard_preserves_binding(child, name, &mut remaining) => {}
                    "assignment_expression"
                    | "augmented_assignment_expression"
                    | "update_expression"
                        if !callable
                            && child
                                .child_by_field_name("left")
                                .or_else(|| child.child_by_field_name("argument"))
                                .is_some_and(|target| target.kind() == "identifier") => {}
                    "return_statement" | "return_expression" | "comment" | "line_comment"
                    | "block_comment" | "string" | "pass_statement" | "empty_statement" => {}
                    "import_statement" | "import_from_statement" | "use_declaration" => {
                        // Wildcards can introduce arbitrary names.
                        let spelling = text(child, self.source);
                        if spelling.contains('*')
                            || spelling
                                .split(|c: char| !c.is_alphanumeric() && c != '_')
                                .any(|word| word == name)
                        {
                            opaque = true;
                        }
                    }
                    // Rust lexically scopes nested blocks. In Python and JS a
                    // sibling construct can introduce function-wide bindings.
                    "macro_invocation" | "macro_definition" => opaque = true,
                    _ if self.language != "rust" => opaque = true,
                    _ => {}
                }
            }
            let owner = node.parent();
            if let Some(params) = owner.and_then(|owner| owner.child_by_field_name("parameters")) {
                let mut cursor = params.walk();
                for param in params.named_children(&mut cursor) {
                    remaining = remaining.checked_sub(1)?;
                    let name_node = if param.kind() == "identifier" {
                        Some(param)
                    } else {
                        param
                            .child_by_field_name("name")
                            .or_else(|| param.child_by_field_name("pattern"))
                            .or_else(|| param.named_child(0).filter(|n| n.kind() == "identifier"))
                    };
                    match name_node {
                        Some(n) if n.kind() == "identifier" && text(n, self.source) == name => {
                            candidates.push((
                                syntax_span(n, self.path),
                                SymbolKind::Parameter,
                                n.end_byte(),
                            ))
                        }
                        Some(n) if n.kind() == "identifier" => {}
                        _ => opaque = true,
                    }
                }
            }
            if opaque || candidates.len() > 1 {
                return None;
            }
            if let Some((span, kind, end)) = candidates.pop() {
                if callable && !matches!(kind, SymbolKind::Function | SymbolKind::Class) {
                    return None;
                }
                if !matches!(kind, SymbolKind::Function | SymbolKind::Class)
                    && end > use_node.start_byte()
                {
                    return None;
                }
                let mut symbol = SymbolRef::local(name, kind, self.path, scope);
                symbol.span = Some(span);
                symbol.resolved = true;
                symbol.note = "Unique declaration in an enclosing lexical scope.".into();
                return Some(symbol);
            }
            if owner.is_some_and(|p| declaration_kind(p.kind()).is_some()) {
                scope = scope.rsplit_once("::").map_or("", |(outer, _)| outer);
            }
        }
        None
    }

    pub(super) fn call_target(
        &self,
        node: Syntax<'_>,
        scope: &str,
        spelling: &str,
    ) -> Option<SymbolRef> {
        if self.resolver.language(self.path).is_some() {
            self.resolver.resolve(self.path, scope, spelling)
        } else if self.window.is_some() {
            self.focused_binding(node, scope, spelling, true)
        } else {
            None
        }
    }
}

#[cfg(test)]
thread_local! { static VISITED: std::cell::Cell<usize> = const { std::cell::Cell::new(0) }; }

#[cfg(test)]
mod tests {
    use super::*;
    use tree_sitter::{Parser, Point, Range as SyntaxRange};

    #[test]
    fn unrelated_function_bodies_do_not_increase_semantic_visits() {
        let selected = "def learn(value):\n    return value + 1\n";
        let measure = |extras: usize| {
            let mut source = selected.to_owned();
            for i in 0..extras {
                source.push_str(&format!("def other_{i}():\n    return {i}\n"));
            }
            let snapshot = SourceSnapshot::new("r", "rev", "a.py", &source);
            let syntax = LearningSyntax::parse(source.into(), snapshot).unwrap();
            VISITED.with(|v| v.set(0));
            let file = syntax
                .extract(
                    &SymbolResolver::default(),
                    RangeOptions {
                        first_line: 2,
                        last_line: 2,
                        bytes: None,
                        enclosing_block: false,
                        include_control_flow: false,
                        include_imports: false,
                    },
                )
                .unwrap();
            assert!(file.tokens.iter().all(|t| t.span.start_line == 2));
            assert!(
                file.blocks
                    .iter()
                    .all(|b| b.name == "learn" || b.kind == BlockKind::Module)
            );
            assert!(file.control_flow.is_empty());
            VISITED.with(|v| v.get())
        };
        assert_eq!(measure(1), measure(5_000));
    }

    // An included range preserves byte offsets even when its omitted parents
    // change the meaning of a statement. Exercise both contiguous and disjoint
    // selections in all shipping source grammars.
    #[test]
    fn included_ranges_preserve_offsets_but_lose_the_lexical_parent() {
        let fixtures = [
            (
                "f.py",
                "def outside(value):\n    def inner():\n        return (value\n                + 1)\n    return inner()\n",
            ),
            (
                "f.rs",
                "fn outside(value: i32) {\n    let inner = || {\n        consume(value\n            + 1);\n    };\n}\n",
            ),
            (
                "f.js",
                "function outside(value) {\n    function inner() {\n        return (value\n            + 1);\n    }\n}\n",
            ),
            (
                "f.ts",
                "function outside(value: number) {\n    function inner() {\n        return (value\n            + 1);\n    }\n}\n",
            ),
            (
                "f.tsx",
                "function Outside(value: number) {\n    function Inner() {\n        return <p>{value\n            + 1}</p>;\n    }\n}\n",
            ),
        ];
        for (path, source) in fixtures {
            let (_, grammar) = language(path).unwrap();
            let mut parser = Parser::new();
            parser.set_language(&grammar).unwrap();
            let tree = parser.parse(source, None).unwrap();
            let starts = std::iter::once(0)
                .chain(source.match_indices('\n').map(|(i, _)| i + 1))
                .collect::<Vec<_>>();
            let word = source[starts[2]..].find("value").unwrap() + starts[2];
            let range = |r: usize| SyntaxRange {
                start_byte: starts[r],
                end_byte: starts[r + 1],
                start_point: Point::new(r, 0),
                end_point: Point::new(r + 1, 0),
            };
            for included in [vec![range(2)], vec![range(0), range(2)]] {
                parser.set_included_ranges(&included).unwrap();
                let fragment = parser.parse(source, None).unwrap();
                let full = tree
                    .root_node()
                    .descendant_for_byte_range(word, word + 5)
                    .unwrap();
                let piece = fragment
                    .root_node()
                    .descendant_for_byte_range(word, word + 5)
                    .unwrap();
                assert_eq!(full.byte_range(), piece.byte_range(), "{path}");
                let ancestry = |n: Syntax<'_>| {
                    std::iter::successors(Some(n), |n| n.parent())
                        .filter(|n| {
                            declaration_kind(n.kind()) == Some(SymbolKind::Function)
                                || n.kind() == "closure_expression"
                        })
                        .count()
                };
                assert!(
                    ancestry(piece) < ancestry(full),
                    "{path}: fragment unexpectedly retains both functions"
                );
            }
        }
    }
}
