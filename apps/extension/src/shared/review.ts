// SPDX-License-Identifier: MPL-2.0
import { isCommitSha } from "./cache";

export interface ReviewFile {
  before: string | null;
  after: string | null;
  patch: string | null;
}

export interface Review {
  base: string;
  head: string;
  files: ReviewFile[];
  omitted: boolean;
  generation: string;
}

export function pullLocation(url: string) {
  const match = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/([1-9]\d{0,9})\/files\/?(?:[?#]|$)/.exec(url);
  if (!match || match.slice(1, 3).some(part => part === "." || part === "..")) return null;
  return { owner: match[1], repo: match[2], number: match[3] };
}

function safePath(path: unknown): path is string {
  return typeof path === "string" && path.length <= 512 && !/[\p{Cc}\p{Cf}\\]/u.test(path) &&
    path.split("/").every(s => s !== "" && s !== "." && s !== "..");
}

export function comparison(input: unknown, head: string, generation: string): Review {
  const result = input as { merge_base_commit?: { sha?: string }; files?: unknown[] };
  const base = result?.merge_base_commit?.sha;
  if (!base || !isCommitSha(base) || !isCommitSha(head) || !Array.isArray(result.files)) throw Error("Incomplete comparison");
  const files: ReviewFile[] = [];
  for (const item of result.files.slice(0, 300)) {
    const f = item as Record<string, unknown>;
    const path = f?.filename;
    if (!safePath(path) || typeof f.status !== "string" || !["added", "modified", "renamed", "removed"].includes(f.status)) continue;
    const prior = f.status === "renamed" ? f.previous_filename : path;
    if (!safePath(prior)) continue;
    files.push({ before: f.status === "added" ? null : prior, after: f.status === "removed" ? null : path,
      patch: typeof f.patch === "string" && f.patch.startsWith("@@ ") && f.patch.length <= 250000 ? f.patch : null });
  }
  return { base, head, files, generation, omitted: files.length !== result.files.length || result.files.length >= 300 };
}

// Validate hunk coordinates and text on both sides. A missing patch is unknown.
// The returned line is the first changed line on the requested side.
export function checkHunks(patch: string, before: string, after: string) {
  const rows = [before, after].map(src => src.length ? src.replaceAll("\r\n", "\n").replace(/\n$/, "").split("\n") : []);
  const first = [0, 0];
  const cursor = [0, 0];
  const remaining = [0, 0];
  let headers = 0;
  for (const row of patch.replace(/\n$/, "").split("\n")) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(row);
    if (header) {
      if (++headers > 256 || remaining.some(Boolean)) return null;
      for (const side of [0, 1]) {
        remaining[side] = Number(header[side * 2 + 2] ?? 1);
        const offset = Number(header[side * 2 + 1]) - Number(remaining[side] !== 0);
        if (!Number.isSafeInteger(offset) || offset < cursor[side] || offset > rows[side].length) return null;
        cursor[side] = offset;
      }
      continue;
    }
    if (row === "\\ No newline at end of file") continue;
    if (!headers || ![" ", "-", "+"].includes(row[0])) return null;
    for (const side of [0, 1]) {
      if (row[0] === (side ? "-" : "+")) continue;
      if (remaining[side]-- <= 0 || rows[side][cursor[side]] !== row.slice(1).replace(/\r$/, "")) return null;
      if (row[0] !== " " && !first[side]) first[side] = cursor[side] + 1;
      cursor[side]++;
    }
  }
  return headers && first.some(Boolean) && !remaining.some(Boolean) ? first : null;
}
