// SPDX-License-Identifier: MPL-2.0
//! TOML configuration documents as bounded learning objects.
//!
//! Keys, values, tables and arrays are parsed as data. Declared commands,
//! scripts and programs are never executed or even opened.
use anyhow::{Context, Result, bail};
use glyphibe_core::{
    BlockKind, ConfigField, LearningBlock, LearningFile, LearningStatement, LearningToken,
    SourceSnapshot, SourceSpan, StatementKind, SymbolKind, SymbolRef, TokenRole, stable_id,
};
use std::collections::BTreeMap;
use std::ops::Range;
use toml_edit::{Document, InlineTable, Item, Table, Value};

const MAX_BLOCKS: usize = 4_000;
const MAX_STATEMENTS: usize = 20_000;
const MAX_TOKENS: usize = 60_000;
const MAX_TEXT: usize = 240;

struct BlockDraft {
    id: String,
    kind: BlockKind,
    name: String,
    span: SourceSpan,
    parent: Option<usize>,
    children: Vec<usize>,
    statement_ids: Vec<String>,
}

struct Builder<'a> {
    repository: &'a str,
    revision: &'a str,
    path: &'a str,
    source: &'a str,
    snapshot: SourceSnapshot,
    line_starts: Vec<usize>,
    outline: bool,
    fields: Vec<ConfigField>,
    tokens: Vec<LearningToken>,
    statements: Vec<LearningStatement>,
    blocks: Vec<BlockDraft>,
    limitations: Vec<String>,
    truncated: bool,
}

impl<'a> Builder<'a> {
    fn new(
        repository: &'a str,
        revision: &'a str,
        path: &'a str,
        source: &'a str,
        snapshot: SourceSnapshot,
    ) -> Self {
        let mut line_starts = vec![0usize];
        for (offset, byte) in source.bytes().enumerate() {
            if byte == b'\n' {
                line_starts.push(offset + 1);
            }
        }
        Self {
            repository,
            revision,
            path,
            source,
            snapshot,
            line_starts,
            outline: false,
            fields: Vec::new(),
            tokens: Vec::new(),
            statements: Vec::new(),
            blocks: Vec::new(),
            limitations: Vec::new(),
            truncated: false,
        }
    }

    fn span(&self, range: Range<usize>) -> SourceSpan {
        let start = range.start.min(self.source.len());
        let end = range.end.min(self.source.len()).max(start);
        let (start_line, start_column) = self.position(start);
        let (end_line, end_column) = self.position(end);
        SourceSpan {
            path: self.path.to_owned(),
            start_line,
            start_column,
            end_line,
            end_column,
            start_byte: start,
            end_byte: end,
        }
    }

    fn position(&self, offset: usize) -> (usize, usize) {
        let offset = offset.min(self.source.len());
        let index = match self.line_starts.binary_search(&offset) {
            Ok(index) => index,
            Err(index) => index.saturating_sub(1),
        };
        (index + 1, offset - self.line_starts[index] + 1)
    }

    fn block_span(
        &self,
        table: &Table,
        header: Option<Range<usize>>,
        fallback: Range<usize>,
    ) -> Range<usize> {
        let mut range: Option<Range<usize>> = header.filter(|r| r.start < r.end);
        for (key, item) in table.iter() {
            if let Some(span) = table.get_key_value(key).and_then(|(key, _)| key.span()) {
                merge(&mut range, span);
            }
            if let Some(span) = item_span(item) {
                merge(&mut range, span);
            }
        }
        range.unwrap_or(fallback)
    }

    fn add_block(
        &mut self,
        kind: BlockKind,
        name: String,
        span: SourceSpan,
        parent: Option<usize>,
    ) -> Option<usize> {
        if self.blocks.len() >= MAX_BLOCKS {
            self.truncated = true;
            return None;
        }
        let id = stable_id(&[
            "block",
            self.repository,
            self.revision,
            self.path,
            &self.snapshot.content_hash,
            "table",
            &span.start_byte.to_string(),
            &span.end_byte.to_string(),
            &name,
        ]);
        let index = self.blocks.len();
        self.blocks.push(BlockDraft {
            id,
            kind,
            name,
            span,
            parent,
            children: Vec::new(),
            statement_ids: Vec::new(),
        });
        if let Some(parent) = parent
            && let Some(parent) = self.blocks.get_mut(parent)
        {
            parent.children.push(index);
        }
        Some(index)
    }

    fn add_statement(
        &mut self,
        text: String,
        span: SourceSpan,
        block: Option<usize>,
    ) -> Option<String> {
        if self.outline {
            return None;
        }
        if self.statements.len() >= MAX_STATEMENTS {
            self.truncated = true;
            return None;
        }
        let id = stable_id(&[
            "statement",
            self.repository,
            self.revision,
            self.path,
            &self.snapshot.content_hash,
            &span.start_byte.to_string(),
            &span.end_byte.to_string(),
            "config_entry",
        ]);
        let block_id = block.and_then(|index| self.blocks.get(index).map(|b| b.id.clone()));
        self.statements.push(LearningStatement {
            id: id.clone(),
            kind: StatementKind::ConfigEntry,
            span: span.clone(),
            lines: line_list(span.start_line, span.end_line),
            block_id: block_id.clone(),
            text,
            reads: Vec::new(),
            writes: Vec::new(),
            calls: Vec::new(),
            condition: None,
            limitation:
                "Configuration data only: values are shown as written and are never executed."
                    .into(),
        });
        if let Some(index) = block
            && let Some(block) = self.blocks.get_mut(index)
            && block.statement_ids.len() < 512
        {
            block.statement_ids.push(id.clone());
        }
        Some(id)
    }

    fn add_token(
        &mut self,
        role: TokenRole,
        text: &str,
        span: SourceSpan,
        block: Option<usize>,
        statement: Option<String>,
        is_declaration: bool,
    ) {
        if self.tokens.len() >= MAX_TOKENS {
            self.truncated = true;
            return;
        }
        let text = compact(text);
        if text.is_empty() {
            return;
        }
        let scope = block
            .and_then(|index| self.blocks.get(index))
            .map(|block| block.name.clone())
            .unwrap_or_default();
        let symbol = is_declaration.then(|| SymbolRef {
            id: stable_id(&["symbol", self.path, &scope, &text, "config_key"]),
            key: None,
            name: text.clone(),
            kind: SymbolKind::Constant,
            path: self.path.to_owned(),
            scope,
            span: Some(span.clone()),
            resolved: false,
            note: "Configuration key; it is not a runnable symbol.".into(),
        });
        self.tokens.push(LearningToken {
            id: stable_id(&[
                "token",
                self.repository,
                self.revision,
                self.path,
                &self.snapshot.content_hash,
                &span.start_byte.to_string(),
                &span.end_byte.to_string(),
                match role {
                    TokenRole::ConfigKey => "config_key",
                    _ => "config_value",
                },
            ]),
            text,
            role,
            span,
            syntax_kind: match role {
                TokenRole::ConfigKey => "toml_key".into(),
                _ => "toml_value".into(),
            },
            parent_kind: match role {
                TokenRole::ConfigKey => "table".into(),
                _ => "key_value".into(),
            },
            field_name: None,
            scope: String::new(),
            is_declaration,
            is_reference: false,
            symbol,
            references: Vec::new(),
            block_id: block.and_then(|index| self.blocks.get(index).map(|b| b.id.clone())),
            statement_ids: statement.into_iter().collect(),
            note: "Configuration literal; not executable syntax.".into(),
        });
    }

    fn walk_table(
        &mut self,
        table: &Table,
        prefix: &str,
        block: usize,
        _header: Option<Range<usize>>,
    ) {
        let entries: Vec<(String, Option<Range<usize>>, Item)> = table
            .iter()
            .map(|(key, item)| {
                let span = table.get_key_value(key).and_then(|(key, _)| key.span());
                (key.to_owned(), span, item.clone())
            })
            .collect();
        for (key_text, key_span, item) in entries {
            if self.outline && self.fields.len() >= 100 {
                self.truncated = true;
                break;
            }
            let full = join_key(prefix, &key_text);
            match item {
                Item::Table(sub) => {
                    let header_span = sub.span();
                    let span = self.block_span(&sub, header_span.clone(), 0..0);
                    if span.start == span.end {
                        continue;
                    }
                    let source_span = self.span(span);
                    let Some(index) = self.add_block(
                        BlockKind::Table,
                        full.clone(),
                        source_span.clone(),
                        Some(block),
                    ) else {
                        continue;
                    };
                    let header_range = header_span.filter(|range| range.start < range.end);
                    if let Some(range) = &header_range {
                        let text = compact(&self.source[range.clone()]);
                        let statement_span = self.span(range.clone());
                        self.add_statement(text, statement_span, Some(index));
                    }
                    self.walk_table(&sub, &full, index, header_range);
                }
                Item::ArrayOfTables(entries) => {
                    for (index_in_array, sub) in entries.iter().enumerate() {
                        let fallback = sub.span().unwrap_or(0..0);
                        let span = self.block_span(sub, None, fallback);
                        if span.start == span.end {
                            continue;
                        }
                        let name = format!("{full}[{index_in_array}]");
                        let source_span = self.span(span);
                        let Some(index) = self.add_block(
                            BlockKind::Table,
                            name.clone(),
                            source_span,
                            Some(block),
                        ) else {
                            continue;
                        };
                        self.walk_table(sub, &name, index, None);
                    }
                }
                Item::Value(value) => self.walk_value(&full, key_span, &value, prefix, block),
                Item::None => {}
            }
        }
    }

    fn walk_value(
        &mut self,
        full: &str,
        key_span: Option<Range<usize>>,
        value: &Value,
        _prefix: &str,
        block: usize,
    ) {
        let value_span = value.span();
        let item_range = match (key_span.clone(), value_span.clone()) {
            (Some(key), Some(value)) => Some(key.start.min(value.start)..key.end.max(value.end)),
            (Some(key), None) => Some(key),
            (None, Some(value)) => Some(value),
            (None, None) => None,
        };
        let Some(range) = item_range else {
            return;
        };
        let text = compact(&self.source[range.clone()]);
        let statement_span = self.span(range.clone());
        if self.fields.len() < MAX_STATEMENTS
            && let Some(ref value_range) = value_span
        {
            let value_type = match value {
                Value::String(_) => "string",
                Value::Integer(_) => "integer",
                Value::Float(_) => "float",
                Value::Boolean(_) => "boolean",
                Value::Datetime(_) => "datetime",
                Value::InlineTable(_) => "inline_table",
                Value::Array(values) if !values.is_empty() && values.iter().all(Value::is_str) => {
                    "string_array"
                }
                Value::Array(_) => "array",
            };
            self.fields.push(ConfigField {
                block_id: self.blocks[block].id.clone(),
                span: statement_span.clone(),
                key: key_span
                    .as_ref()
                    .map(|s| compact(&self.source[s.clone()]))
                    .unwrap_or_default(),
                value_type: value_type.to_owned(),
                value_start: value_range.start,
                array_len: value.as_array().map(|values| values.len()),
            });
        }
        if self.outline {
            return;
        }
        let statement = self.add_statement(text, statement_span.clone(), Some(block));
        if let Some(span) = key_span {
            let key_text = key_text(full);
            let span = self.span(span);
            self.add_token(
                TokenRole::ConfigKey,
                &key_text,
                span,
                Some(block),
                statement.clone(),
                true,
            );
        }
        if let Some(span) = value_span.clone() {
            let span = self.span(span);
            let raw = &self.source[span.start_byte..span.end_byte];
            self.add_token(
                TokenRole::ConfigValue,
                raw,
                span,
                Some(block),
                statement.clone(),
                false,
            );
        }
        if let Value::InlineTable(inline) = value {
            self.walk_inline(full, inline, block, value_span, statement.as_deref());
        }
        if let Value::Array(array) = value {
            for element in array.iter() {
                if let Some(span) = element.span() {
                    let source_span = self.span(span.clone());
                    let raw = &self.source[span];
                    self.add_token(
                        TokenRole::ConfigValue,
                        raw,
                        source_span,
                        Some(block),
                        statement.clone(),
                        false,
                    );
                }
            }
        }
    }

    fn walk_inline(
        &mut self,
        full: &str,
        inline: &InlineTable,
        parent: usize,
        span: Option<Range<usize>>,
        _parent_statement: Option<&str>,
    ) {
        let Some(range) = span.filter(|range| range.start < range.end) else {
            return;
        };
        let source_span = self.span(range.clone());
        let Some(index) =
            self.add_block(BlockKind::Table, full.to_owned(), source_span, Some(parent))
        else {
            return;
        };
        let entries: Vec<(String, Option<Range<usize>>, Item)> = inline
            .iter()
            .map(|(key, value)| {
                let span = inline.key(key).and_then(|key| key.span());
                (key.to_owned(), span, Item::Value(value.clone()))
            })
            .collect();
        for (key, key_span, item) in entries {
            if let Item::Value(value) = item {
                let name = join_key(full, &key);
                self.walk_value(&name, key_span, &value, full, index);
            }
        }
    }

    fn finish(mut self) -> LearningFile {
        if self.truncated {
            self.limitations.push(
                "Extraction stopped at a safety budget; omitted configuration entries are not shown as complete."
                    .into(),
            );
        }
        if !self.snapshot.complete {
            self.limitations.push(
                "The browser observed only part of this file; missing lines are not fabricated."
                    .into(),
            );
        }
        let mut statements_by_line: BTreeMap<usize, Vec<String>> = BTreeMap::new();
        for statement in &self.statements {
            for line in &statement.lines {
                statements_by_line
                    .entry(*line)
                    .or_default()
                    .push(statement.id.clone());
            }
        }
        let mut blocks_by_line: BTreeMap<usize, Vec<String>> = BTreeMap::new();
        for block in &self.blocks {
            if self.outline {
                break;
            }
            for line in block.span.start_line..=block.span.end_line {
                blocks_by_line
                    .entry(line)
                    .or_default()
                    .push(block.id.clone());
            }
        }
        let ids: Vec<String> = self.blocks.iter().map(|block| block.id.clone()).collect();
        let blocks: Vec<LearningBlock> = self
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
                parameters: Vec::new(),
                locals: Vec::new(),
                calls: Vec::new(),
                limitation:
                    "Configuration table; keys and values are data, not executable control flow."
                        .into(),
            })
            .collect();
        let mut limitations = self.limitations;
        limitations.push(
            "TOML is parsed as a configuration document: declared commands are never executed."
                .into(),
        );
        limitations.sort();
        limitations.dedup();
        let mut tokens = self.tokens;
        tokens.sort_by_key(|token| (token.span.start_byte, token.span.end_byte));
        let mut statements = self.statements;
        statements.sort_by_key(|statement| (statement.span.start_byte, statement.span.end_byte));
        LearningFile {
            config_fields: self.fields,
            schema_version: glyphibe_core::LEARNING_SCHEMA_VERSION,
            snapshot: self.snapshot,
            language: "toml".into(),
            tokens,
            statements,
            blocks,
            control_flow: Vec::new(),
            statements_by_line,
            blocks_by_line,
            limitations,
        }
    }
}

fn merge(range: &mut Option<Range<usize>>, next: Range<usize>) {
    if next.start >= next.end {
        return;
    }
    match range {
        Some(current) if next.start >= current.start && next.end <= current.end => {}
        Some(current) => {
            *current = current.start.min(next.start)..current.end.max(next.end);
        }
        None => *range = Some(next),
    }
}

fn item_span(item: &Item) -> Option<Range<usize>> {
    match item {
        Item::None => None,
        Item::Value(value) => value.span(),
        Item::Table(table) => table.span().or_else(|| derived_table_span(table)),
        Item::ArrayOfTables(tables) => tables.span().or_else(|| {
            let mut range = None;
            for table in tables.iter() {
                if let Some(span) = table.span().or_else(|| derived_table_span(table)) {
                    merge(&mut range, span);
                }
            }
            range
        }),
    }
}

fn derived_table_span(table: &Table) -> Option<Range<usize>> {
    let mut range = None;
    for (key, item) in table.iter() {
        if let Some(span) = table.get_key_value(key).and_then(|(key, _)| key.span()) {
            merge(&mut range, span);
        }
        if let Some(span) = item_span(item) {
            merge(&mut range, span);
        }
    }
    range
}

fn join_key(prefix: &str, key: &str) -> String {
    if prefix.is_empty() {
        key.to_owned()
    } else {
        format!("{prefix}.{key}")
    }
}

fn key_text(full: &str) -> String {
    full.rsplit('.').next().unwrap_or(full).to_owned()
}

fn line_list(start: usize, end: usize) -> Vec<usize> {
    let (start, end) = (start.max(1), end.max(start).min(start + 4_096));
    (start..=end).collect()
}

fn compact(value: &str) -> String {
    let mut output = String::new();
    let mut last_space = false;
    let mut chars = 0usize;
    for ch in value.chars() {
        if ch.is_whitespace() {
            if !last_space {
                output.push(' ');
                chars += 1;
                last_space = true;
            }
        } else {
            output.push(ch);
            chars += 1;
            last_space = false;
        }
        if chars >= MAX_TEXT {
            output.push('…');
            break;
        }
    }
    output.trim().to_owned()
}

/// Parse the configuration directory without generating any learning tokens,
/// statement or line indexes. A later line query can request the full view.
pub fn toml_overview(source: &str, snapshot: &SourceSnapshot) -> Result<LearningFile> {
    let bound = super::bind_snapshot(
        &snapshot.repository,
        &snapshot.revision,
        &snapshot.path,
        source,
        Some(snapshot.clone()),
    )?;
    build(
        &snapshot.repository,
        &snapshot.revision,
        &snapshot.path,
        source,
        bound,
        true,
    )
}

pub fn parse_toml_learning(
    repository: &str,
    revision: &str,
    path: &str,
    source: &str,
    snapshot: SourceSnapshot,
) -> Result<LearningFile> {
    build(repository, revision, path, source, snapshot, false)
}

fn build(
    repository: &str,
    revision: &str,
    path: &str,
    source: &str,
    snapshot: SourceSnapshot,
    outline: bool,
) -> Result<LearningFile> {
    let document: Document<String> = source
        .parse()
        .with_context(|| format!("invalid TOML in {path}"))?;
    let mut builder = Builder::new(repository, revision, path, source, snapshot);
    builder.outline = outline;
    let root_range = 0..source.len();
    let root_span = builder.span(root_range);
    let Some(root) = builder.add_block(BlockKind::Table, String::new(), root_span, None) else {
        bail!("configuration document exceeds the block budget");
    };
    builder.walk_table(document.as_table(), "", root, None);
    let file = builder.finish();
    file.validate()?;
    Ok(file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use glyphibe_core::SourceSnapshot;

    fn parse(source: &str) -> LearningFile {
        let snapshot = SourceSnapshot::new("r", "rev", "config.toml", source);
        parse_toml_learning("r", "rev", "config.toml", source, snapshot).unwrap()
    }

    #[test]
    fn keys_values_and_tables_map_to_scales() {
        let source = "[commands.test]\nprogram = \"python\"\nargs = [\"-m\", \"pytest\"]\n";
        let file = parse(source);
        assert_eq!(file.language, "toml");
        let table = file
            .blocks
            .iter()
            .find(|block| block.name == "commands.test")
            .expect("table block");
        assert!(table.span.start_line <= 1 && table.span.end_line >= 3);
        assert!(
            file.statements
                .iter()
                .any(|statement| statement.kind == StatementKind::ConfigEntry
                    && statement.text.contains("program"))
        );
        assert!(
            file.tokens
                .iter()
                .any(|token| token.role == TokenRole::ConfigKey && token.text == "args")
        );
        assert!(
            file.tokens
                .iter()
                .any(|token| token.role == TokenRole::ConfigValue)
        );
        assert!(file.control_flow.is_empty());
        assert!(
            file.limitations
                .iter()
                .any(|note| note.contains("never executed"))
        );
        // Every observed line is attributed to at least one table block.
        for line in 1..=3 {
            assert!(file.blocks_by_line.contains_key(&line));
        }
    }

    #[test]
    fn nested_inline_and_array_tables_are_structured() {
        let source = "title = \"x\"\n[profile]\nname = \"a\"\n[profile.sub]\nvalue = 1\n[[jobs]]\nname = \"first\"\n[[jobs]]\nname = \"second\"\n";
        let file = parse(source);
        assert!(file.blocks.iter().any(|block| block.name == "profile.sub"));
        assert!(file.blocks.iter().any(|block| block.name == "jobs[0]"));
        assert!(file.blocks.iter().any(|block| block.name == "jobs[1]"));
        assert_eq!(
            file.statements
                .iter()
                .filter(|statement| statement.kind == StatementKind::ConfigEntry)
                .count(),
            7
        );
    }

    #[test]
    fn invalid_toml_is_reported_not_repaired() {
        let snapshot = SourceSnapshot::new("r", "rev", "config.toml", "[broken\nkey =");
        let error =
            parse_toml_learning("r", "rev", "config.toml", "[broken\nkey =", snapshot).unwrap_err();
        assert!(format!("{error:#}").contains("invalid TOML"));
    }

    #[test]
    fn unicode_keys_keep_byte_and_line_spans_valid() {
        let source = "greeting = \"你好😀\"\n[\"表\"]\n\"键\" = \"值\"\n";
        let file = parse(source);
        let token = file
            .tokens
            .iter()
            .find(|token| token.text.contains("你好"))
            .expect("unicode value");
        assert_eq!(token.span.start_line, 1);
        assert!(source.is_char_boundary(token.span.start_byte));
        assert!(source.is_char_boundary(token.span.end_byte));
        assert!(file.blocks.iter().any(|block| block.name == "表"));
    }

    #[test]
    fn duplicate_keys_are_rejected() {
        let source = "[commands]\nprogram = \"a\"\nprogram = \"b\"\n";
        let snapshot = SourceSnapshot::new("r", "rev", "config.toml", source);
        let error = parse_toml_learning("r", "rev", "config.toml", source, snapshot).unwrap_err();
        assert!(format!("{error:#}").contains("invalid TOML"));
    }

    #[test]
    fn empty_and_nested_tables_keep_their_spans() {
        let source = "[empty]\n\n[outer]\nvalue = 1\n\n[outer.inner]\nflag = true\n";
        let file = parse(source);
        let empty = file
            .blocks
            .iter()
            .find(|block| block.name == "empty")
            .expect("empty table");
        assert_eq!(empty.span.start_line, 1);
        assert!(empty.statement_ids.len() <= 1);
        let inner = file
            .blocks
            .iter()
            .find(|block| block.name == "outer.inner")
            .expect("nested table");
        assert!(inner.span.start_line <= 6 && inner.span.end_line >= 7);
        assert!(file.blocks_by_line.contains_key(&7));
    }

    #[test]
    fn datetime_comments_and_multiline_strings_stay_configuration_data() {
        let source = "# build metadata\nreleased = 2026-12-11T10:00:00Z\nnotes = \"\"\"\nmulti\nline\n\"\"\"\n";
        let file = parse(source);
        assert_eq!(file.language, "toml");
        assert!(file.control_flow.is_empty());
        assert!(
            file.tokens
                .iter()
                .any(|token| token.text.contains("2026-12-11"))
        );
        assert!(
            file.statements
                .iter()
                .any(|statement| statement.text.contains("multi"))
        );
        assert!(
            file.limitations
                .iter()
                .any(|note| note.contains("never executed"))
        );
        for statement in &file.statements {
            assert_eq!(statement.kind, StatementKind::ConfigEntry);
        }
    }

    #[test]
    fn partial_snapshots_do_not_fabricate_missing_config_lines() {
        let source = "[commands.syntax]\nprogram = \"python\"\nargs = [\"check\"]\n";
        let mut snapshot = SourceSnapshot::new("r", "rev", "config.toml", source);
        snapshot.complete = false;
        snapshot.observed_ranges = vec![glyphibe_core::ObservedRange {
            start_line: 1,
            end_line: 2,
        }];
        let file = parse_toml_learning("r", "rev", "config.toml", source, snapshot).unwrap();
        assert!(
            file.limitations
                .iter()
                .any(|note| note.contains("observed only part"))
        );
        for block in &file.blocks {
            assert!(block.span.start_line <= 3);
        }
    }
}
