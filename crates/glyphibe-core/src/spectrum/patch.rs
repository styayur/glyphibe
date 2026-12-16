// SPDX-License-Identifier: MPL-2.0
//! Unified diff subset. No invocation of git, file reads, or patch content in output.
use super::*;

#[derive(Serialize, Default)]
pub(super) struct Change {
    pub old: Option<String>,
    pub new: Option<String>,
    pub added: usize,
    pub removed: usize,
    pub ranges: Vec<(usize, usize)>,
}

fn path(text: &str, prefix: &str) -> Result<Option<String>> {
    if text == "/dev/null" {
        return Ok(None);
    }
    let value = text.strip_prefix(prefix).unwrap_or(text);
    validate_source_path(value)?;
    if value.len() > 512
        || value.contains('"')
        || value.chars().any(char::is_control)
        || value.split('/').any(|c| matches!(c, "" | "." | ".."))
    {
        bail!("unsafe or unsupported patch path");
    }
    Ok(Some(value.to_string()))
}

fn range(text: &str, prefix: char) -> Result<(usize, usize)> {
    let text = text.strip_prefix(prefix).context("invalid range")?;
    let (line, count) = text.split_once(',').unwrap_or((text, "1"));
    let line = line.parse::<usize>()?;
    let count = count.parse::<usize>()?;
    if (line == 0 && count > 0) || line.saturating_add(count) > 100_000_000 {
        bail!("invalid hunk bounds")
    }
    Ok((line, count))
}

pub(super) fn parse(text: &str) -> Result<Vec<Change>> {
    if text.len() > 262144 || text.contains('\0') {
        bail!("expected a text patch up to 256 KiB")
    }
    let mut lines = text.lines().peekable();
    let mut changes = Vec::new();
    let mut hunks = 0;
    let mut rename = None;
    while let Some(line) = lines.next() {
        if line.starts_with("diff --git ") {
            if let Some(change) = rename.take() {
                changes.push(change);
            }
            continue;
        }
        if let Some(from) = line.strip_prefix("rename from ") {
            let to = lines
                .next()
                .and_then(|l| l.strip_prefix("rename to "))
                .context("missing rename target")?;
            if rename.is_some() {
                bail!("duplicate rename")
            }
            rename = Some(Change {
                old: path(from, "")?,
                new: path(to, "")?,
                ..Change::default()
            });
            continue;
        }
        if [
            "index ",
            "new file mode ",
            "deleted file mode ",
            "similarity index ",
            "old mode ",
            "new mode ",
        ]
        .iter()
        .any(|p| line.starts_with(p))
            || line.is_empty()
        {
            continue;
        }
        let old = path(
            line.strip_prefix("--- ")
                .context("expected unified diff file header")?,
            "a/",
        )?;
        let new = path(
            lines
                .next()
                .and_then(|v| v.strip_prefix("+++ "))
                .context("missing post-image")?,
            "b/",
        )?;
        if old.is_none() && new.is_none() {
            bail!("missing patch paths")
        }
        if let Some(r) = rename.take()
            && (old != r.old || new != r.new)
        {
            bail!("conflicting rename")
        }
        let mut change = Change {
            old,
            new,
            ..Change::default()
        };
        while let Some(header) = lines.next_if(|l| l.starts_with("@@ ")) {
            hunks += 1;
            if hunks > 256 {
                bail!("patch exceeds 256 hunks")
            }
            let mut parts = header.split_whitespace().skip(1);
            let (_, mut before) = range(parts.next().context("missing old range")?, '-')?;
            let (mut number, mut after) = range(parts.next().context("missing new range")?, '+')?;
            if parts.next() != Some("@@")
                || (change.old.is_none() && before != 0)
                || (change.new.is_none() && after != 0)
            {
                bail!("invalid hunk header")
            }
            while before > 0 || after > 0 {
                let row = lines.next().context("short hunk")?;
                match row.as_bytes().first() {
                    Some(b' ') if before > 0 && after > 0 => {
                        before -= 1;
                        after -= 1;
                        number += 1;
                    }
                    Some(b'-') if before > 0 => {
                        before -= 1;
                        change.removed += 1;
                    }
                    Some(b'+') if after > 0 => {
                        if let Some((_, end)) = change.ranges.last_mut()
                            && *end + 1 == number
                        {
                            *end = number;
                        } else {
                            change.ranges.push((number, number));
                        }
                        change.added += 1;
                        after -= 1;
                        number += 1;
                    }
                    _ => bail!("invalid patch body or hunk counts"),
                }
                lines.next_if_eq(&"\\ No newline at end of file");
            }
        }
        if change.added + change.removed == 0 {
            bail!("missing changed lines")
        }
        changes.push(change);
    }
    if let Some(change) = rename {
        changes.push(change);
    }
    if changes.is_empty()
        || changes.len() > 32
        || changes.iter().map(|c| c.ranges.len()).sum::<usize>() > 512
    {
        bail!("expected 1..32 file changes and at most 512 changed ranges")
    }
    Ok(changes)
}

#[test]
fn context_is_not_change_evidence() {
    let changes=parse("--- a/one\n+++ b/one\n@@ -1,3 +1,3 @@\n same\n-old\n+new\n same\n@@ -7 +7 @@\n-old\n+new\n").unwrap();
    assert_eq!(changes[0].ranges, [(2, 2), (7, 7)]);
    for bad in [
        "--- a/../escape\n+++ b/a\n@@ -1 +1 @@\n-a\n+b",
        "--- a/a\n+++ b/a\n@@ -1,3 +1 @@\n-a\n+b",
        "diff --git a/a b/a\nBinary files differ",
        "rename from a\nrename to ../b",
    ] {
        assert!(parse(bad).is_err());
    }
    assert!(parse("rename from one\nrename to two").is_ok());
    assert!(parse("--- /dev/null\n+++ b/two\n@@ -0,0 +1 @@\n+added").is_ok());
    assert!(parse("--- a/one\n+++ /dev/null\n@@ -1 +0,0 @@\n-old").is_ok());
}
