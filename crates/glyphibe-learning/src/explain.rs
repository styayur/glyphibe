// SPDX-License-Identifier: MPL-2.0
#![allow(clippy::format_in_format_args)]
//! Depth-aware explanations for token, line, block, file and architecture anchors.
use anyhow::{Result, bail};
use glyphibe_core::{
    BlockKind, ControlFlow, ExplanationSection, FlowEdgeKind, FlowNodeKind, LearningAnchor,
    LearningBlock, LearningExplanation, LearningFile, LearningStatement, LearningToken, Scale,
    SourceSpan, StatementKind, TokenRole,
};

use crate::{
    ExplainRequest, LearningEngine, block_code, knowledge_refs, role_code, statement_code,
};

fn t<'a>(language: &str, en: &'a str, zh: &'a str) -> &'a str {
    if language.starts_with("zh") { zh } else { en }
}

fn role_label(role: TokenRole, language: &str) -> &'static str {
    match (role, language.starts_with("zh")) {
        (TokenRole::Keyword, false) => "a keyword",
        (TokenRole::Keyword, true) => "关键字",
        (TokenRole::Identifier, false) => "an identifier",
        (TokenRole::Identifier, true) => "标识符",
        (TokenRole::TypeIdentifier, false) => "a type name",
        (TokenRole::TypeIdentifier, true) => "类型名",
        (TokenRole::FunctionName, false) => "a function name",
        (TokenRole::FunctionName, true) => "函数名",
        (TokenRole::MethodName, false) => "a method name",
        (TokenRole::MethodName, true) => "方法名",
        (TokenRole::Parameter, false) => "a parameter",
        (TokenRole::Parameter, true) => "参数",
        (TokenRole::LocalVariable, false) => "a local variable",
        (TokenRole::LocalVariable, true) => "局部变量",
        (TokenRole::Member, false) => "a member name",
        (TokenRole::Member, true) => "成员名",
        (TokenRole::ImportName, false) => "an imported name",
        (TokenRole::ImportName, true) => "导入名称",
        (TokenRole::Operator, false) => "an operator",
        (TokenRole::Operator, true) => "运算符",
        (TokenRole::NumberLiteral, false) => "a numeric literal",
        (TokenRole::NumberLiteral, true) => "数字字面量",
        (TokenRole::StringLiteral, false) => "a string literal",
        (TokenRole::StringLiteral, true) => "字符串字面量",
        (TokenRole::BooleanLiteral, false) => "a boolean literal",
        (TokenRole::BooleanLiteral, true) => "布尔字面量",
        (TokenRole::NullLiteral, false) => "a null-like literal",
        (TokenRole::NullLiteral, true) => "空值字面量",
        (TokenRole::Comment, false) => "a comment",
        (TokenRole::Comment, true) => "注释",
        (TokenRole::Punctuation, false) => "punctuation",
        (TokenRole::Punctuation, true) => "标点",
        (TokenRole::ConfigKey, false) => "a configuration key",
        (TokenRole::ConfigKey, true) => "配置键",
        (TokenRole::ConfigValue, false) => "a configuration value",
        (TokenRole::ConfigValue, true) => "配置值",
        (TokenRole::Unknown, false) => "an unclassified token",
        (TokenRole::Unknown, true) => "未分类词法单元",
    }
}

fn statement_label(kind: StatementKind, language: &str) -> &'static str {
    match (kind, language.starts_with("zh")) {
        (StatementKind::Declaration, false) => "a declaration",
        (StatementKind::Declaration, true) => "声明",
        (StatementKind::Assignment, false) => "an assignment",
        (StatementKind::Assignment, true) => "赋值",
        (StatementKind::Expression, false) => "an expression statement",
        (StatementKind::Expression, true) => "表达式语句",
        (StatementKind::Call, false) => "a call",
        (StatementKind::Call, true) => "调用",
        (StatementKind::Return, false) => "a return",
        (StatementKind::Return, true) => "返回",
        (StatementKind::Throw, false) => "a throw",
        (StatementKind::Throw, true) => "抛出",
        (StatementKind::Break, false) => "a break",
        (StatementKind::Break, true) => "跳出",
        (StatementKind::Continue, false) => "a continue",
        (StatementKind::Continue, true) => "继续",
        (StatementKind::Conditional, false) => "a conditional header",
        (StatementKind::Conditional, true) => "条件分支头",
        (StatementKind::Loop, false) => "a loop header",
        (StatementKind::Loop, true) => "循环头",
        (StatementKind::Try, false) => "an exception header",
        (StatementKind::Try, true) => "异常处理头",
        (StatementKind::Import, false) => "an import",
        (StatementKind::Import, true) => "导入",
        (StatementKind::Export, false) => "an export",
        (StatementKind::Export, true) => "导出",
        (StatementKind::Comment, false) => "a comment line",
        (StatementKind::Comment, true) => "注释行",
        (StatementKind::Empty, false) => "a blank line",
        (StatementKind::Empty, true) => "空行",
        (StatementKind::ConfigEntry, false) => "a configuration entry",
        (StatementKind::ConfigEntry, true) => "配置项",
        (StatementKind::Unknown, false) => "an unclassified statement",
        (StatementKind::Unknown, true) => "未分类语句",
    }
}

fn block_label(kind: BlockKind, language: &str) -> &'static str {
    match (kind, language.starts_with("zh")) {
        (BlockKind::Module, false) => "module",
        (BlockKind::Module, true) => "模块",
        (BlockKind::Function, false) => "function",
        (BlockKind::Function, true) => "函数",
        (BlockKind::Method, false) => "method",
        (BlockKind::Method, true) => "方法",
        (BlockKind::Class, false) => "class",
        (BlockKind::Class, true) => "类",
        (BlockKind::Lambda, false) => "lambda",
        (BlockKind::Lambda, true) => "匿名函数",
        (BlockKind::Closure, false) => "closure",
        (BlockKind::Closure, true) => "闭包",
        (BlockKind::Conditional, false) => "conditional block",
        (BlockKind::Conditional, true) => "条件块",
        (BlockKind::Loop, false) => "loop block",
        (BlockKind::Loop, true) => "循环块",
        (BlockKind::ExceptionHandler, false) => "exception handler",
        (BlockKind::ExceptionHandler, true) => "异常处理器",
        (BlockKind::Scope, false) => "scope block",
        (BlockKind::Scope, true) => "作用域块",
        (BlockKind::Table, false) => "configuration table",
        (BlockKind::Table, true) => "配置表",
        (BlockKind::Unknown, false) => "unclassified block",
        (BlockKind::Unknown, true) => "未分类块",
    }
}

fn span_text(span: &SourceSpan) -> String {
    format!(
        "{}:{}-{}:{}",
        span.start_line, span.start_column, span.end_line, span.end_column
    )
}

impl LearningEngine {
    #[allow(clippy::format_in_format_args)]
    pub fn explain(&mut self, request: ExplainRequest) -> Result<LearningExplanation> {
        if !(1..=4).contains(&request.depth) {
            bail!(
                "explanation depth must be 1 (intuition), 2 (syntax), 3 (mechanism) or 4 (design)"
            );
        }
        let language = request.language.as_deref().unwrap_or("en").to_owned();
        let path = request.anchor.snapshot.path.clone();
        self.ensure_file(&path)?;
        if request.depth >= 3 {
            self.ensure_flow(&path)?;
        }
        let anchor = request.anchor.clone();
        let (title, summary, sections, knowledge, limitations) = {
            let file = self.file(&path)?;
            if anchor.snapshot.repository != file.snapshot.repository
                || anchor.snapshot.revision != file.snapshot.revision
                || anchor.snapshot.content_hash != file.snapshot.content_hash
            {
                bail!("learning anchor belongs to a different source snapshot");
            }
            let source = self.source_of(&path)?;
            let mut limitations = file.limitations.clone();
            limitations.extend(anchor.notes.iter().cloned());
            limitations.sort();
            limitations.dedup();
            let (title, summary) = self.headline(file, source, &anchor, &language)?;
            let sections = self.sections(file, source, &anchor, request.depth, &language)?;
            let mut ids = knowledge_ids(file, &anchor);
            ids.sort();
            ids.dedup();
            let knowledge = knowledge_refs(&ids, &language);
            (title, summary, sections, knowledge, limitations)
        };
        let evidence = self.evidence(&anchor)?;
        let navigation = self.related(&anchor)?;
        Ok(LearningExplanation {
            scale: anchor.scale,
            anchor,
            depth: request.depth,
            language,
            title,
            summary,
            sections,
            knowledge,
            navigation,
            evidence,
            limitations,
        })
    }

    fn headline(
        &self,
        file: &LearningFile,
        source: &str,
        anchor: &LearningAnchor,
        language: &str,
    ) -> Result<(String, String)> {
        let title = match anchor.scale {
            Scale::Token => anchor
                .token_id
                .as_ref()
                .and_then(|id| file.tokens.iter().find(|token| &token.id == id))
                .map(|token| token.text.clone())
                .unwrap_or_else(|| format!("line {}", anchor.primary.start_line)),
            Scale::Line => format!(
                "{} {}",
                t(language, "Line", "第"),
                anchor.primary.start_line
            ),
            Scale::Block => anchor
                .block_ids
                .first()
                .and_then(|id| file.blocks.iter().find(|block| &block.id == id))
                .map(|block| {
                    if block.name.is_empty() {
                        format!(
                            "{} {}",
                            block_label(block.kind, language),
                            span_text(&block.span)
                        )
                    } else {
                        format!("{} {}", block_label(block.kind, language), block.name)
                    }
                })
                .unwrap_or_else(|| file.snapshot.path.clone()),
            Scale::File => file.snapshot.path.clone(),
            Scale::Architecture => {
                format!("{}@{}", file.snapshot.repository, file.snapshot.revision)
            }
        };
        let observed = source
            .lines()
            .nth(anchor.primary.start_line.saturating_sub(1))
            .unwrap_or("")
            .trim();
        let summary = match anchor.scale {
            Scale::Token => format!(
                "{} {} {}",
                t(language, "Selected token on", "所选词法单元位于"),
                span_text(&anchor.primary),
                if observed.is_empty() {
                    String::new()
                } else {
                    format!(
                        "{}: {}",
                        t(language, "surrounding line", "所在行"),
                        truncate(observed, 180)
                    )
                }
            ),
            Scale::Line => format!(
                "{} {}: {}",
                t(language, "Physical line", "物理行"),
                anchor.primary.start_line,
                truncate(observed, 200)
            ),
            Scale::Block => format!(
                "{} {}",
                t(
                    language,
                    "Containing block with observed syntax and bounded control flow:",
                    "包含块，具有已观察语法与有界控制流："
                ),
                span_text(&anchor.primary)
            ),
            Scale::File => format!(
                "{} {} · {} {}",
                t(language, "File", "文件"),
                file.snapshot.path,
                file.snapshot.line_count,
                t(language, "lines", "行")
            ),
            Scale::Architecture => format!(
                "{} {} {} {}",
                t(language, "Architecture projection for", "架构投影："),
                file.snapshot.repository,
                t(language, "revision", "修订"),
                file.snapshot.revision
            ),
        };
        Ok((title, summary))
    }

    fn sections(
        &self,
        file: &LearningFile,
        source: &str,
        anchor: &LearningAnchor,
        depth: u8,
        language: &str,
    ) -> Result<Vec<ExplanationSection>> {
        let mut sections = match anchor.scale {
            Scale::Token => self.token_sections(file, source, anchor, depth, language)?,
            Scale::Line => self.line_sections(file, source, anchor, depth, language)?,
            Scale::Block => self.block_sections(file, anchor, depth, language)?,
            Scale::File => self.file_sections(file, depth, language)?,
            Scale::Architecture => self.architecture_sections(file, depth, language)?,
        };
        sections.push(ExplanationSection {
            id: "evidence".into(),
            title: t(language, "Evidence", "证据").into(),
            body: format!(
                "{} {} · {} {} · {} {}",
                t(language, "Primary span", "主位置"),
                span_text(&anchor.primary),
                t(language, "status", "状态"),
                anchor_status_label(anchor.status, language),
                t(language, "snapshot hash", "快照哈希"),
                &anchor.snapshot.content_hash[..12.min(anchor.snapshot.content_hash.len())]
            ),
            evidence: vec![anchor.primary.clone()],
        });
        let mut limits = file.limitations.clone();
        limits.extend(anchor.notes.iter().cloned());
        limits.sort();
        limits.dedup();
        sections.push(ExplanationSection {
            id: "limits".into(),
            title: t(language, "Limits", "限制").into(),
            body: if limits.is_empty() {
                t(
                    language,
                    "No additional limitation was recorded for this object.",
                    "此对象未记录额外限制。",
                )
                .into()
            } else {
                limits
                    .iter()
                    .map(|limit| format!("- {limit}"))
                    .collect::<Vec<_>>()
                    .join("\n")
            },
            evidence: Vec::new(),
        });
        Ok(sections)
    }

    fn token_sections(
        &self,
        file: &LearningFile,
        source: &str,
        anchor: &LearningAnchor,
        depth: u8,
        language: &str,
    ) -> Result<Vec<ExplanationSection>> {
        let Some(token) = anchor
            .token_id
            .as_ref()
            .and_then(|id| file.tokens.iter().find(|token| &token.id == id))
        else {
            return Ok(vec![missing_section(language, anchor)]);
        };
        let line_text = source
            .lines()
            .nth(token.span.start_line.saturating_sub(1))
            .unwrap_or("")
            .trim();
        let role = role_label(token.role, language);
        let main = match depth {
            1 => ExplanationSection {
                id: "intuition".into(),
                title: t(language, "Intuition", "直觉").into(),
                body: if language.starts_with("zh") {
                    format!(
                        "「{}」在这里是{}。它位于第 {} 行{}。{}\n\n{}",
                        token.text,
                        role,
                        token.span.start_line,
                        if token.is_declaration {
                            "，并引入一个名称"
                        } else {
                            ""
                        },
                        if line_text.is_empty() {
                            String::new()
                        } else {
                            format!("所在行：{line_text}")
                        },
                        if token.is_declaration {
                            "先把它看成一个名称的“出生点”：后面的代码可以按作用域规则找到它。"
                        } else {
                            "先确认它指向什么：如果静态解析唯一，就能跳到定义；否则保持未知，而不是按同名猜测。"
                        }
                    )
                } else {
                    format!(
                        "\"{}\" is {} here. It sits on line {} and {}.\n\n{}\n\n{}",
                        token.text,
                        role,
                        token.span.start_line,
                        if token.is_declaration {
                            "introduces a name"
                        } else {
                            "uses or names something"
                        },
                        if line_text.is_empty() {
                            String::new()
                        } else {
                            format!("Surrounding line: {line_text}")
                        },
                        if token.is_declaration {
                            "Read it as the birth of a name: later code can find it through scope rules."
                        } else {
                            "First ask what it points to. Jump to a definition only when static resolution is unique; otherwise keep it unknown instead of guessing by name."
                        }
                    )
                },
                evidence: vec![token.span.clone()],
            },
            2 => ExplanationSection {
                id: "syntax".into(),
                title: t(language, "Syntax", "语法").into(),
                body: format!(
                    "{}\n- {}\n- {}\n- {}\n- {}\n- {}",
                    if language.starts_with("zh") {
                        format!(
                            "Tree-sitter 将该词法单元标记为 `{}`，父节点为 `{}`。",
                            token.syntax_kind, token.parent_kind
                        )
                    } else {
                        format!(
                            "Tree-sitter labels this leaf `{}` under parent `{}`.",
                            token.syntax_kind, token.parent_kind
                        )
                    },
                    format!("{}: {}", t(language, "Role", "角色"), role),
                    format!(
                        "{}: {}",
                        t(language, "Field", "字段"),
                        token
                            .field_name
                            .as_deref()
                            .unwrap_or(t(language, "none", "无"))
                    ),
                    format!(
                        "{}: {}",
                        t(language, "Scope", "作用域"),
                        if token.scope.is_empty() {
                            t(language, "file/module", "文件/模块")
                        } else {
                            &token.scope
                        }
                    ),
                    format!(
                        "{}: {} / {}",
                        t(language, "Binding use", "绑定用途"),
                        if token.is_declaration {
                            t(language, "declaration", "声明")
                        } else {
                            t(language, "not a declaration", "非声明")
                        },
                        if token.is_reference {
                            t(language, "reference", "引用")
                        } else {
                            t(language, "lexical occurrence", "词法出现")
                        }
                    ),
                    format!(
                        "{}: {}",
                        t(language, "Span", "位置"),
                        span_text(&token.span)
                    )
                ),
                evidence: vec![token.span.clone()],
            },
            3 => ExplanationSection {
                id: "mechanism".into(),
                title: t(language, "Mechanism", "机制").into(),
                body: token_mechanism(token, file, language),
                evidence: vec![token.span.clone()],
            },
            _ => ExplanationSection {
                id: "design".into(),
                title: t(language, "Design", "设计").into(),
                body: token_design(token, language),
                evidence: vec![token.span.clone()],
            },
        };
        Ok(vec![main])
    }

    fn line_sections(
        &self,
        file: &LearningFile,
        source: &str,
        anchor: &LearningAnchor,
        depth: u8,
        language: &str,
    ) -> Result<Vec<ExplanationSection>> {
        let line = anchor.primary.start_line;
        let line_text = source
            .lines()
            .nth(line.saturating_sub(1))
            .unwrap_or("")
            .trim();
        let statements: Vec<&LearningStatement> = anchor
            .statement_ids
            .iter()
            .filter_map(|id| file.statements.iter().find(|statement| &statement.id == id))
            .collect();
        let blocks: Vec<&LearningBlock> = anchor
            .block_ids
            .iter()
            .filter_map(|id| file.blocks.iter().find(|block| &block.id == id))
            .collect();
        let body = match depth {
            1 => {
                let kinds = statements
                    .iter()
                    .map(|statement| statement_label(statement.kind, language))
                    .collect::<Vec<_>>()
                    .join(", ");
                if language.starts_with("zh") {
                    format!(
                        "第 {line} 行写的是：{line_text}\n\n这一行包含{}。{}\n\n{}",
                        if kinds.is_empty() {
                            "没有可确认的语义语句（可能是空行、注释或未观察内容）".to_owned()
                        } else {
                            format!("：{kinds}")
                        },
                        if statements.len() > 1 {
                            "这里是一行多语句；行与语句不是一一对应。"
                        } else if statements.iter().any(|s| s.lines.len() > 1) {
                            "这条语句跨越多行；只看当前行会漏掉其余部分。"
                        } else {
                            "当前行与该语句一一对应。"
                        },
                        if blocks.is_empty() {
                            String::new()
                        } else {
                            format!("它位于{}中。", block_label(blocks[0].kind, language))
                        }
                    )
                } else {
                    format!(
                        "Line {line} reads: {line_text}\n\nThis line contains {}.\n\n{}",
                        if kinds.is_empty() {
                            "no confirmed semantic statement (blank, comment, or unobserved content)"
                        } else {
                            kinds.as_str()
                        },
                        if statements.len() > 1 {
                            "Multiple statements share this physical line; line and statement are many-to-many."
                        } else if statements.iter().any(|s| s.lines.len() > 1) {
                            "The statement spans several lines, so this physical line is only one part of it."
                        } else {
                            "The line and its semantic statement correspond here."
                        },
                    )
                }
            }
            2 => {
                let mut body = format!(
                    "{}\n- {}\n- {}",
                    if language.starts_with("zh") {
                        format!(
                            "物理行 {line} 由 tree-sitter 解析，并与以下语义语句关联（共 {} 条）：",
                            statements.len()
                        )
                    } else {
                        format!(
                            "Physical line {line} is parsed by tree-sitter and maps to {} semantic statement(s):",
                            statements.len()
                        )
                    },
                    if statements.is_empty() {
                        t(
                            language,
                            "No statement root starts here.",
                            "没有语句根从此处开始。",
                        )
                        .into()
                    } else {
                        statements
                            .iter()
                            .map(|statement| {
                                format!(
                                    "`{}` on lines {:?}",
                                    statement_code(statement.kind),
                                    statement.lines
                                )
                            })
                            .collect::<Vec<_>>()
                            .join("; ")
                    },
                    format!(
                        "{}: {}",
                        t(language, "Enclosing blocks", "所属代码块"),
                        if blocks.is_empty() {
                            t(language, "none", "无").into()
                        } else {
                            blocks
                                .iter()
                                .map(|b| {
                                    format!(
                                        "{} {}",
                                        block_label(b.kind, language),
                                        if b.name.is_empty() {
                                            span_text(&b.span)
                                        } else {
                                            b.name.clone()
                                        }
                                    )
                                })
                                .collect::<Vec<_>>()
                                .join(" > ")
                        }
                    )
                );
                if let Some(statement) = statements.first()
                    && let Some(condition) = &statement.condition
                {
                    body.push_str(&format!(
                        "\n- {}: {condition}",
                        t(language, "Condition text", "条件文本")
                    ));
                }
                body
            }
            3 => {
                if statements.is_empty() {
                    t(
                        language,
                        "No static statement effect can be attributed to this line. The engine does not infer runtime execution, values, or hidden side effects from blank or comment lines.",
                        "无法把静态语句效果归因于这一行。引擎不会为空行或注释行推断运行时执行、值或隐藏副作用。"
                    )
                    .into()
                } else {
                    statements
                        .iter()
                        .map(|statement| statement_mechanism(statement, language))
                        .collect::<Vec<_>>()
                        .join("\n\n")
                }
            }
            _ => {
                if statements.is_empty() {
                    t(
                        language,
                        "Design reading: this line carries no semantic statement, so it should not be used as evidence of behavior. Whitespace and comments affect readability and review diffs, not the parsed statement structure.",
                        "设计解读：这一行没有语义语句，不应作为行为证据。空白与注释影响可读性和评审差异，不影响已解析的语句结构。",
                    )
                    .into()
                } else {
                    statements
                        .iter()
                        .map(|statement| statement_design(statement, language))
                        .collect::<Vec<_>>()
                        .join("\n\n")
                }
            }
        };
        let evidence = statements
            .iter()
            .map(|statement| statement.span.clone())
            .collect::<Vec<_>>();
        Ok(vec![ExplanationSection {
            id: match depth {
                1 => "intuition",
                2 => "syntax",
                3 => "mechanism",
                _ => "design",
            }
            .into(),
            title: depth_title(depth, language).into(),
            body,
            evidence,
        }])
    }

    fn block_sections(
        &self,
        file: &LearningFile,
        anchor: &LearningAnchor,
        depth: u8,
        language: &str,
    ) -> Result<Vec<ExplanationSection>> {
        let Some(block) = anchor
            .block_ids
            .first()
            .and_then(|id| file.blocks.iter().find(|block| &block.id == id))
        else {
            return Ok(vec![missing_section(language, anchor)]);
        };
        let flow = anchor.block_ids.iter().find_map(|id| {
            file.control_flow
                .iter()
                .find(|flow| flow.function_block.as_deref() == Some(id.as_str()))
        });
        let body = match depth {
            1 => {
                if language.starts_with("zh") {
                    format!(
                        "这是一个{}块{}，覆盖第 {}–{} 行。它把若干语句组织成一个可独立理解的单元。\n\n先看它接收什么（参数）、内部产生什么（局部名称与调用），再看控制流如何离开：顺序、分支、循环或返回。",
                        block_label(block.kind, language),
                        if block.name.is_empty() {
                            String::new()
                        } else {
                            format!(" `{}`", block.name)
                        },
                        block.span.start_line,
                        block.span.end_line
                    )
                } else {
                    format!(
                        "This is {} block{} covering lines {}–{}. It groups statements into one unit you can read on its own.\n\nStart with what it receives (parameters), what it creates inside (locals and calls), then how control leaves: sequence, branch, loop, or return.",
                        block_label(block.kind, language),
                        if block.name.is_empty() {
                            String::new()
                        } else {
                            format!(" `{}`", block.name)
                        },
                        block.span.start_line,
                        block.span.end_line
                    )
                }
            }
            2 => {
                let parent = block
                    .parent
                    .as_ref()
                    .and_then(|id| file.blocks.iter().find(|candidate| &candidate.id == id));
                format!(
                    "{}\n- {}\n- {}\n- {}\n- {}\n- {}\n- {}\n- {}",
                    if language.starts_with("zh") {
                        format!(
                            "语法块 `{}`（{}）。",
                            block_code(block.kind),
                            block_label(block.kind, language)
                        )
                    } else {
                        format!(
                            "Syntactic block `{}` ({}).",
                            block_code(block.kind),
                            block_label(block.kind, language)
                        )
                    },
                    format!(
                        "{}: {}",
                        t(language, "Name", "名称"),
                        if block.name.is_empty() {
                            t(language, "anonymous", "匿名")
                        } else {
                            &block.name
                        }
                    ),
                    format!(
                        "{}: {}",
                        t(language, "Span", "位置"),
                        span_text(&block.span)
                    ),
                    format!(
                        "{}: {}",
                        t(language, "Parent", "父块"),
                        parent
                            .map(|parent| format!(
                                "{} {}",
                                block_label(parent.kind, language),
                                if parent.name.is_empty() {
                                    span_text(&parent.span)
                                } else {
                                    parent.name.clone()
                                }
                            ))
                            .unwrap_or_else(
                                || t(language, "none (top level)", "无（顶层）").to_owned()
                            )
                    ),
                    format!(
                        "{}: {:?}",
                        t(language, "Parameters", "参数"),
                        block.parameters
                    ),
                    format!("{}: {:?}", t(language, "Locals", "局部名称"), block.locals),
                    format!(
                        "{}: {}",
                        t(language, "Statements", "语句数"),
                        block.statement_ids.len()
                    ),
                    format!(
                        "{}: {}",
                        t(language, "Child blocks", "子块数"),
                        block.children.len()
                    )
                )
            }
            3 => block_mechanism(block, flow, language),
            _ => block_design(block, flow, language),
        };
        Ok(vec![ExplanationSection {
            id: match depth {
                1 => "intuition",
                2 => "syntax",
                3 => "mechanism",
                _ => "design",
            }
            .into(),
            title: depth_title(depth, language).into(),
            body,
            evidence: vec![block.span.clone()],
        }])
    }

    fn file_sections(
        &self,
        file: &LearningFile,
        depth: u8,
        language: &str,
    ) -> Result<Vec<ExplanationSection>> {
        let top: Vec<&LearningBlock> = file
            .blocks
            .iter()
            .filter(|block| block.parent.is_none())
            .take(40)
            .collect();
        let file_node = self.file_id(&file.snapshot.path);
        let dependencies = file_node
            .as_ref()
            .map(|id| {
                self.graph
                    .dependencies
                    .iter()
                    .filter(|(source, _)| source == id)
                    .count()
            })
            .unwrap_or(0);
        let body = match depth {
            1 => format!(
                "{} {} {}. {}\n\n{}",
                t(
                    language,
                    "Open this file as a landscape:",
                    "把此文件视为一张地图："
                ),
                file.snapshot.path,
                t(
                    language,
                    "it is projected from the same shared graph as tokens and lines.",
                    "它与词法单元、行共享同一快照与内核。"
                ),
                if language.starts_with("zh") {
                    format!(
                        "文件包含 {} 个物理行，顶层有 {} 个结构块。",
                        file.snapshot.line_count,
                        top.len()
                    )
                } else {
                    format!(
                        "It has {} physical lines and {} top-level structural blocks.",
                        file.snapshot.line_count,
                        top.len()
                    )
                },
                top.iter()
                    .take(8)
                    .map(|block| format!(
                        "- {} {}",
                        block_label(block.kind, language),
                        if block.name.is_empty() {
                            span_text(&block.span)
                        } else {
                            block.name.clone()
                        }
                    ))
                    .collect::<Vec<_>>()
                    .join("\n")
            ),
            2 => format!(
                "{}\n- {}\n- {}\n- {}\n- {}\n- {}\n- {}",
                if language.starts_with("zh") {
                    format!("文件快照 `{}`。", file.snapshot.path)
                } else {
                    format!("File snapshot `{}`.", file.snapshot.path)
                },
                format!("{}: {}", t(language, "Language", "语言"), file.language),
                format!(
                    "{}: {} / {}",
                    t(language, "Lines / bytes", "行数 / 字节"),
                    file.snapshot.line_count,
                    file.snapshot.byte_len
                ),
                format!(
                    "{}: {}",
                    t(language, "Complete source", "完整源码"),
                    if file.snapshot.complete {
                        t(language, "yes", "是")
                    } else {
                        t(language, "no, observed ranges only", "否，仅已观察范围")
                    }
                ),
                format!(
                    "{}: {}",
                    t(language, "Architecture node", "架构节点"),
                    file_node
                        .as_deref()
                        .unwrap_or(t(language, "not in graph", "不在图中"))
                ),
                format!(
                    "{}: {}",
                    t(language, "Top-level blocks", "顶层块数"),
                    top.len()
                ),
                format!(
                    "{}: {} / {}",
                    t(language, "Tokens / statements", "词法单元 / 语句"),
                    file.tokens.len(),
                    file.statements.len()
                )
            ),
            3 => format!(
                "{}\n- {}\n- {}\n- {}",
                t(
                    language,
                    "Mechanism is the projection of this file into the shared graph and bounded syntax index:",
                    "机制：将此文件投影到共享图谱与有界语法索引中："
                ),
                format!(
                    "{}: {} {}",
                    t(language, "Graph dependency edges", "图依赖边"),
                    dependencies,
                    if dependencies == 0 {
                        t(language, "(none observed)", "（未观察到）")
                    } else {
                        ""
                    }
                ),
                format!(
                    "{}: {}",
                    t(language, "Calls observed in tokens", "词法层观察到的调用"),
                    file.blocks
                        .iter()
                        .map(|block| block.calls.len())
                        .sum::<usize>()
                ),
                format!(
                    "{}: {}",
                    t(language, "Control-flow regions", "控制流区域"),
                    file.control_flow.len()
                )
            ),
            _ => format!(
                "{}\n\n{}",
                if language.starts_with("zh") {
                    format!(
                        "设计解读（仅基于可证明结构）：该文件有 {} 个顶层块、{} 条图依赖边。顶层块数量与依赖数描述耦合面，不等于质量评价；拆分或合并会改变可见性与依赖方向，需要结合调用者与模块边界判断。",
                        top.len(),
                        dependencies
                    )
                } else {
                    format!(
                        "Design reading (provable structure only): {} top-level blocks and {} graph dependency edges. These counts describe coupling surface, not quality; splitting or merging changes visibility and dependency direction and needs caller and module-boundary evidence.",
                        top.len(),
                        dependencies
                    )
                },
                t(
                    language,
                    "No author intent, future plan, or unobserved runtime behavior is inferred.",
                    "不推断作者意图、未来计划或未观察的运行时行为。"
                )
            ),
        };
        Ok(vec![ExplanationSection {
            id: match depth {
                1 => "intuition",
                2 => "syntax",
                3 => "mechanism",
                _ => "design",
            }
            .into(),
            title: depth_title(depth, language).into(),
            body,
            evidence: top.iter().take(8).map(|block| block.span.clone()).collect(),
        }])
    }

    fn architecture_sections(
        &self,
        file: &LearningFile,
        depth: u8,
        language: &str,
    ) -> Result<Vec<ExplanationSection>> {
        let file_node = self.file_id(&file.snapshot.path);
        let mut dependencies = Vec::new();
        if let Some(id) = &file_node {
            for (source, target) in &self.graph.dependencies {
                if source == id || target == id {
                    let direction = if source == id {
                        t(language, "depends on", "依赖")
                    } else {
                        t(language, "depended on by", "被依赖")
                    };
                    dependencies.push(format!(
                        "{direction} {}",
                        self.graph
                            .labels
                            .get(if source == id { target } else { source })
                            .map(String::as_str)
                            .unwrap_or("unknown graph node")
                    ));
                }
            }
        }
        dependencies.truncate(20);
        let body = match depth {
            1 => format!(
                "{}\n\n{}",
                if language.starts_with("zh") {
                    format!(
                        "架构尺度把仓库 `{}` 修订 `{}` 作为一个系统来读。当前文件是其中一个节点；词法、行与块的解释都绑定到同一源码快照。",
                        file.snapshot.repository, file.snapshot.revision
                    )
                } else {
                    format!(
                        "The architecture scale reads repository `{}` at revision `{}` as a system. The current file is one node, and token, line and block explanations bind to the same source snapshot.",
                        file.snapshot.repository, file.snapshot.revision
                    )
                },
                if dependencies.is_empty() {
                    t(language, "No resolved dependency edge was observed for this file in the graph; absence of an edge is not proof of isolation.", "图中未观察到此文件的已解析依赖边；缺少边并不证明隔离。").to_owned()
                } else {
                    dependencies
                        .iter()
                        .map(|d| format!("- {d}"))
                        .collect::<Vec<_>>()
                        .join("\n")
                }
            ),
            2 => format!(
                "{}\n- {}\n- {}\n- {}\n- {}",
                t(
                    language,
                    "Architecture projection is graph-backed:",
                    "架构投影由图谱支持："
                ),
                format!(
                    "{}: {}@{}",
                    t(language, "Repository", "仓库"),
                    file.snapshot.repository,
                    file.snapshot.revision
                ),
                format!(
                    "{}: {} {}",
                    t(language, "File node", "文件节点"),
                    file_node
                        .as_deref()
                        .unwrap_or(t(language, "missing", "缺失")),
                    if file_node.is_some() {
                        t(language, "(graph node)", "（图节点）")
                    } else {
                        ""
                    }
                ),
                format!(
                    "{}: {}",
                    t(language, "Dependency edges", "依赖边"),
                    dependencies.len()
                ),
                format!(
                    "{}: {}",
                    t(language, "Snapshot", "快照"),
                    &file.snapshot.content_hash[..12.min(file.snapshot.content_hash.len())]
                )
            ),
            3 => format!(
                "{}\n\n{}\n\n{}",
                t(
                    language,
                    "Only file-level projection and previously observed, resolved graph edges are used. Token and line data are not promoted into architecture edges.",
                    "仅使用文件级投影与既有、已解析的图谱边。词法单元和行数据不会被提升为架构边。"
                ),
                if dependencies.is_empty() {
                    t(language, "No dependencies observed.", "未观察到依赖。").into()
                } else {
                    dependencies
                        .iter()
                        .map(|d| format!("- {d}"))
                        .collect::<Vec<_>>()
                        .join("\n")
                },
                t(
                    language,
                    "Cross-file call graphs beyond resolved static edges, runtime wiring, and deployment topology are out of scope.",
                    "超出已解析静态边的跨文件调用图、运行时装配与部署拓扑不在范围内。"
                )
            ),
            _ => format!(
                "{}\n\n{}",
                if language.starts_with("zh") {
                    format!(
                        "设计解读：文件处于 {} 条已解析依赖关系中。依赖方向与数量是可证明的耦合证据；它们不能说明模块职责是否合理，也不能替代对调用方和被调用方的阅读。",
                        dependencies.len()
                    )
                } else {
                    format!(
                        "Design reading: this file participates in {} resolved dependency relationships. Direction and count are provable coupling evidence; they do not establish whether responsibilities are well placed and do not replace reading callers and callees.",
                        dependencies.len()
                    )
                },
                t(
                    language,
                    "Architecture remains a projection in v1.3.0; deeper architecture learning is scheduled for v1.4.0 Spectrum.",
                    "在 v1.3.0 中架构仍是投影；更深入的架构学习属于 v1.4.0 Spectrum。"
                )
            ),
        };
        Ok(vec![ExplanationSection {
            id: match depth {
                1 => "intuition",
                2 => "syntax",
                3 => "mechanism",
                _ => "design",
            }
            .into(),
            title: depth_title(depth, language).into(),
            body,
            evidence: vec![file_span(file)],
        }])
    }
}

fn depth_title(depth: u8, language: &str) -> &'static str {
    match (depth, language.starts_with("zh")) {
        (1, false) => "Intuition",
        (1, true) => "直觉",
        (2, false) => "Syntax",
        (2, true) => "语法",
        (3, false) => "Mechanism",
        (3, true) => "机制",
        (_, false) => "Design",
        (_, true) => "设计",
    }
}

fn anchor_status_label(status: glyphibe_core::AnchorStatus, language: &str) -> &'static str {
    use glyphibe_core::AnchorStatus::*;
    match (status, language.starts_with("zh")) {
        (Complete, false) => "complete",
        (Complete, true) => "完整",
        (Partial, false) => "partial",
        (Partial, true) => "部分",
        (Ambiguous, false) => "ambiguous",
        (Ambiguous, true) => "歧义",
        (Unknown, false) => "unknown",
        (Unknown, true) => "未知",
        (Stale, false) => "stale",
        (Stale, true) => "过期",
    }
}

fn missing_section(language: &str, anchor: &LearningAnchor) -> ExplanationSection {
    ExplanationSection {
        id: "unknown".into(),
        title: t(language, "Unknown", "未知").into(),
        body: format!(
            "{} {}",
            t(
                language,
                "The requested object was not found in this snapshot. It was not guessed or substituted:",
                "在此快照中找不到所请求的对象，未进行猜测或替换："
            ),
            span_text(&anchor.primary)
        ),
        evidence: vec![anchor.primary.clone()],
    }
}

#[allow(clippy::format_in_format_args)]
fn token_mechanism(token: &LearningToken, file: &LearningFile, language: &str) -> String {
    let definition = token.symbol.as_ref().map(|symbol| {
        format!(
            "{} `{}` ({}) {} {}",
            t(language, "unique static binding to", "唯一静态绑定到"),
            symbol.name,
            symbol.kind_label(),
            t(language, "in", "位于"),
            symbol.path
        )
    });
    let statements = token
        .statement_ids
        .iter()
        .filter_map(|id| file.statements.iter().find(|statement| &statement.id == id))
        .map(|statement| {
            format!(
                "line {} `{}`",
                statement.span.start_line,
                statement_code(statement.kind)
            )
        })
        .collect::<Vec<_>>()
        .join(", ");
    format!(
        "{}\n- {}\n- {}\n- {}\n- {}",
        if language.starts_with("zh") {
            "解析流程：先按词法单元角色定位其语法上下文，再在作用域与导入表中查找唯一绑定。"
        } else {
            "Resolution flow: locate the syntactic context from the token role, then look for one binding in scope and import tables."
        },
        definition.unwrap_or_else(|| {
            if language.starts_with("zh") {
                "没有唯一静态绑定：可能是成员访问、动态导入、宏/反射，或该语言的解析限制。不会按同名推断同一变量。".into()
            } else {
                "No unique static binding: this may be a member access, dynamic import, macro/reflection case, or a language limit. Same-name equality is never assumed.".into()
            }
        }),
        format!(
            "{}: {}",
            t(language, "In-file references to the declaration", "文件内对该声明的引用"),
            token.references.len()
        ),
        format!(
            "{}: {}",
            t(language, "Associated statements", "关联语句"),
            if statements.is_empty() { t(language, "none", "无").to_owned() } else { statements }
        ),
        format!(
            "{}: {:?}",
            t(language, "Flow is not attributed to a single token", "控制流不归因于单个词法单元"),
            token.block_id
        )
    )
}

fn token_design(token: &LearningToken, language: &str) -> String {
    let specific = match token.role {
        TokenRole::Keyword => t(
            language,
            "The keyword is syntax, not a user name. Its meaning comes from the language grammar and cannot be renamed like a local variable.",
            "关键字是语法，不是用户名称。其含义来自语言文法，不能像局部变量那样重命名。",
        ),
        TokenRole::Parameter => t(
            language,
            "A parameter is part of the block's public input surface. Its name and default, where present, shape how callers read the interface; static analysis cannot prove the runtime value.",
            "参数属于块的公开输入面。其名称与默认值（若有）影响调用者如何理解接口；静态分析不能证明运行时值。",
        ),
        TokenRole::LocalVariable => t(
            language,
            "A local variable narrows visibility to its scope. Shorter scope usually reduces the number of places a reader must hold in mind, but mutation still needs line-level reading.",
            "局部变量把可见性限制在作用域内。较短作用域通常减少读者需要同时记住的位置，但可变状态仍需按行阅读。",
        ),
        TokenRole::Member => t(
            language,
            "Member access reads through a receiver. Without runtime evidence the concrete object shape is unknown, so this explanation deliberately stops at the static member name.",
            "成员访问通过接收者读取。缺少运行时证据时，具体对象形状未知，因此解释止于静态成员名。",
        ),
        TokenRole::ImportName => t(
            language,
            "Imported names connect files. The edge is only claimed when module resolution found a target; an unresolved import is shown as a limit, not as a dependency fact.",
            "导入名称连接文件。只有模块解析找到目标时才声明边；未解析导入显示为限制，而不是依赖事实。",
        ),
        TokenRole::Operator => t(
            language,
            "An operator encodes a language-defined operation. Overloading or precedence can change grouping; the engine reports syntax, not the computed result.",
            "运算符编码语言定义的操作。重载或优先级可能改变分组；引擎报告语法，不报告计算结果。",
        ),
        TokenRole::NumberLiteral
        | TokenRole::StringLiteral
        | TokenRole::BooleanLiteral
        | TokenRole::NullLiteral => t(
            language,
            "A literal embeds a value directly in syntax. It is observed exactly as written; its runtime interpretation or unit is not inferred.",
            "字面量将值直接嵌入语法。按原样观察；不推断其运行时解释或单位。",
        ),
        TokenRole::Comment => t(
            language,
            "Comments are not executable syntax. They may explain intent, but this engine treats them as untrusted text and never turns them into behavior claims.",
            "注释不是可执行语法。它们可能解释意图，但引擎将其视为不可信文本，绝不转化为行为断言。",
        ),
        TokenRole::FunctionName => t(
            language,
            "A function name is a stable handle for a callable unit. Renaming changes the public vocabulary; resolution is based on scope, not spelling alone.",
            "函数名是可调用单元的稳定句柄。重命名会改变公开词汇；解析依据作用域，而非仅凭拼写。",
        ),
        TokenRole::MethodName => t(
            language,
            "A method name sits on a receiver type. Static resolution is possible only when the receiver and definition are uniquely known; otherwise dynamic dispatch remains unknown.",
            "方法名依附于接收者类型。仅当接收者与定义唯一已知时才能静态解析；否则动态分派保持未知。",
        ),
        TokenRole::TypeIdentifier => t(
            language,
            "A type name describes a contract or data shape. This view reports the syntactic type name; it does not run a full compiler type checker.",
            "类型名描述契约或数据形状。此视图报告语法层面的类型名，不运行完整编译器类型检查。",
        ),
        _ => t(
            language,
            "This token carries a lexical role rather than a resolved symbol. The design reading therefore stays at the syntax level and avoids inventing semantics.",
            "此词法单元携带词法角色而非已解析符号。因此设计解读停留在语法层，避免虚构语义。",
        ),
    };
    format!(
        "{specific}\n\n{}",
        t(
            language,
            "Design explanations describe provable syntax characteristics and general tradeoffs. They do not claim author intent or runtime performance.",
            "设计解释描述可证明的语法特征与一般权衡，不声称作者意图或运行时性能。"
        )
    )
}

fn statement_mechanism(statement: &LearningStatement, language: &str) -> String {
    let reads = statement
        .reads
        .iter()
        .map(|use_| use_.name.as_str())
        .collect::<Vec<_>>()
        .join(", ");
    let writes = statement
        .writes
        .iter()
        .map(|use_| use_.name.as_str())
        .collect::<Vec<_>>()
        .join(", ");
    let calls = statement
        .calls
        .iter()
        .map(|call| {
            format!(
                "{} ({}:{})",
                call.name,
                call.span.start_line,
                if call.target.is_some() {
                    t(language, "resolved", "已解析")
                } else {
                    t(language, "unresolved", "未解析")
                }
            )
        })
        .collect::<Vec<_>>()
        .join(", ");
    format!(
        "{}\n- {}\n- {}\n- {}\n- {}\n- {}",
        if language.starts_with("zh") {
            format!(
                "语句 `{}`（{}）：{}",
                statement_code(statement.kind),
                statement_label(statement.kind, language),
                statement.text
            )
        } else {
            format!(
                "Statement `{}` ({}): {}",
                statement_code(statement.kind),
                statement_label(statement.kind, language),
                statement.text
            )
        },
        format!(
            "{}: {}",
            t(language, "Reads", "读取"),
            if reads.is_empty() {
                t(language, "none observed", "未观察到")
            } else {
                &reads
            }
        ),
        format!(
            "{}: {}",
            t(language, "Writes", "写入"),
            if writes.is_empty() {
                t(language, "none observed", "未观察到")
            } else {
                &writes
            }
        ),
        format!(
            "{}: {}",
            t(language, "Calls", "调用"),
            if calls.is_empty() {
                t(language, "none", "无")
            } else {
                &calls
            }
        ),
        format!(
            "{}: {}",
            t(language, "Condition", "条件"),
            statement
                .condition
                .as_deref()
                .unwrap_or(t(language, "none", "无"))
        ),
        format!(
            "{}: {}",
            t(language, "Limit", "限制"),
            if statement.limitation.is_empty() {
                t(
                    language,
                    "No additional statement limitation.",
                    "无额外语句限制。",
                )
            } else {
                &statement.limitation
            }
        )
    )
}

fn statement_design(statement: &LearningStatement, language: &str) -> String {
    if language.starts_with("zh") {
        format!(
            "设计解读：这是一条{}，读取 {} 个名称、写入 {} 个名称、包含 {} 个调用。\n\n读/写数量描述这条语句一次阅读需要跟踪的状态面，不代表复杂度评分。{}",
            statement_label(statement.kind, language),
            statement.reads.len(),
            statement.writes.len(),
            statement.calls.len(),
            if statement.writes.len() > 1 {
                "多处写入会让“何时是什么值”更难跟踪；拆分或提取往往能缩小状态面。"
            } else if statement.calls.len() > 1 {
                "多个调用把多条控制路径压在一行；分步阅读可减少误判。"
            } else {
                "单次读写、少量调用通常较易局部阅读；仍需结合所在块判断。"
            }
        )
    } else {
        format!(
            "Design reading: this is {}. It reads {} name(s), writes {} name(s) and carries {} call(s).\n\nThese counts describe how much state one statement asks a reader to track; they are not a complexity score. {}",
            statement_label(statement.kind, language),
            statement.reads.len(),
            statement.writes.len(),
            statement.calls.len(),
            if statement.writes.len() > 1 {
                "Multiple writes make \"which value is current\" harder to follow; splitting or extracting often narrows the state surface."
            } else if statement.calls.len() > 1 {
                "Several calls compress multiple paths into one line; reading them in steps reduces misreads."
            } else {
                "Single writes and few calls are usually locally readable; the containing block still matters."
            }
        )
    }
}

fn block_mechanism(block: &LearningBlock, flow: Option<&ControlFlow>, language: &str) -> String {
    let flow_text = flow
        .map(|flow| {
            let kinds = flow
                .nodes
                .iter()
                .filter(|node| {
                    matches!(
                        node.kind,
                        FlowNodeKind::Branch | FlowNodeKind::Loop | FlowNodeKind::Return
                    )
                })
                .map(|node| match node.kind {
                    FlowNodeKind::Branch => t(language, "branch", "分支").to_owned(),
                    FlowNodeKind::Loop => t(language, "loop", "循环").to_owned(),
                    FlowNodeKind::Return => t(language, "return", "返回").to_owned(),
                    _ => t(language, "node", "节点").to_owned(),
                })
                .collect::<Vec<_>>();
            format!(
                "{}: {} nodes, {} edges{}; {} {}",
                t(language, "Bounded CFG", "有界控制流"),
                flow.nodes.len(),
                flow.edges.len(),
                if flow.truncated { t(language, " (truncated)", "（已截断）") } else { "" },
                t(language, "decision/loop/return nodes", "决策/循环/返回节点"),
                if kinds.is_empty() { t(language, "none", "无").to_owned() } else { kinds.join(", ") }
            )
        })
        .unwrap_or_else(|| {
            t(
                language,
                "No statement-level control flow is available for this block; do not flatten it into a linear list.",
                "此块没有可用的语句级控制流；不要将其压平为线性步骤。",
            )
            .into()
        });
    let calls = block
        .calls
        .iter()
        .map(|call| call.name.as_str())
        .collect::<Vec<_>>()
        .join(", ");
    format!(
        "{}\n- {}\n- {}\n- {}\n- {}\n- {}",
        t(
            language,
            "Mechanism reads inputs, local state, calls and control-flow edges:",
            "机制从输入、局部状态、调用与控制流边来阅读："
        ),
        format!("{}: {:?}", t(language, "Inputs", "输入"), block.parameters),
        format!("{}: {:?}", t(language, "Locals", "局部名称"), block.locals),
        format!(
            "{}: {}",
            t(language, "Calls", "调用"),
            if calls.is_empty() {
                t(language, "none observed", "未观察到")
            } else {
                &calls
            }
        ),
        flow_text,
        format!(
            "{}: {}",
            t(language, "Block limit", "块限制"),
            if block.limitation.is_empty() {
                t(language, "none recorded", "未记录")
            } else {
                &block.limitation
            }
        )
    )
}

fn block_design(block: &LearningBlock, flow: Option<&ControlFlow>, language: &str) -> String {
    let branches = flow
        .map(|flow| {
            flow.edges
                .iter()
                .filter(|edge| matches!(edge.kind, FlowEdgeKind::True | FlowEdgeKind::False))
                .count()
        })
        .unwrap_or(0);
    let loops = flow
        .map(|flow| {
            flow.nodes
                .iter()
                .filter(|node| node.kind == FlowNodeKind::Loop)
                .count()
        })
        .unwrap_or(0);
    if language.starts_with("zh") {
        format!(
            "设计解读：{}，{} 个参数、{} 个局部名称、{} 个子块、{} 条调用、{} 个分支边、{} 个循环节点。\n\n这些数字描述阅读时需要同时理解的结构面，不是质量评分。参数越多，接口面越宽；局部名称与嵌套越多，读者需要保持的上下文越大。{}",
            block_label(block.kind, language),
            block.parameters.len(),
            block.locals.len(),
            block.children.len(),
            block.calls.len(),
            branches,
            loops,
            if block.children.len() > 3 || loops > 1 {
                "考虑按阶段或条件拆分阅读，但不要据此推断作者应如何重构。"
            } else {
                "当前结构面较小，可以按顺序阅读；仍需结合调用者判断职责。"
            }
        )
    } else {
        format!(
            "Design reading: {}, {} parameter(s), {} local name(s), {} child block(s), {} call(s), {} branch edge(s), {} loop node(s).\n\nThese numbers describe the structural surface a reader must hold at once; they are not a quality score. Wider inputs widen the interface; more locals and nesting increase retained context. {}",
            block_label(block.kind, language),
            block.parameters.len(),
            block.locals.len(),
            block.children.len(),
            block.calls.len(),
            branches,
            loops,
            if block.children.len() > 3 || loops > 1 {
                "Consider reading it in stages or by condition, without inferring how the author should refactor."
            } else {
                "The surface is small enough for sequential reading; caller evidence is still needed to judge responsibility."
            }
        )
    }
}

fn knowledge_ids(file: &LearningFile, anchor: &LearningAnchor) -> Vec<String> {
    let registry = glyphibe_knowledge::registry();
    let mut ids = Vec::new();
    let mut add_syntax = |kind: &str| {
        ids.extend(registry.concepts_for_syntax(kind));
    };
    match anchor.scale {
        Scale::Token => {
            if let Some(token) = anchor
                .token_id
                .as_ref()
                .and_then(|id| file.tokens.iter().find(|token| &token.id == id))
            {
                add_syntax(role_code(token.role));
                add_syntax(&token.syntax_kind);
                if token.role == TokenRole::Keyword {
                    for keyword in keyword_concepts(&token.text) {
                        add_syntax(keyword);
                    }
                }
            }
        }
        Scale::Line => {
            for id in &anchor.statement_ids {
                if let Some(statement) =
                    file.statements.iter().find(|statement| &statement.id == id)
                {
                    add_syntax(statement_code(statement.kind));
                    if !statement.calls.is_empty() {
                        add_syntax("call");
                    }
                    if !statement.reads.is_empty() {
                        add_syntax("read");
                    }
                    if !statement.writes.is_empty() {
                        add_syntax("write");
                    }
                }
            }
        }
        Scale::Block => {
            if let Some(block) = anchor
                .block_ids
                .first()
                .and_then(|id| file.blocks.iter().find(|block| &block.id == id))
            {
                add_syntax(block_code(block.kind));
                if !block.parameters.is_empty() {
                    add_syntax("parameter");
                }
                if !block.locals.is_empty() {
                    add_syntax("local variable");
                }
                if !block.calls.is_empty() {
                    add_syntax("call");
                }
            }
        }
        Scale::File | Scale::Architecture => {}
    }
    ids
}

fn keyword_concepts(keyword: &str) -> &'static [&'static str] {
    match keyword {
        "if" | "else" | "elif" | "match" | "switch" | "case" => &["control-flow", "branching"],
        "for" | "while" | "loop" => &["iteration", "control-flow"],
        "try" | "catch" | "except" | "finally" | "throw" | "raise" => &["exception-handling"],
        "fn" | "def" | "function" | "func" => &["function"],
        "let" | "const" | "var" | "static" => &["variable", "scope"],
        "class" | "struct" | "interface" | "enum" | "trait" => &["type-system"],
        "return" => &["return"],
        "import" | "from" | "use" | "require" => &["import"],
        "async" | "await" => &["async"],
        _ => &[],
    }
}

trait SymbolKindLabel {
    fn kind_label(&self) -> &'static str;
}

impl SymbolKindLabel for glyphibe_core::SymbolRef {
    fn kind_label(&self) -> &'static str {
        use glyphibe_core::SymbolKind::*;
        match self.kind {
            Function => "function",
            Method => "method",
            Class => "class",
            Variable => "variable",
            Constant => "constant",
            Parameter => "parameter",
            Type => "type",
            Import => "import",
            Unknown => "unknown",
        }
    }
}

fn truncate(value: &str, limit: usize) -> String {
    let mut output = value.chars().take(limit).collect::<String>();
    if value.chars().count() > limit {
        output.push('…');
    }
    output
}

fn file_span(file: &LearningFile) -> SourceSpan {
    SourceSpan {
        path: file.snapshot.path.clone(),
        start_line: 1,
        start_column: 1,
        end_line: file.snapshot.line_count.max(1),
        end_column: 1,
        start_byte: 0,
        end_byte: file.snapshot.byte_len,
    }
}
