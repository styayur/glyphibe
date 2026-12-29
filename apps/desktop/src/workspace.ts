// SPDX-License-Identifier: MPL-2.0
import type { CodeGraph, ViewState } from "./model";
import type { Command } from "../../design/commands";

const key = "glyphibe.workspace.v1";

export function preferences(): Partial<Pick<ViewState, "theme" | "locale" | "opaque">> {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "{}");
    return {
      ...(["light", "dark", "system"].includes(saved.theme) && { theme: saved.theme }),
      ...(["en", "zh"].includes(saved.locale) && { locale: saved.locale }),
      ...(typeof saved.opaque === "boolean" && { opaque: saved.opaque }),
    };
  } catch { return {}; }
}

export function remember({ theme, locale, opaque }: ViewState) {
  try { localStorage.setItem(key, JSON.stringify({ theme, locale, opaque })); }
  catch { /* Restricted WebViews may still change the current view. */ }
}

// Construct once per snapshot. Never scan removed entities for source navigation.
export function symbolIndex(graph: CodeGraph | null) {
  return Object.values(graph?.nodes ?? {}).filter(node => node.change !== "removed")
    .map(node => ({ node, label: node.label.toLocaleLowerCase(), path: node.source?.path.toLocaleLowerCase() ?? "" }));
}

export function searchCommands(actions: Command[], index: ReturnType<typeof symbolIndex>, query: string,
  choose: (id: string) => void): Command[] {
  const term = query.toLocaleLowerCase();
  const results = actions.filter(action => action.label.toLocaleLowerCase().includes(term));
  if (!term) return results;
  const exact: Command[] = [];
  const others: Command[] = [];
  for (const { node, label, path } of index) {
    if (!label.includes(term) && !path.includes(term)) continue;
    const bucket = label === term ? exact : others;
    if (bucket.length >= 40) continue;
    bucket.push({ label: node.label, detail: node.source ? node.source.path + ":" + node.source.start_line : node.kind,
      run: () => choose(node.id) });
  }
  return [...exact, ...results, ...others];
}
