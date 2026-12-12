// SPDX-License-Identifier: MPL-2.0
use super::*;

impl Reader<'_> {
    pub(super) fn block_label(&self, kind: BlockKind) -> &'static str {
        match kind {
            BlockKind::Module => self.t("module", "模块"),
            BlockKind::Function => self.t("function", "函数"),
            BlockKind::Method => self.t("method", "方法"),
            BlockKind::Class => self.t("class", "类或类型"),
            BlockKind::Lambda => self.t("lambda", "匿名函数"),
            BlockKind::Closure => self.t("closure", "闭包"),
            BlockKind::Conditional => self.t("conditional block", "条件块"),
            BlockKind::Loop => self.t("loop", "循环"),
            BlockKind::ExceptionHandler => self.t("exception handler", "异常处理"),
            BlockKind::Scope => self.t("scope", "作用域"),
            BlockKind::Table => self.t("table", "配置表"),
            BlockKind::Unknown => self.t("block", "代码块"),
        }
    }

    pub(super) fn operation_limit(&mut self, op: &str) {
        if !matches!(op, "+" | "+=") {
            return;
        }
        match self.file.language.as_str() {
            "javascript" | "typescript" | "tsx" =>
                self.warn("In JavaScript, + may add numbers or concatenate strings. The runtime types are unknown.",
                          "JavaScript 的 + 可以做数值加法，也可以拼接字符串。这里无法确定运行时类型。"),
            "python" if op == "+=" =>
                self.warn("Python += may modify an object in place or use a special method. The operand types determine what happens.",
                          "Python 的 += 可能原地修改对象，也可能调用特殊方法，取决于操作数类型。"),
            "python" =>
                self.warn("Python + depends on the operand types, which may define their own operation.",
                          "Python 的 + 取决于操作数类型，类型也可以自定义这种运算。"),
            "rust" =>
                self.warn("The applicable Rust trait implementation depends on the types. No type checking was performed.",
                          "Rust 使用哪种运算实现取决于操作数类型。这里没有进行类型检查。"),
            _ => {}
        }
    }

    pub(super) fn lexeme(&mut self, tok: &LearningToken, usage: &str) -> String {
        use TokenRole::*;
        let word = tok.text.as_str();
        let role = tok.role;
        if self.file.language == "rust"
            && word == "&"
            && matches!(
                tok.parent_kind.as_str(),
                "reference_expression" | "reference_type"
            )
        {
            self.concepts.insert(0, "borrow");
        }
        let resolved = tok
            .symbol
            .as_ref()
            .filter(|s| s.resolved)
            .and_then(|s| s.span.as_ref());
        if tok.is_reference
            && resolved.is_none()
            && matches!(
                role,
                Identifier | LocalVariable | FunctionName | MethodName | Member
            )
        {
            self.warn(
                "No unique definition was confirmed in the available scope.",
                "在可见作用域中未能确认唯一的定义。",
            );
        }
        if matches!(role, Keyword | Operator) {
            self.operation_limit(word);
            self.doc.example = example(&self.file.language, word).map(str::to_owned);
        }
        let definition = match role {
            Keyword | Operator => self.keyword(word, &tok.parent_kind),
            Parameter => self.t(
                "A parameter names an input to this function.",
                "参数表示这个函数接收的一项输入。",
            ),
            FunctionName | MethodName if tok.is_declaration => self.t(
                "This names a function that callers can refer to.",
                "这里给函数命名，其他代码可以通过这个名称引用它。",
            ),
            FunctionName | MethodName => self.t(
                "This is the name used for a call.",
                "这是调用时使用的函数或方法名。",
            ),
            LocalVariable | Identifier if tok.is_declaration => self.t(
                "This introduces a name for a value in the current scope.",
                "这里在当前作用域内为一个值命名。",
            ),
            Identifier | LocalVariable
                if tok.symbol.as_ref().is_some_and(|s| {
                    s.resolved && s.kind == glyphibe_core::SymbolKind::Parameter
                }) =>
            {
                self.t(
                    "This refers to a parameter, an input received by the function.",
                    "这里引用了函数的参数，也就是函数接收的输入。",
                )
            }
            Identifier | LocalVariable => self.t(
                "This name refers to a value or object in the current scope.",
                "这里通过名称引用当前作用域中的值或对象。",
            ),
            TypeIdentifier => self.t(
                "This names a type, which describes allowed values or operations.",
                "这是一个类型名。类型描述允许的值或操作。",
            ),
            Member => self.t(
                "This is part of an access to an object or module member.",
                "这是访问对象或模块成员的表达式的一部分。",
            ),
            ImportName => self.t(
                "This name participates in an import from another module.",
                "这个名称用于从其他模块导入内容。",
            ),
            NumberLiteral => self.t(
                "A number written directly in the source. Its unit is unknown.",
                "这是源码中直接写出的数值，无法据此确认单位。",
            ),
            StringLiteral => self.t(
                "This is part of a text value written in the source.",
                "这段源码构成字符串的一部分。",
            ),
            BooleanLiteral => self.t(
                "This literal represents a truth value.",
                "这个字面量表示真或假。",
            ),
            NullLiteral => self.t(
                "This represents the absence of a value.",
                "这个记号表示没有值。",
            ),
            Comment => self.t(
                "A comment gives readers context.",
                "注释为读者提供背景信息。",
            ),
            Punctuation => self.t(
                "This punctuation separates or groups parts of the code.",
                "这个标点用来分隔或组合代码。",
            ),
            _ => self.t(
                "Its precise role is unclear from this selection.",
                "从当前选区无法确认它的具体作用。",
            ),
        };
        match self.depth {
            1 => definition.to_owned(),
            2 if role == Operator => say!(self, "The operator {word} connects or transforms its operands. {definition}",
                                         "运算符 {word} 用来组合或变换操作数。{definition}"),
            2 if role == Keyword => say!(self, "{word} is a keyword with a specific grammatical role. {definition}",
                                        "{word} 是有特定语法作用的关键字。{definition}"),
            2 if role == Parameter => self.t("A parameter appears in the declaration. The caller supplies an argument for it, or a default may apply.",
                                             "参数写在声明中。调用方为它传入实参，有默认值时也可能使用默认值。").into(),
            2 if tok.is_declaration => self.t("A declaration introduces a name. A reference uses that name within its scope.",
                                              "声明引入名称。引用在这个名称可见的作用域内使用它。").into(),
            2 => say!(self, "{definition} The surrounding expression determines how {word} is used.",
                       "{definition} 周围的表达式决定 {word} 的具体用法。"),
            3 if tok.is_declaration => self.t("The name is bound at this position. A declaration in a narrower scope can hide it.",
                                               "这里是名称的绑定位置。内层作用域中的声明可能遮蔽它。").into(),
            3 if resolved.is_some() => {
                let line = resolved.unwrap().start_line;
                say!(self, "Static scope resolution links {word} to line {line}. Its value may depend on the caller.",
                           "按作用域规则，{word} 指向第 {line} 行。实际值可能取决于调用方。")
            }
            3 if word == "return" => self.t("This return ends the current path. Other branches may return different values, and cleanup can still run.",
                                                "此处的返回会结束当前路径。其他分支可能返回不同结果，退出前仍可能进行清理。").into(),
            3 if role == Operator => self.t("The operands supply the values for the operation. Evaluation order and side effects depend on the language and operator.",
                                             "操作数为运算提供值。求值顺序和副作用取决于语言及运算符。").into(),
            3 if !usage.is_empty() => say!(self, "Read {word} in its surrounding operation. Its runtime effect depends on the enclosing path.",
                                           "结合所在操作阅读 {word}。实际效果取决于经过这里的执行路径。"),
            3 => self.t("The surrounding scope and possible paths determine when this code is reached.", "外围作用域与可能经过的路径决定何时到达这里。").into(),
            _ if word == "return" => self.t("An early return can simplify nesting. Check that each exit still meets the caller's expectations.",
                                             "提前返回可以减少嵌套。请核对每个出口是否仍符合调用方的预期。").into(),
            _ if role == Operator => self.t("Splitting a calculation can clarify intermediate values. Check evaluation order and whether the operation modifies its target.",
                                             "拆分计算能让中间值更清楚。需要核对求值顺序，以及运算是否会修改目标。").into(),
            _ if tok.is_declaration || tok.is_reference => self.t("Renaming this requires checking its references. A matching spelling alone cannot identify affected code.",
                                                                  "重命名前应先检查引用。仅凭拼写相同无法确定受影响的代码。").into(),
            _ => self.t("Changing this can affect the surrounding expression. Compare the paths that depend on it before editing.",
                        "修改这里可能改变外围表达式。可以先对照依赖它的不同路径。").into(),
        }
    }

    fn keyword(&self, word: &str, parent: &str) -> &'static str {
        match word {
            "return" => self.t(
                "Exit the current function and optionally give a result to its caller.",
                "结束当前函数，可以把结果交还给调用方。",
            ),
            "if" | "elif" => self.t(
                "Test a condition to decide whether to enter a branch.",
                "检查条件，决定是否进入对应分支。",
            ),
            "else" => self.t("Introduce an alternative branch.", "引出备选分支。"),
            "match" | "switch" | "case" => self.t(
                "Select a branch by matching a value.",
                "根据值的匹配结果选择分支。",
            ),
            "for" | "while" | "loop" => self.t(
                "Introduce a loop, a block that can run repeatedly.",
                "引出循环，让其中的代码可以重复执行。",
            ),
            "break" => self.t(
                "Leave the targeted loop or block.",
                "退出对应的循环或代码块。",
            ),
            "continue" => self.t(
                "Skip the remainder of this iteration.",
                "跳过当前这轮循环剩余的操作。",
            ),
            "def" | "fn" | "function" => self.t(
                "Introduce a function, a reusable operation callers can invoke.",
                "引出函数定义。函数是一段可被调用的操作。",
            ),
            "class" | "struct" | "enum" | "type" | "trait" | "interface" => self.t(
                "Describe a type or a contract for its members.",
                "描述类型或成员需要满足的约定。",
            ),
            "let" | "var" | "const" => self.t(
                "Declare a name in the surrounding scope.",
                "在所在作用域中声明名称。",
            ),
            "mut" if self.file.language == "rust" => self.t(
                "Mark a binding or reference as mutable.",
                "标记可变的绑定或引用。",
            ),
            "&" if self.file.language == "rust"
                && matches!(parent, "reference_expression" | "reference_type") =>
            {
                self.t(
                    "Use a reference to borrow access without taking ownership.",
                    "通过引用借用值，无需取得所有权。",
                )
            }
            "move" if self.file.language == "rust" => self.t(
                "Capture used values by value. Copy types may be copied.",
                "按值捕获用到的变量。实现 Copy 的类型可能被复制。",
            ),
            "import" | "use" | "from" => self.t(
                "Refer to another module or its names.",
                "引用其他模块或其中的名称。",
            ),
            "export" | "pub" => self.t(
                "Expose a declaration beyond its local scope.",
                "让声明在本地作用域之外可见。",
            ),
            "async" => self.t(
                "Declare an asynchronous operation that can pause while waiting.",
                "声明异步操作，等待结果时可以暂停。",
            ),
            "await" => self.t(
                "Wait for an asynchronous result. This alone does not imply parallel execution.",
                "等待异步结果。仅凭这一点无法说明存在并行执行。",
            ),
            "try" | "catch" | "except" | "finally" => self.t(
                "Introduce a part of exception handling or cleanup.",
                "引出异常处理或清理步骤。",
            ),
            "throw" | "raise" => self.t(
                "Raise an exception for a handler to deal with.",
                "抛出异常，转交对应的处理逻辑。",
            ),
            "+=" | "-=" | "*=" | "/=" | "%=" => self.t(
                "Combine an operation with updating its left-hand target.",
                "复合赋值把运算和更新左侧目标写在一起。",
            ),
            "=" if parent == "keyword_argument" => self.t(
                "Associate a named argument with its value.",
                "把命名实参和它的值对应起来。",
            ),
            "=" => self.t(
                "Give the target on the left the value from the right.",
                "把右边的值赋给左边的目标。",
            ),
            "==" | "===" | "!=" | "!==" | "<" | "<=" | ">" | ">=" => {
                self.t("Compare two operands.", "比较两个操作数。")
            }
            "and" | "or" | "&&" | "||" => self.t(
                "Combine conditions. The second operand may be skipped.",
                "组合条件。可能跳过第二个操作数的求值。",
            ),
            "!" if self.file.language == "rust" && parent == "macro_invocation" => {
                self.t("Invoke a Rust macro.", "调用 Rust 宏。")
            }
            "not" | "!" => self.t(
                "Negate a value according to the language and its type.",
                "按所在语言和类型的规则取反。",
            ),
            "*" if parent == "unary_expression" => {
                self.t("Dereference the operand.", "对操作数解引用。")
            }
            "*" if matches!(parent, "binary_expression" | "binary_operator") => self.t(
                "Apply multiplication. The operand types determine its behavior.",
                "使用乘法运算。具体行为取决于操作数类型。",
            ),
            "+" => self.t(
                "Apply the plus operator. Its meaning depends on the operands.",
                "应用加号运算，具体含义取决于操作数。",
            ),
            _ => self.t(
                "Read this symbol together with its surrounding syntax.",
                "请结合周围的语法结构阅读这个符号。",
            ),
        }
    }
}

fn example(lang: &str, word: &str) -> Option<&'static str> {
    Some(match (lang, word) {
        ("python", "return" | "def") => "def next_id(n):\n    return n + 1",
        ("rust", "return" | "fn") => "fn next_id(n: i32) -> i32 {\n    return n + 1;\n}",
        (_, "return" | "function") => "function nextId(n) {\n  return n + 1;\n}",
        ("python", "+=") => "count = 0\ncount += 1",
        ("rust", "+=") => "let mut count = 0;\ncount += 1;",
        (_, "+=") => "let count = 0;\ncount += 1;",
        ("python", "if") => "if ready:\n    start()",
        ("rust", "if") => "if ready { start(); }",
        (_, "if") => "if (ready) start();",
        ("rust", "&") => "let n = 4;\nlet borrowed = &n;",
        ("rust", "mut") => "let mut n = 4;\nn += 1;",
        ("python", "for") => "for name in names:\n    print(name)",
        ("rust", "for") => "for n in 1..4 { show(n); }",
        (_, "for") => "for (const n of values) show(n);",
        ("python", "*" | "+") => "total = price * count + tax",
        ("rust", "*" | "+") => "let total = price * count + tax;",
        (_, "*" | "+") => "const total = price * count + tax;",
        ("python", "=") => "size = 3",
        ("rust", "=" | "let") => "let size = 3;",
        (_, "=" | "let") => "let size = 3;",
        _ => return None,
    })
}
