// SPDX-License-Identifier: MPL-2.0
// GitHub page adapter. Reads only URL structure, rendered code lines and the
// embedded route payload's whitelisted fields. It never reads cookies, local
// storage or login state, and it never modifies repository content.

import type { GitHubContext, PageKind, SelectionInfo } from "../shared/protocol";

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  py: "python",
  rs: "rust",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
};

interface EmbeddedSymbol {
  name: string;
  kind: string;
  extent_utf16?: { start?: { line_number?: number }; end?: { line_number?: number } };
}

interface PageSnapshot {
  context: GitHubContext;
  symbols: { name: string; kind: string; startLine: number; endLine: number }[];
  rawBlobUrl: string | null;
}

const state = {
  lastUrl: location.href,
  snapshot: null as PageSnapshot | null,
  listenerInstalled: false,
  lastLineCount: -1,
  lastReportAt: 0,
};

function pageKind(pathname: string): PageKind {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length >= 2 && (parts[2] === "tree" || parts[2] === "blob")) {
    return parts[2] === "blob" ? "file" : "directory";
  }
  if (parts.length >= 2) return "repository";
  return "other";
}

function parseLocation(): { owner: string; repo: string; ref: string; path: string; kind: PageKind } | null {
  const parts = location.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts.length < 2) return null;
  const [owner, repo, mode, ...rest] = parts;
  const kind = pageKind(location.pathname);
  if (mode !== "tree" && mode !== "blob") {
    return { owner, repo, ref: "", path: "", kind: parts.length === 2 ? "repository" : "other" };
  }
  // GitHub refs may contain slashes; prefer the embedded refName when present.
  const refName = readEmbedded()?.refName ?? null;
  let ref = rest[0] ?? "";
  let path = rest.slice(1).join("/");
  if (refName && (rest.join("/") === refName || rest.join("/").startsWith(`${refName}/`))) {
    ref = refName;
    path = rest.slice(refName.split("/").length).join("/");
  }
  return { owner, repo, ref, path, kind };
}

let embeddedCache: { href: string; value: ReturnType<typeof readEmbeddedFresh> } | null = null;

function readEmbedded() {
  if (embeddedCache?.href === location.href) return embeddedCache.value;
  const value = readEmbeddedFresh();
  embeddedCache = { href: location.href, value };
  return value;
}

/** Only whitelisted, non-secret fields leave this function. */
function readEmbeddedFresh() {
  const script = document.querySelector<HTMLScriptElement>('script[data-target="react-app.embeddedData"]');
  if (!script?.textContent) return null;
  try {
    const payload = JSON.parse(script.textContent) as {
      payload?: Record<string, Record<string, unknown>>;
    };
    const group = payload.payload ?? {};
    const layout = (group.codeViewLayoutRoute ?? {}) as {
      repo?: { name?: string; ownerLogin?: string; defaultBranch?: string; private?: boolean; isEmpty?: boolean };
      refInfo?: { name?: string; refType?: string; currentOid?: string };
      path?: string;
    };
    const blobLayout = (group.codeViewBlobLayoutRoute ?? {}) as {
      refInfo?: { name?: string; refType?: string; currentOid?: string };
      path?: string;
      blob?: { language?: string; rawBlobUrl?: string; truncated?: boolean; large?: boolean; viewable?: boolean; isPlain?: boolean };
    };
    const blobRoute = (group.codeViewBlobRoute ?? {}) as {
      symbols?: { symbols?: EmbeddedSymbol[] };
    };
    const treeLayout = (group.codeViewFileTreeLayoutRoute ?? {}) as { refName?: string };
    const symbols = (blobRoute.symbols?.symbols ?? [])
      .filter((symbol) => symbol.extent_utf16?.start?.line_number != null && symbol.extent_utf16.end?.line_number != null)
      .map((symbol) => ({
        name: symbol.name,
        kind: symbol.kind,
        startLine: (symbol.extent_utf16!.start!.line_number as number) + 1,
        endLine: (symbol.extent_utf16!.end!.line_number as number) + 1,
      }));
    return {
      repo: layout.repo ?? null,
      refInfo: layout.refInfo ?? blobLayout.refInfo ?? null,
      refName: treeLayout.refName ?? layout.refInfo?.name ?? null,
      path: blobLayout.path ?? layout.path ?? null,
      blob: blobLayout.blob ?? null,
      symbols,
    };
  } catch {
    return null;
  }
}

function codeLineElements(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(".react-code-lines .react-file-line"));
}

function numberLineElements(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(".react-line-numbers [data-line-number]"));
}

function renderedLineCount(): number {
  return codeLineElements().length || document.querySelectorAll("[data-line-number]").length;
}

function isCodeContainer(node: Node | null): boolean {
  return Boolean(
    (node instanceof Element ? node : node?.parentElement)?.closest(".react-code-lines, .react-line-numbers, .blob-code"),
  );
}

function readCodeLines(): { text: string; partial: boolean } {
  // 2026 layout: code text and line numbers are separate columns.
  const texts = codeLineElements();
  if (texts.length > 0) {
    const numbers = numberLineElements();
    const partial = numbers.length > 0 && numbers.length !== texts.length;
    return { text: texts.map((element) => (element.textContent ?? "").replace(/\n$/, "")).join("\n"), partial };
  }
  const lines: string[] = [];
  let highest = 0;
  const rows = document.querySelectorAll<HTMLElement>(".react-code-lines [data-line-number], .blob-code[data-line-number]");
  for (const row of rows) {
    const number = Number(row.dataset.lineNumber);
    if (!Number.isFinite(number) || number < 1) continue;
    lines[number - 1] = row.textContent ?? "";
    highest = Math.max(highest, number);
  }
  if (!highest) return { text: "", partial: false };
  let last = 0;
  while (last < highest && lines[last] !== undefined) last += 1;
  const partial = last < highest || document.querySelector(".react-code-lines") === null;
  return { text: lines.slice(0, last).join("\n"), partial };
}

function lineAtNode(node: Node | null): number | null {
  const element = node instanceof Element ? node : node?.parentElement ?? null;
  const codeLine = element?.closest<HTMLElement>(".react-file-line");
  if (codeLine) {
    const index = codeLineElements().indexOf(codeLine);
    if (index >= 0) return index + 1;
  }
  const row = element?.closest<HTMLElement>("[data-line-number]");
  const number = Number(row?.dataset.lineNumber);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function selectedLines(): SelectionInfo | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!isCodeContainer(range.commonAncestorContainer)) return null;
  const anchor = lineAtNode(range.startContainer);
  const focus = lineAtNode(range.endContainer);
  if (anchor === null && focus === null) return null;
  const start = Math.min(anchor ?? focus!, focus ?? anchor!);
  const end = Math.max(anchor ?? focus!, focus ?? anchor!);
  return { startLine: start, endLine: end, text: selection.toString().slice(0, 20_000) };
}

function languageFor(path: string | null, embeddedLanguage: string | null): string | null {
  const extension = path?.split(".").pop()?.toLowerCase();
  if (extension && LANGUAGE_BY_EXTENSION[extension]) return LANGUAGE_BY_EXTENSION[extension];
  const normalized = embeddedLanguage?.toLowerCase().replace(/\s+/g, "");
  if (!normalized) return null;
  if (normalized === "python") return "python";
  if (normalized === "rust") return "rust";
  if (normalized === "javascript" || normalized === "jsx") return "javascript";
  if (normalized === "typescript") return "typescript";
  if (normalized === "tsx") return "tsx";
  return null;
}

function buildContext(): PageSnapshot | null {
  const parsed = parseLocation();
  if (!parsed) return null;
  const embedded = readEmbedded();
  const meta = embedded?.repo;
  const owner = meta?.ownerLogin ?? parsed.owner;
  const repo = meta?.name ?? parsed.repo;
  if (!owner || !repo) return null;
  const path = embedded?.path ?? parsed.path;
  const code = parsed.kind === "file" ? readCodeLines() : { text: "", partial: false };
  const source = code.text.length ? code.text : null;
  const selection = parsed.kind === "file" ? selectedLines() : null;
  const context: GitHubContext = {
    kind: parsed.kind,
    owner,
    repo,
    ref: embedded?.refInfo?.name ?? parsed.ref ?? null,
    commit: embedded?.refInfo?.currentOid ?? null,
    path: parsed.kind === "file" ? path || null : path || null,
    startLine: selection?.startLine ?? null,
    endLine: selection?.endLine ?? null,
    url: location.href,
    source,
    sourcePartial: code.partial || Boolean(embedded?.blob?.truncated),
    language: languageFor(parsed.kind === "file" ? path : null, embedded?.blob?.language ?? null),
    signedIn: null,
    privateView: meta ? Boolean(meta.private) : null,
    discoveredAt: Date.now(),
  };
  return {
    context,
    symbols: embedded?.symbols ?? [],
    rawBlobUrl: embedded?.blob?.rawBlobUrl ?? null,
  };
}

function currentSnapshot(): PageSnapshot | null {
  if (state.snapshot && state.snapshot.context.url === location.href) return state.snapshot;
  state.snapshot = buildContext();
  return state.snapshot;
}

function report(): void {
  const snapshot = currentSnapshot();
  state.lastLineCount = snapshot?.context.source ? snapshot.context.source.split("\n").length : 0;
  try {
    void chrome.runtime.sendMessage({ type: "context/report", context: snapshot?.context ?? null }).catch(() => {});
  } catch {
    // The extension may have been reloaded; the next navigation reconnects.
  }
}

function onUrlChanged(): void {
  if (location.href === state.lastUrl) return;
  state.lastUrl = location.href;
  embeddedCache = null;
  state.snapshot = null;
  report();
}

function installNavigationWatch(): void {
  if (state.listenerInstalled) return;
  state.listenerInstalled = true;
  document.addEventListener("selectionchange", () => {
    state.snapshot = null;
    report();
  });
  document.addEventListener(
    "pointerdown",
    (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      target.closest<HTMLElement>(".react-code-lines, .blob-code");
    },
    true,
  );
  new MutationObserver(() => {
    onUrlChanged();
    const now = Date.now();
    if (now - state.lastReportAt < 500) return;
    const rendered = renderedLineCount();
    if (rendered !== state.lastLineCount) {
      state.lastReportAt = now;
      embeddedCache = null;
      state.snapshot = null;
      report();
    }
  }).observe(document, { childList: true, subtree: true });
  window.addEventListener("popstate", onUrlChanged);
  setInterval(onUrlChanged, 1000);
  report();
}

function highlightLines(start: number | null, end: number | null): void {
  document.querySelectorAll(".glyphibe-flash").forEach((element) => element.classList.remove("glyphibe-flash"));
  if (start === null) return;
  let style = document.getElementById("glyphibe-flash-style");
  if (!style) {
    style = document.createElement("style");
    style.id = "glyphibe-flash-style";
    style.textContent =
      ".glyphibe-flash{outline:2px solid #72b4df !important;outline-offset:-2px;background:rgba(114,180,223,.12) !important}";
    document.documentElement.append(style);
  }
  let first: Element | null = null;
  const texts = codeLineElements();
  const numbers = numberLineElements();
  if (texts.length > 0) {
    for (let index = 0; index < texts.length; index += 1) {
      const line = index + 1;
      if (line < start || line > (end ?? start)) continue;
      texts[index].classList.add("glyphibe-flash");
      numbers[index]?.classList.add("glyphibe-flash");
      first ??= texts[index];
    }
  } else {
    for (const row of document.querySelectorAll<HTMLElement>(".react-code-lines [data-line-number], .blob-code[data-line-number]")) {
      const number = Number(row.dataset.lineNumber);
      if (number >= start && number <= (end ?? start)) {
        row.classList.add("glyphibe-flash");
        first ??= row;
      }
    }
  }
  first?.scrollIntoView({ block: "center", behavior: "smooth" });
}

/** Extent of the symbol containing a line, used when nothing is selected. */
function symbolAt(line: number): { startLine: number; endLine: number } | null {
  const snapshot = currentSnapshot();
  let best: { startLine: number; endLine: number } | null = null;
  for (const symbol of snapshot?.symbols ?? []) {
    if (symbol.startLine <= line && line <= symbol.endLine) {
      if (!best || symbol.endLine - symbol.startLine < best.endLine - best.startLine) best = symbol;
    }
  }
  return best;
}

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  const request = message as { type?: string; line?: number; startLine?: number; endLine?: number } | null;
  if (request?.type === "context/request") {
    sendResponse({ context: currentSnapshot()?.context ?? null });
    return false;
  }
  if (request?.type === "context/symbol") {
    sendResponse({ extent: symbolAt(Number(request.line)) });
    return false;
  }
  if (request?.type === "context/highlight") {
    highlightLines(request.startLine ?? null, request.endLine ?? null);
    sendResponse({ ok: true });
    return false;
  }
  return false;
});

installNavigationWatch();
