// SPDX-License-Identifier: MPL-2.0
//! Bounded projections from the existing parse tree. No second parse or graph.
use super::*;
use glyphibe_parser::span;

mod expression;
use expression::{assignment, function, unwrap};

fn declaration(node: SyntaxNode<'_>) -> bool {
    function(node.kind())
        || matches!(
            node.kind(),
            "class_definition"
                | "class_declaration"
                | "interface_declaration"
                | "struct_item"
                | "enum_item"
                | "trait_item"
                | "impl_item"
                | "type_item"
                | "type_alias_declaration"
                | "enum_declaration"
        )
}

fn relation(node: SyntaxNode<'_>) -> Option<Part> {
    Some(match node.kind() {
        "import_statement" | "import_from_statement" | "use_declaration" | "mod_item" => {
            Part::Import
        }
        "export_statement" if node.child_by_field_name("declaration").is_none() => Part::Export,
        "for_statement" | "for_expression" | "for_in_statement" | "while_statement"
        | "while_expression" | "loop_expression" | "do_statement" => Part::Loop,
        "if_statement" | "if_expression" | "elif_clause" | "else_clause" | "switch_statement"
        | "match_expression" | "match_statement" | "try_statement" | "except_clause"
        | "catch_clause" | "finally_clause" | "with_statement" => Part::Branch,
        "return_statement" | "return_expression" => Part::Output,
        "break_statement"
        | "continue_statement"
        | "break_expression"
        | "continue_expression"
        | "throw_statement"
        | "raise_statement"
        | "expression_statement"
        | "expression_list"
        | "comment"
        | "line_comment"
        | "block_comment" => Part::Step,
        _ if declaration(node) => Part::Definition,
        _ if assignment(node.kind())
            && !node.child_by_field_name("value").is_some_and(declaration) =>
        {
            Part::Step
        }
        _ => return None,
    })
}

impl Reader<'_> {
    fn raw(&self, node: SyntaxNode<'_>) -> &str {
        self.source.get(node.byte_range()).unwrap_or("")
    }

    fn text(&self, node: SyntaxNode<'_>) -> String {
        clip(self.raw(node), 84)
    }

    fn part(&mut self, kind: Part, node: SyntaxNode<'_>, detail: impl Into<String>) {
        self.add(
            kind,
            self.text(node),
            detail,
            span(node, &self.file.snapshot.path),
        );
    }

    fn visible(&self, node: SyntaxNode<'_>) -> bool {
        self.file.snapshot.complete
            || self.file.snapshot.observed_ranges.iter().any(|r| {
                r.start_line <= node.start_position().row + 1
                    && r.end_line > node.end_position().row
            })
    }

    pub(super) fn outline(&mut self, root: SyntaxNode<'_>) -> String {
        self.concepts.push("module");
        let map = self.anchor.scale == Scale::Architecture;
        let mut imports = 0;
        let mut cursor = root.walk();
        for outer in root.named_children(&mut cursor).take(4097) {
            if self.doc.parts.len() >= PART_LIMIT {
                self.doc.truncated = true;
                break;
            }
            if outer.has_error() || !self.visible(outer) {
                continue;
            }
            let node = outer
                .child_by_field_name("declaration")
                .or_else(|| outer.child_by_field_name("definition"))
                .unwrap_or(outer);
            if relation(node) == Some(Part::Import)
                || (outer.kind() == "export_statement"
                    && outer.child_by_field_name("source").is_some())
            {
                imports += 1;
                self.part(Part::Import, outer, self.t("Module reference", "模块引用"));
                continue;
            }
            if map {
                continue;
            }
            let public = outer.kind() == "export_statement"
                || node
                    .named_child(0)
                    .is_some_and(|n| n.kind() == "visibility_modifier");
            if declaration(node)
                || outer.kind() == "export_statement"
                || matches!(
                    node.kind(),
                    "lexical_declaration" | "variable_declaration" | "const_item" | "static_item"
                )
            {
                let name = node
                    .child_by_field_name("name")
                    .or_else(|| node.named_child(0)?.child_by_field_name("name"));
                let target = name.unwrap_or(node);
                let label = if declaration(node) {
                    self.declaration_label(node)
                } else if public {
                    self.t("Export", "导出")
                } else {
                    self.t("Declaration", "声明")
                };
                self.part(
                    if public {
                        Part::Export
                    } else {
                        Part::Definition
                    },
                    target,
                    label,
                );
            }
        }
        if root.named_child_count() > 4097 {
            self.doc.truncated = true;
        }
        if imports > 0 {
            self.concepts.push("dependency");
        }
        if map {
            self.warn(
                "An import alone cannot tell you who uses this file.",
                "仅凭导入语句无法确定反向依赖，也就是谁在使用这个文件。",
            );
            let first = self.doc.parts.iter().find(|part| part.kind == Part::Import);
            match self.depth {
                1 => if let Some(part)=first {
                    let reference=&part.text;
                    say!(self,"Start with {reference}. This tells you which module to check for the code used here.", "先看 {reference}。这条引用指向了需要继续查阅的模块。")
                } else {self.t("No explicit module reference is visible here. Other files may still use this file.", "这里没有看到明确的模块引用。其他文件仍可能使用这里的代码。").into()},
                2 => self.t("An import names a module used here. A re-export makes another module’s names available through this one.", "导入语句指明这里引用的模块。再导出让外部通过当前模块使用其他模块的名称。").into(),
                3 => self.t("An outgoing reference starts here. Finding files that use this one requires checking the reverse direction.", "向外的引用从当前文件出发。要找到使用当前文件的代码，还需查看反方向的关系。").into(),
                _ => self.t("A change to an exported name may affect importers. Grouping files by links alone cannot establish business boundaries.", "更改导出的名称可能影响导入方。仅凭文件间的联系无法确定业务边界。").into(),
            }
        } else {
            let exported = self.doc.parts.iter().filter(|p| p.kind == Part::Export);
            let internal = self.doc.parts.iter().filter(|p| p.kind == Part::Definition);
            let visible_exports = exported.clone().count();
            let declarations = internal.clone().count();
            let ordered = exported.chain(internal);
            let entry = ordered.clone().next();
            match self.depth {
                1 => if let Some(p) = entry {
                    let name = &p.text;
                    let names=ordered.take(3).map(|p|p.text.as_str()).collect::<Vec<_>>().join(", ");
                    let line=p.span.start_line;
                    say!(self, "This file declares or exports {names}. Start with {name} on line {line}.", "这个文件声明或导出了 {names}。先看第 {line} 行的 {name}。")
                } else {
                    self.t("Select a line to see what it does. The visible outline has no named entry.", "当前目录中没有可确认的具名入口。选择一行查看它做了什么。").into()
                },
                2 => say!(self,"The visible outline has {visible_exports} entries with explicit export or visibility syntax, {declarations} other declarations and {imports} module references.", "当前大纲中，{visible_exports} 项显式标注了导出或可见性，另有 {declarations} 项声明和 {imports} 处模块引用。"),
                3 => say!(self, "Trace the names in these {imports} module references to their use inside the declarations.", "从这 {imports} 处模块引用出发，查看这些名称在各项声明中的使用位置。"),
                _ => self.t("Before moving a declaration, check which names it exposes and which imports it needs. Visibility rules depend on the language.", "移动声明前，先核对它向外提供的名称和内部需要的导入。不同语言的可见性规则不同。").into(),
            }
        }
    }

    pub(super) fn word(&mut self, root: SyntaxNode<'_>) -> String {
        let Some(token) = self.token else {
            return self
                .t(
                    "There is no confirmed token here.",
                    "这里没有可确认的代码词。",
                )
                .into();
        };
        let s = &token.span;
        let mut current = root.descendant_for_byte_range(s.start_byte, s.end_byte);
        let mut context = None;
        for _ in 0..96 {
            let Some(node) = current else { break };
            if relation(node).is_some()
                || matches!(
                    node.kind(),
                    "call" | "call_expression" | "reference_expression" | "await_expression"
                )
            {
                context = Some(unwrap(node));
                break;
            }
            current = node.parent();
        }
        let mut usage = String::new();
        if let Some(node) = context.filter(|n| !n.has_error() && self.visible(*n)) {
            usage = self.describe(node);
            let target = focus(node);
            self.part(Part::Context, target, usage.clone());
        }
        self.lexeme(token, &usage)
    }

    pub(super) fn passages(&mut self, root: SyntaxNode<'_>) -> String {
        let a = self.anchor;
        let block_mode = a.scale == Scale::Block;
        let start = a.primary.start_byte;
        let end = a.primary.end_byte;
        let mut stack = vec![root];
        let mut visited = 0;
        let mut actions = Vec::new();
        let mut first = None;
        // Seek to the range before visiting children. Never scan earlier
        // function bodies just to explain a line near the end of a file.
        while let Some(original) = stack.pop() {
            visited += 1;
            if visited > 2048 || self.doc.parts.len() >= PART_LIMIT {
                self.doc.truncated = true;
                break;
            }
            let node = unwrap(original);
            let kind = relation(node).or_else(|| relation(original));
            let is_definition = kind == Some(Part::Definition);
            let head = focus(node);
            let has_header = matches!(kind, Some(Part::Branch | Part::Loop | Part::Definition));
            let within = if has_header {
                node.start_byte() >= start
                    || (head.start_byte() < end && head.end_byte() > start && head != node)
            } else {
                true
            };
            let mut descend = kind.is_none() || has_header;
            if let Some(mut part) = kind
                && within
                && self.visible(head)
                && !head.has_error()
            {
                if block_mode && is_definition && node.start_byte() > start {
                    // Nested callable bodies do not return from the selected one.
                    descend = false;
                }
                let detail = self.describe(node);
                let mut selected = head;
                if part == Part::Output
                    && let Some(v) = node.named_child(0)
                {
                    selected = v;
                }
                if is_definition && descend {
                    self.inputs(node);
                }
                if !is_definition || !block_mode || !descend {
                    if !block_mode
                        && start != end
                        && a.primary.start_line != a.primary.end_line
                        && part == Part::Definition
                    {
                        part = Part::Step;
                    }
                    self.part(part, selected, detail.clone());
                }
                if !is_definition && (!block_mode || descend || !has_header) {
                    self.effects(head, block_mode);
                }
                if first.is_none() {
                    first = Some(node);
                }
                actions.push(detail);
            }
            if !descend {
                continue;
            }
            if let Some(body) = node.child_by_field_name("body")
                && is_definition
                && !body.has_error()
                && self.visible(body)
                && let Some(tail) = self.tail(node, body)
                && tail.start_byte() < end
                && tail.end_byte() > start
            {
                let value = self.text(tail);
                let detail = say!(
                    self,
                    "The result comes from {value}.",
                    "由 {value} 提供结果。"
                );
                self.part(Part::Output, tail, detail.clone());
                if !block_mode && actions.is_empty() {
                    first = Some(tail);
                    actions.push(detail);
                    self.effects(tail, false);
                }
            }
            let base = stack.len();
            let mut cursor = node.walk();
            if cursor.goto_first_child_for_byte(start).is_some() {
                loop {
                    let child = cursor.node();
                    if child.start_byte() >= end {
                        break;
                    }
                    if child.is_named() && !child.is_missing() {
                        if stack.len() >= 2048 {
                            self.doc.truncated = true;
                            break;
                        }
                        stack.push(child);
                    }
                    if !cursor.goto_next_sibling() {
                        break;
                    }
                }
            }
            stack[base..].reverse();
        }
        self.doc.parts.sort_by_key(|p| p.span.start_byte);
        if block_mode && let Some(b) = self.block {
            return self.mechanism(b, &actions);
        }
        if actions.is_empty() {
            return self
                .t(
                    "No complete operation was identified here. Check adjacent lines for context.",
                    "当前行未找到完整操作，可结合相邻行阅读。",
                )
                .into();
        }
        let first = first.expect("a recorded action has a syntax node");
        let count = actions.len();
        match self.depth {
            1 if count > 1 => {
                let first = &actions[0];
                say!(
                    self,
                    "{first} The {count} passages below follow source order.",
                    "{first} 下面按源码顺序解读这 {count} 处操作。"
                )
            }
            1 => actions.remove(0),
            2 => self.syntax(first),
            3 => self.dataflow(first),
            _ => self.tradeoff(first),
        }
    }

    fn tail<'a>(&self, node: SyntaxNode<'a>, body: SyntaxNode<'a>) -> Option<SyntaxNode<'a>> {
        if node.kind() == "arrow_function" && body.kind() != "statement_block" {
            return Some(body);
        }
        if self.file.language != "rust" || !function(node.kind()) {
            return None;
        }
        let last = body.named_child((body.named_child_count().checked_sub(1)?) as u32)?;
        (!matches!(
            last.kind(),
            "return_expression"
                | "expression_statement"
                | "let_declaration"
                | "line_comment"
                | "block_comment"
        ) && !last.kind().ends_with("_item"))
        .then_some(last)
    }

    fn inputs(&mut self, node: SyntaxNode<'_>) {
        if let Some(params) = node.child_by_field_name("parameters") {
            let mut cursor = params.walk();
            for param in params.named_children(&mut cursor).take(32) {
                if !param.is_extra() {
                    self.part(Part::Input, param, self.t("Parameter", "参数"));
                }
            }
            if params.named_child_count() > 32 {
                self.doc.truncated = true;
            }
        } else if let Some(param) = node.child_by_field_name("parameter") {
            self.part(Part::Input, param, self.t("Parameter", "参数"));
        }
    }

    fn mechanism(&mut self, b: &LearningBlock, actions: &[String]) -> String {
        let label = self.block_label(b.kind);
        let name = clip(&b.name, 84);
        let values = |kind| {
            self.doc
                .parts
                .iter()
                .filter(|p| p.kind == kind)
                .take(4)
                .map(|p| p.text.as_str())
                .collect::<Vec<_>>()
                .join(", ")
        };
        let inputs = values(Part::Input);
        let outputs = values(Part::Output);
        let calls = values(Part::Call);
        let branches = self
            .doc
            .parts
            .iter()
            .filter(|p| matches!(p.kind, Part::Branch | Part::Loop))
            .count();
        let head = actions.first().map_or("", String::as_str);
        let condition = self
            .doc
            .parts
            .iter()
            .find(|p| p.kind == Part::Branch)
            .map(|p| p.text.as_str());
        let summary = match self.depth {
            1 if !outputs.is_empty() => {
                let args = if inputs.is_empty() { String::new() } else { format!("({inputs})") };
                if let Some(test) = condition {
                    say!(self, "The {label} {name}{args} checks {test}. Possible return expressions include {outputs}.", "{label} {name}{args} 会检查 {test}。可见的返回表达式包括 {outputs}。")
                } else {
                    say!(self, "The {label} {name}{args} can return {outputs}.", "{label} {name}{args} 可能返回 {outputs}。")
                }
            }
            1 if !calls.is_empty() => say!(self, "The {label} {name} includes calls to {calls}.", "此{label} {name} 中包含对 {calls} 的调用。"),
            1 => say!(self, "{label} {name} · {head}", "{label} {name} · {head}"),
            2 => say!(self, "In this {label}, indentation or braces group the statements. There are {branches} branch or loop headers in view.", "此{label}通过缩进或花括号组织语句。可见 {branches} 处分支或循环结构。"),
            3 if !calls.is_empty() => say!(self, "Follow the arguments into {calls}. The result may depend on which conditions hold.", "沿实参查看对 {calls} 的调用。结果可能取决于哪些条件成立。"),
            3 if branches == 0 => self.t("Follow values from inputs to the visible statements and exits. Calls may still alter the result.",
                       "从输入沿可见语句追踪到出口。调用仍可能改变结果。").into(),
            3 => say!(self, "Follow the possible paths through {branches} branch or loop headers. A return can end a path early.", "沿这 {branches} 处分支或循环查看可能的路径。返回语句可能提前结束其中一条路径。"),
            _ if !inputs.is_empty() || !outputs.is_empty() => self.t("Changing a parameter or result may affect callers. Compare each return path with what callers expect.",
                           "更改参数或返回值可能影响调用方。可逐条对照各个返回路径与调用方的预期。").into(),
            _ => self.t("Extracting a block can narrow its scope but may require passing in more values. Check dependencies before moving it.",
                         "提取代码块可以缩小作用域，也可能需要额外传入数据。移动前请先核对依赖关系。").into(),
        };
        if branches > 0 {
            self.warn(
                "These are possible paths in source order. No execution was recorded.",
                "这里按源码顺序列出可能的路径，未记录实际执行过程。",
            );
        }
        summary
    }
}

fn focus(node: SyntaxNode<'_>) -> SyntaxNode<'_> {
    if declaration(node) {
        return node.child_by_field_name("name").unwrap_or(node);
    }
    if matches!(relation(node), Some(Part::Loop | Part::Branch)) {
        return node
            .child_by_field_name("condition")
            .or_else(|| node.child_by_field_name("value"))
            .or_else(|| node.child_by_field_name("right"))
            .or_else(|| node.child(0))
            .unwrap_or(node);
    }
    node
}
