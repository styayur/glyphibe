// SPDX-License-Identifier: MPL-2.0
// Path and import hints order reads. They never establish graph relationships.
export type SourceOwnership = "project-path" | "unknown" | "external-or-generated";

const external = /(?:^|\/)(?:vendor|third_party|node_modules|dist|build|target|\.next|coverage)(?:\/|$)|(?:\.min|\.generated|\.g|\.lock)\.[^/]+$|(?:^|\/)Cargo\.lock$/i;
const testPath = /(?:^|\/)(?:tests?|__tests__|fixtures)(?:\/|$)|\.(?:spec|test)\.[^/]+$|(?:^|\/)test_[^/]+$/i;
const roots = ["src", "app", "apps", "packages", "lib", "crates"];
const entryPoint = /(?:^|\/)(?:main|index|lib|__init__|__main__|app)\.(?:[mc]?[tj]sx?|rs|py)$/i;

export function ownership(path: string): SourceOwnership {
  if (external.test(path)) return "external-or-generated";
  if (path.split("/").some((part) => roots.includes(part)) || testPath.test(path)) return "project-path";
  return "unknown";
}

function normalize(root: string[], relative: string): string {
  const parts = [...root];
  for (const part of relative.split("/")) {
    if (part === "..") {
      if (parts.length === 0) return "";
      parts.pop();
    } else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

export function prioritizeSources<T extends { path: string }>(
  entries: T[], current: string | null, source: string | null, manifestEntries: Set<string>, includeExternal: boolean,
): T[] {
  const references = new Set<string>();
  const directory = (current ?? "").split("/").slice(0, -1);
  const hints = (source ?? "").slice(0, 131072);
  for (const match of hints.matchAll(/(?:from\s*|import\s*|require\(\s*)["'](\.{1,2}\/[^"'\n]+)["']/g)) {
    references.add(normalize(directory, match[1]));
  }
  for (const match of hints.matchAll(/^\s*(?:pub\s+)?mod\s+(\w+)\s*;/gm)) {
    references.add(normalize(directory, match[1]));
  }
  for (const match of hints.matchAll(/^\s*(?:from|import)\s+([.\w]+)/gm)) {
    const module = match[1].replace(/^\./, "").replaceAll(".", "/");
    references.add(normalize(directory, module));
  }
  function rank(path: string): number {
    if (path === current) return 0;
    const group = ownership(path);
    if (group === "external-or-generated" && !includeExternal) return 30;
    const module = path.replace(/\.[^./]+$/, "");
    if (references.has(path) || references.has(module) || references.has(module.replace(/\/(?:index|mod|__init__)$/, ""))) return 1;
    if (manifestEntries.has(path) || entryPoint.test(path)) return 2;
    if (testPath.test(path)) return 20;
    const root = roots.findIndex((name) => path.split("/").includes(name));
    return root < 0 ? 12 : 3 + root;
  }
  return entries.map((entry) => ({ entry, rank: rank(entry.path) }))
    .sort((a, b) => a.rank - b.rank || (a.entry.path < b.entry.path ? -1 : a.entry.path > b.entry.path ? 1 : 0))
    .map(({ entry }) => entry);
}

// Read only literal path fields. Scripts, plugins and executable settings have no role here.
export function manifestPaths(path: string, text: string): string[] {
  const base = path.split("/").slice(0, -1);
  const result: string[] = [];
  if (path.endsWith(".json")) {
    try {
      const doc = JSON.parse(text) as Record<string, unknown>;
      const values = [doc.main, doc.module, doc.types, ...(Array.isArray(doc.files) ? doc.files : []),
        ...(typeof doc.bin === "object" && doc.bin ? Object.values(doc.bin) : [doc.bin])];
      for (const value of values) if (typeof value === "string") result.push(normalize(base, value));
    } catch { /* JSONC and malformed manifests supply no path evidence. */ }
  } else if (path.endsWith("Cargo.toml")) {
    for (const match of text.matchAll(/^\s*path\s*=\s*["']([^"'\n]+\.rs)["']\s*(?:#.*)?$/gm)) {
      result.push(normalize(base, match[1]));
    }
  } else if (path.endsWith("pyproject.toml")) {
    const section = /^\s*\[project\.scripts\]\s*$([\s\S]*?)(?=^\s*\[|(?![\s\S]))/m.exec(text)?.[1] ?? "";
    for (const match of section.matchAll(/=\s*["']([\w.]+):\w+["']/g)) {
      const file = match[1].replaceAll(".", "/") + ".py";
      result.push(normalize(base, file), normalize(base, "src/" + file));
    }
  }
  return result.filter(Boolean);
}
