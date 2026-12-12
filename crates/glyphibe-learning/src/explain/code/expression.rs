// SPDX-License-Identifier: MPL-2.0
use super::*;

pub(super) fn function(kind: &str) -> bool {
    matches!(
        kind,
        "function_definition"
            | "function_item"
            | "function_declaration"
            | "method_definition"
            | "generator_function_declaration"
            | "function_expression"
            | "arrow_function"
            | "closure_expression"
            | "lambda"
    )
}

pub(super) fn assignment(kind: &str) -> bool {
    matches!(
        kind,
        "assignment"
            | "augmented_assignment"
            | "augmented_assignment_expression"
            | "assignment_expression"
            | "compound_assignment_expr"
            | "variable_declarator"
            | "let_declaration"
            | "static_item"
            | "const_item"
            | "named_expression"
    )
}

pub(super) fn unwrap(node: SyntaxNode<'_>) -> SyntaxNode<'_> {
    if node.kind() == "expression_statement" {
        node.named_child(0).unwrap_or(node)
    } else {
        node
    }
}

pub(super) fn operation(node: SyntaxNode<'_>) -> Option<SyntaxNode<'_>> {
    node.child_by_field_name("operator").or_else(|| {
        let mut cursor = node.walk();
        node.children(&mut cursor).take(16).find(|n| {
            !n.is_named()
                && matches!(
                    n.kind(),
                    "=" | ":="
                        | "+="
                        | "-="
                        | "*="
                        | "/="
                        | "%="
                        | "**="
                        | "//="
                        | "&&="
                        | "||="
                        | "??="
                        | "+"
                        | "-"
                        | "*"
                        | "/"
                        | "%"
                        | "**"
                        | "//"
                        | "==="
                        | "!=="
                        | "=="
                        | "!="
                        | ">"
                        | ">="
                        | "<="
                        | "<"
                        | "&&"
                        | "||"
                        | "and"
                        | "or"
                        | "in"
                        | "is"
                        | "??"
                )
        })
    })
}

fn operands(node: SyntaxNode<'_>) -> (Option<SyntaxNode<'_>>, Option<SyntaxNode<'_>>) {
    (
        node.child_by_field_name("left")
            .or_else(|| node.child_by_field_name("pattern"))
            .or_else(|| node.child_by_field_name("name")),
        node.child_by_field_name("right")
            .or_else(|| node.child_by_field_name("value")),
    )
}

impl Reader<'_> {
    pub(super) fn declaration_label(&self, node: SyntaxNode<'_>) -> &'static str {
        match node.kind() {
            "class_definition" | "class_declaration" => self.t("class", "类"),
            "method_definition" => self.t("method", "方法"),
            "interface_declaration" | "trait_item" => self.t("interface", "接口"),
            "impl_item" => self.t("implementation", "实现"),
            "struct_item" => self.t("structure", "结构体"),
            "enum_item" | "enum_declaration" => self.t("enumeration", "枚举"),
            "type_item" | "type_alias_declaration" => self.t("type alias", "类型别名"),
            _ => self.t("function", "函数"),
        }
    }

    fn expression(&mut self, node: SyntaxNode<'_>) -> String {
        let node = if node.kind() == "parenthesized_expression" {
            node.named_child(0).unwrap_or(node)
        } else {
            node
        };
        let (Some(left), Some(right)) = operands(node) else {
            return self.text(node);
        };
        let l = self.text(left);
        let r = self.text(right);
        let op = operation(node).map(|n| n.kind()).unwrap_or_default();
        self.operation_limit(op);
        match op {
            "*" if self.file.language == "python" => {
                self.warn(
                    "Python * can multiply numbers, repeat a sequence, or call a custom method.",
                    "Python 的 * 也可能重复序列或调用自定义方法。",
                );
                say!(
                    self,
                    "the product of {l} and {r} for numeric inputs",
                    "{l} 与 {r} 的乘积（按数值运算理解）"
                )
            }
            "*" if self.file.language == "rust" => {
                say!(self, "the result of {l} * {r}", "{l} * {r} 的结果")
            }
            "==" | "===" | "!=" | "!==" | "<" | "<=" | ">" | ">=" => say!(
                self,
                "the comparison {l} {op} {r}",
                "比较 {l} {op} {r} 的结果"
            ),
            "*" => say!(self, "the product of {l} and {r}", "{l} 与 {r} 的乘积"),
            "-" => say!(self, "the difference {l} − {r}", "{l} 减去 {r} 的结果"),
            "/" => say!(
                self,
                "the result of {l} / {r} under the operand types’ division rules",
                "按操作数类型的规则计算 {l} / {r} 的结果"
            ),
            "+" => say!(
                self,
                "the result of applying + to {l} and {r}",
                "对 {l} 和 {r} 应用 + 的结果"
            ),
            "&&" | "and" => say!(
                self,
                "{l} and, if truthy, {r}",
                "先判断 {l}，为真时再求 {r}"
            ),
            "||" | "or" => say!(self, "{l} or, if falsy, {r}", "先判断 {l}，为假时再求 {r}"),
            _ => self.text(node),
        }
    }

    pub(super) fn describe(&mut self, node: SyntaxNode<'_>) -> String {
        let kind = node.kind();
        let name = node
            .child_by_field_name("name")
            .map(|n| self.text(n))
            .unwrap_or_default();
        let body = self.text(node);
        match kind {
            k if assignment(k) => {
                let (target, rhs) = operands(node);
                let Some(target) = target else {
                    return self
                        .t("This declares a binding.", "这里声明了一个名称。")
                        .into();
                };
                let left = self.text(target);
                let Some(rhs) = rhs else {
                    return say!(
                        self,
                        "Declares {left} with no initial value here.",
                        "这里声明了 {left}，没有给出初始值。"
                    );
                };
                let right = self.expression(rhs);
                let op = operation(node).map(|n| n.kind()).unwrap_or("=");
                if op != "=" && op != ":=" {
                    self.concepts.extend(["compound-assignment", "data-flow"]);
                    self.operation_limit(op);
                    return match op {
                        "+=" => say!(
                            self,
                            "Combine {left} with {right} using += to update {left}.",
                            "计算 {right}，再用 += 更新 {left}。"
                        ),
                        "&&=" | "||=" | "??=" => say!(
                            self,
                            "The current value of {left} determines whether {op} evaluates {right} and writes it back.",
                            "{op} 会根据 {left} 的当前值决定是否求出 {right} 并写回。"
                        ),
                        "-=" => say!(
                            self,
                            "Subtract {right} from {left} and update it.",
                            "从 {left} 中减去 {right}，更新 {left}。"
                        ),
                        _ => say!(
                            self,
                            "Use {op} to update {left} with {right}.",
                            "通过 {op} 用 {right} 更新 {left}。"
                        ),
                    };
                }
                self.concepts.extend(["assignment", "data-flow"]);
                if self.file.language == "rust" && rhs.kind() == "reference_expression" {
                    self.concepts.insert(0, "borrow");
                    return say!(
                        self,
                        "Bind {left} to the reference {right}. The borrow itself does not transfer ownership.",
                        "让 {left} 指向引用 {right}。这次借用本身不会转移所有权。"
                    );
                }
                if matches!(rhs.kind(), "call" | "call_expression") {
                    return say!(
                        self,
                        "Store the result of calling {right} in {left}.",
                        "调用 {right}，把结果赋给 {left}。"
                    );
                }
                if matches!(rhs.kind(), "await" | "await_expression") {
                    self.concepts.insert(0, "async");
                    return say!(
                        self,
                        "Wait for {right} and bind its result to {left}.",
                        "等待 {right} 完成，把结果赋给 {left}。"
                    );
                }
                say!(
                    self,
                    "Assign {right} to {left}.",
                    "把 {right} 赋给 {left}。"
                )
            }
            "update_expression" => {
                let target = node
                    .child_by_field_name("argument")
                    .map(|n| self.text(n))
                    .unwrap_or(body);
                if operation(node).is_some_and(|op| op.kind() == "++") {
                    say!(self, "Increase {target} by one.", "让 {target} 增加 1。")
                } else {
                    say!(self, "Decrease {target} by one.", "让 {target} 减少 1。")
                }
            }
            "return_statement" | "return_expression" => {
                self.concepts.push("return");
                if let Some(value) = node.named_child(0).filter(|n| !n.is_extra()) {
                    let value = self.expression(value);
                    say!(
                        self,
                        "Return {value} to the caller.",
                        "将 {value} 返回给调用方。"
                    )
                } else {
                    self.t(
                        "Exit without specifying a result.",
                        "退出当前函数，没有指定返回表达式。",
                    )
                    .into()
                }
            }
            "call" | "call_expression" | "new_expression" => {
                self.concepts.push("call-chain");
                let target = node
                    .child_by_field_name("function")
                    .or_else(|| node.child_by_field_name("constructor"))
                    .map(|n| self.text(n))
                    .unwrap_or(body);
                let args = node
                    .child_by_field_name("arguments")
                    .map(|n| self.text(n))
                    .unwrap_or_default();
                say!(
                    self,
                    "Call {target} with arguments {args}.",
                    "调用 {target}，传入的参数为 {args}。"
                )
            }
            "if_statement" | "if_expression" | "elif_clause" => {
                self.concepts.push("condition");
                let cond = self.text(focus(node));
                say!(
                    self,
                    "If {cond} holds, take this branch.",
                    "当 {cond} 成立时，进入这个分支。"
                )
            }
            "match_expression" | "match_statement" | "switch_statement" => {
                self.concepts.push("branching");
                let cond = self.text(focus(node));
                say!(
                    self,
                    "Select a branch by matching {cond}.",
                    "根据 {cond} 的匹配结果选择分支。"
                )
            }
            "else_clause" => self
                .t("This is the alternative branch.", "这里是备选分支。")
                .into(),
            "for_statement" | "for_expression" | "for_in_statement" => {
                self.concepts.push("iteration");
                if let (Some(item), Some(values)) = (
                    node.child_by_field_name("left")
                        .or_else(|| node.child_by_field_name("pattern")),
                    node.child_by_field_name("right")
                        .or_else(|| node.child_by_field_name("value")),
                ) {
                    let item = self.text(item);
                    let values = self.text(values);
                    return say!(
                        self,
                        "Loop over {values} using {item} as the loop target.",
                        "遍历 {values}，用 {item} 接收每轮的值。"
                    );
                }
                self.t(
                    "The loop header controls when the body repeats.",
                    "循环头控制何时重复执行循环体。",
                )
                .into()
            }
            "while_statement" | "while_expression" | "do_statement" => {
                self.concepts.push("loop");
                let cond = self.text(focus(node));
                say!(
                    self,
                    "Repeat while {cond} holds.",
                    "当 {cond} 成立时重复执行。"
                )
            }
            "loop_expression" => self
                .t(
                    "Repeat until control leaves the loop.",
                    "重复执行，直到控制离开循环。",
                )
                .into(),
            "break_statement" | "break_expression" => self
                .t(
                    "Leave the targeted loop or block.",
                    "离开对应的循环或代码块。",
                )
                .into(),
            "continue_statement" | "continue_expression" => self
                .t(
                    "Skip to the next iteration.",
                    "跳过本轮余下步骤，继续下一轮。",
                )
                .into(),
            "try_statement" => self
                .t(
                    "Run this protected block with exception handling.",
                    "此代码块中的异常可转交对应的处理逻辑。",
                )
                .into(),
            "throw_statement" | "raise_statement" => say!(
                self,
                "Raise an exception with {body}.",
                "通过 {body} 抛出异常。"
            ),
            "catch_clause" | "except_clause" => self
                .t(
                    "Handle a matching exception here.",
                    "在这里处理匹配的异常。",
                )
                .into(),
            "finally_clause" => self
                .t(
                    "Run cleanup when leaving the protected block.",
                    "离开受保护的代码块时执行清理步骤。",
                )
                .into(),
            "with_statement" => self
                .t(
                    "Use the context manager around this block.",
                    "通过上下文管理器管理这个代码块。",
                )
                .into(),
            "await" | "await_expression" => say!(
                self,
                "Wait for the asynchronous result of {body}.",
                "等待 {body} 的异步结果。"
            ),
            "reference_expression" => say!(
                self,
                "Borrow through {body} without taking ownership.",
                "通过 {body} 借用值，无需取得所有权。"
            ),
            "import_statement" | "import_from_statement" | "use_declaration" => {
                self.concepts.push("import");
                say!(
                    self,
                    "Refer to another module or its names through {body}.",
                    "通过 {body} 引用其他模块或其中的名称。"
                )
            }
            "export_statement" => say!(
                self,
                "Expose names to other modules with {body}.",
                "通过 {body} 向其他模块提供名称。"
            ),
            "comment" | "line_comment" | "block_comment" => self
                .t(
                    "A comment adds context for the reader.",
                    "注释为读者补充上下文。",
                )
                .into(),
            _ if declaration(node) => {
                let label = self.declaration_label(node);
                let name = if name.is_empty() {
                    node.parent()
                        .and_then(|p| {
                            p.child_by_field_name("name")
                                .or_else(|| p.child_by_field_name("left"))
                        })
                        .map(|n| self.text(n))
                        .unwrap_or_default()
                } else {
                    name
                };
                let params = node
                    .child_by_field_name("parameters")
                    .map(|n| self.text(n))
                    .unwrap_or_default();
                say!(
                    self,
                    "Define the {label} {name}{params}.",
                    "这里定义了{label} {name}{params}。"
                )
            }
            "comparison_operator" => say!(
                self,
                "Compare the operands in {body}.",
                "比较 {body} 中的值。"
            ),
            _ => {
                let value = self.expression(node);
                say!(self, "Evaluate {value}.", "求出 {value} 的结果。")
            }
        }
    }

    /// Trace syntax in the selected expression, skipping nested callable bodies,
    /// comments, and type-only positions. Reads are possible uses, not values.
    pub(super) fn effects(&mut self, root: SyntaxNode<'_>, block: bool) {
        let mut stack = vec![root];
        let mut visited = 0;
        while let Some(node) = stack.pop() {
            visited += 1;
            if visited > 256 || self.doc.parts.len() >= PART_LIMIT {
                self.doc.truncated = true;
                break;
            }
            if declaration(node)
                || node.is_extra()
                || matches!(
                    node.kind(),
                    "type_annotation" | "type_identifier" | "type_arguments" | "type_parameters"
                )
                || matches!(
                    node.kind(),
                    "import_statement"
                        | "import_from_statement"
                        | "use_declaration"
                        | "export_statement"
                )
            {
                continue;
            }
            if node.kind() == "update_expression"
                && !block
                && let Some(target) = node.child_by_field_name("argument")
            {
                self.part(Part::ReadWrite, target, "");
                if let Some(op) = operation(node) {
                    self.part(Part::Operator, op, "");
                }
                continue;
            }
            if assignment(node.kind()) {
                let (target, rhs) = operands(node);
                if let Some(target) = target
                    && !block
                {
                    let op = operation(node);
                    let kind = if rhs.is_none() {
                        Part::Definition
                    } else if op.is_some_and(|n| !matches!(n.kind(), "=" | ":=")) {
                        Part::ReadWrite
                    } else {
                        Part::Write
                    };
                    self.part(kind, target, "");
                    if let Some(op) = op {
                        self.part(Part::Operator, op, "");
                    }
                }
                if let Some(rhs) = rhs {
                    stack.push(rhs);
                }
                continue;
            }
            if matches!(node.kind(), "call" | "call_expression" | "new_expression") {
                if let Some(name) = node
                    .child_by_field_name("function")
                    .or_else(|| node.child_by_field_name("constructor"))
                {
                    self.part(Part::Call, name, "");
                }
                if let Some(args) = node.child_by_field_name("arguments") {
                    stack.push(args);
                }
                continue;
            }
            if !block && matches!(node.kind(), "identifier" | "shorthand_property_identifier") {
                // JSX tag identifiers and attribute names are not data reads.
                if !node.parent().is_some_and(|n| {
                    matches!(
                        n.kind(),
                        "jsx_opening_element"
                            | "jsx_closing_element"
                            | "jsx_self_closing_element"
                            | "jsx_attribute"
                    )
                }) {
                    self.part(Part::Read, node, "");
                }
            }
            if !block && let Some(op) = operation(node) {
                self.operation_limit(op.kind());
                self.part(Part::Operator, op, "");
            }
            let mut cursor = node.walk();
            let base = stack.len();
            for item in node.named_children(&mut cursor).take(64) {
                stack.push(item);
            }
            if node.named_child_count() > 64 {
                self.doc.truncated = true;
            }
            stack[base..].reverse();
        }
    }

    pub(super) fn syntax(&self, node: SyntaxNode<'_>) -> String {
        if let Some(op) = operation(node)
            && assignment(node.kind())
        {
            let op = op.kind();
            if op == "=" || op == ":=" {
                return self.t("The left side names the target. The expression on the right supplies the value.",
                              "左边是赋值目标，右边的表达式提供要写入的值。").into();
            }
            return say!(
                self,
                "{op} is a compound assignment. The expression on the right is one operand, even when it contains several operations.",
                "{op} 是复合赋值。右边即使包含多个运算，也作为一个整体参与更新。"
            );
        }
        match relation(node) {
            Some(Part::Output) => self.t("The expression after return specifies the result. A bare return has no explicit value.",
                                         "return 后面的表达式指定返回结果。单独的 return 没有指定值。").into(),
            Some(Part::Branch) => self.t("A branch separates a decision or handler from the block that belongs to it.",
                                         "分支将判断或异常处理条件与对应的代码块组合起来。").into(),
            Some(Part::Loop) => self.t("The loop header controls repetition. The body groups the repeated operations.",
                                       "循环头控制重复条件，循环体包含可能重复执行的操作。").into(),
            Some(Part::Definition) => self.t("The declaration names the object. Its body holds the implementation or members.",
                                             "声明指出对象的名称，主体包含实现或成员。").into(),
            _ => self.t("Read grouped expressions together. One statement can span several physical lines.",
                        "成组的表达式要放在一起读。一条语句可以跨越多行。").into(),
        }
    }

    pub(super) fn dataflow(&self, node: SyntaxNode<'_>) -> String {
        let collect = |test: fn(&Part) -> bool| {
            self.doc
                .parts
                .iter()
                .filter(|p| test(&p.kind))
                .take(6)
                .map(|p| p.text.as_str())
                .collect::<Vec<_>>()
                .join(", ")
        };
        let reads = collect(|k| matches!(k, Part::Read | Part::ReadWrite));
        let writes = collect(|k| matches!(k, Part::Write | Part::ReadWrite));
        let calls = collect(|k| *k == Part::Call);
        if !reads.is_empty() && !writes.is_empty() {
            say!(
                self,
                "Possible inputs include {reads}. The result may update {writes}.",
                "可能读取 {reads}，计算结果可能写入 {writes}。"
            )
        } else if !calls.is_empty() {
            say!(
                self,
                "Arguments flow into {calls}. The call alone cannot establish its result or side effects.",
                "实参传入 {calls}。仅凭调用位置无法确定返回结果和副作用。"
            )
        } else if relation(node) == Some(Part::Output) {
            self.t("A return ends this path through the function. A different branch may return a different result.",
                   "返回会结束当前函数中的这条路径。其他分支可能给出不同结果。").into()
        } else if !writes.is_empty() {
            say!(
                self,
                "Later reads of {writes} may depend on the value assigned here.",
                "后续读取 {writes} 时，可能用到这里写入的值。"
            )
        } else {
            self.t("The enclosing block determines when this operation is reached. Check its branches and loops.",
                   "所在代码块决定何时走到这里，可以查看其中的分支和循环。").into()
        }
    }

    pub(super) fn tradeoff(&self, node: SyntaxNode<'_>) -> String {
        if assignment(node.kind()) {
            return self.t("Naming an intermediate value can clarify a calculation. When splitting an update, preserve evaluation order and avoid evaluating the target twice.",
                          "为中间结果命名能让计算步骤更清楚。拆开更新操作时，要保留求值顺序，避免对目标求值两次。").into();
        }
        match relation(node) {
            Some(Part::Output) => self.t("Returning early can reduce nesting. Check every exit if callers expect a consistent result.",
                                         "提前返回可以减少嵌套。如果调用方需要一致的结果，请核对每个出口。").into(),
            Some(Part::Branch | Part::Loop) => self.t("Moving this decision may change which operations run and how many times. Check side effects before rearranging it.",
                                                      "移动判断条件可能改变哪些操作会执行，以及执行多少次。调整前请检查副作用。").into(),
            _ => self.t("Changing a name or a call can affect other code that depends on it. Check definitions and callers before editing.",
                        "更改名称或调用可能影响依赖它的代码。修改前可以查看定义和调用方。").into(),
        }
    }
}
