// SPDX-License-Identifier: MPL-2.0
//! TOML evidence comes from parsed values. Never open the declared paths.
use super::*;
use glyphibe_core::ConfigField;
use std::collections::BTreeSet;

impl Reader<'_> {
    fn value_type(&self, entry: &ConfigField) -> &'static str {
        match entry.value_type.as_str() {
            "string" => self.t("string", "字符串"),
            "integer" => self.t("integer", "整数"),
            "float" => self.t("floating-point number", "浮点数"),
            "boolean" => self.t("boolean", "布尔值"),
            "datetime" => self.t("date or time", "日期或时间"),
            "inline_table" => self.t("inline table", "内联表"),
            "string_array" => self.t("array of strings", "字符串数组"),
            _ => self.t("array", "数组"),
        }
    }

    pub(super) fn configuration(&mut self) -> String {
        self.concepts.push("config-field");
        self.warn("The reader decides what these settings do. Glyphibe never runs commands or checks the declared paths.",
                  "实际行为取决于读取配置的程序。Glyphibe 不执行命令，也未核实路径是否存在。");
        let a = self.anchor;
        let fields = &self.file.config_fields;
        let mut tables = BTreeSet::new();
        let mut entries = 0;
        let mut first = None;
        let mut group = "";
        let whole = matches!(a.scale, Scale::File | Scale::Architecture);
        for field in fields {
            if !whole
                && (field.span.end_line < a.primary.start_line
                    || field.span.start_line > a.primary.end_line)
            {
                continue;
            }
            if self.doc.parts.len() >= PART_LIMIT {
                self.doc.truncated = true;
                break;
            }
            let Some(table) = self.file.blocks.iter().find(|b| b.id == field.block_id) else {
                continue;
            };
            let table_name = clip(&table.name, 100);
            if !table_name.is_empty() && tables.insert(&table.id) {
                self.add(
                    Part::Table,
                    table_name.clone(),
                    self.t("Configuration table", "配置表"),
                    table.span.clone(),
                );
            }
            if first.is_none() {
                first = Some(field);
                group = &table.name;
            }
            let ty = self.value_type(field);
            let detail = match field.array_len {
                Some(n) => say!(self, "{ty} · {n} elements", "{ty} · {n} 项"),
                None => ty.to_owned(),
            };
            self.add(
                Part::Entry,
                clip(
                    &self.source[field.span.start_byte..field.span.end_byte],
                    140,
                ),
                detail,
                field.span.clone(),
            );
            entries += 1;
        }
        if whole || entries > 1 {
            let n = tables.len();
            return match self.depth {
                1 => say!(self, "The visible settings cover {n} named tables and {entries} fields.", "这里列出了 {n} 个具名配置表和 {entries} 个字段。"),
                2 => self.t("Brackets mark table headings. In a dotted heading, each unquoted dot introduces a nested table. Each key has its own typed value.",
                            "方括号标出表名。表名中引号外的点表示层级，每个键都有对应的值和类型。").into(),
                3 => self.t("Follow the table name to a field. The same key in a different table identifies a separate setting.",
                            "先按表名定位，再读取其中的字段。不同表中的同名键可以分别保存不同的值。").into(),
                _ => self.t("When renaming a table or changing a value type, check how the reader looks up that key and validates the value.",
                            "更改表名或值类型时，请检查读取程序如何查找这个键、如何校验它的值。").into(),
            };
        }
        let Some(field) = first else {
            if let Some(b) = self.block.filter(|b| !b.name.is_empty()) {
                let table = clip(&b.name, 100);
                return say!(
                    self,
                    "This is part of the {table} table.",
                    "这里属于 {table} 配置表。"
                );
            }
            return self
                .t(
                    "No field was found on these lines.",
                    "这些行中没有找到配置字段。",
                )
                .into();
        };
        let group = if group.is_empty() {
            self.t("the root table", "根表").into()
        } else {
            clip(group, 100)
        };
        let key = &field.key;
        let ty = self.value_type(field);
        let value = clip(&self.source[field.value_start..field.span.end_byte], 105);
        let mut summary = match self.depth {
            1 => say!(
                self,
                "In {group}, {key} has type {ty} and value {value}.",
                "{group} 表中的 {key} 是{ty}，值为 {value}。"
            ),
            2 => say!(
                self,
                "The key {key} is on the left of =. The right side is a TOML {ty} in {group}.",
                "等号左边的 {key} 是键，右边是{ty}。它属于 {group} 表。"
            ),
            3 => say!(
                self,
                "Reading {key} from {group} gives the declared {ty} value {value}.",
                "按表名 {group} 找到 {key}，可以读到声明的{ty}值 {value}。"
            ),
            _ => say!(
                self,
                "Changing {key} from its declared type ({ty}) can break readers expecting that type in {group}.",
                "如果读取程序要求 {group} 的 {key} 为{ty}，更改类型可能使其无法读取。"
            ),
        };
        if key == "args"
            && field.value_type == "string_array"
            && let Some(program) = fields.iter().find(|f| {
                f.block_id == field.block_id && f.key == "program" && f.value_type == "string"
            })
        {
            let raw = &self.source[program.value_start..program.span.end_byte];
            self.add(
                Part::Context,
                clip(
                    &self.source[program.span.start_byte..program.span.end_byte],
                    100,
                ),
                self.t("Same table", "同表字段"),
                program.span.clone(),
            );
            if matches!(raw, "\"python\"" | "'python'" | "\"python3\"" | "'python3'") {
                if value.contains(".py\"") || value.contains(".py'") {
                    summary.push_str(self.t(
                        " Alongside program, this suggests a Python script path and arguments.",
                        "结合同表的 program 字段看，这些字符串可能表示 Python 脚本路径及操作参数。",
                    ));
                } else {
                    summary.push_str(self.t(
                        " Alongside program, these may be Python arguments.",
                        "结合同表的 program 字段看，这些字符串可能是 Python 的参数。",
                    ));
                }
            }
        }
        summary
    }
}
