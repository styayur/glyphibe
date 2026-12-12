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
  toml: "toml",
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
  rendered: null as { href: string; code: ReturnType<typeof readCodeLines> } | null,
  listenerInstalled: false,
  reportTimer: null as number | null,
};

export function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    // A malformed percent escape belongs to an untrusted URL; keep its text
    // instead of letting the whole adapter throw.
    return value;
  }
}

function pageKind(pathname: string): PageKind {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length >= 2 && (parts[2] === "tree" || parts[2] === "blob")) {
    return parts[2] === "blob" ? "file" : "directory";
  }
  if (parts.length >= 2) return "repository";
  return "other";
}

function parseLocation(): { owner: string; repo: string; ref: string; path: string; kind: PageKind } | null {
  const parts = location.pathname.split("/").filter(Boolean).map(safeDecode);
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
    path = rest.join("/").slice(refName.length + 1);
  }
  return { owner, repo, ref, path, kind };
}

/** GitHub line anchors (#L10, #L10-L20, optionally with 1-based columns). */
export function lineAnchor(): {
  start: number;
  end: number;
  startColumn: number | null;
  endColumn: number | null;
} | null {
  const match = /^#L(\d+)(?:C(\d+))?(?:-L(\d+)(?:C(\d+))?)?$/i.exec(location.hash);
  if (!match) return null;
  const start = Number(match[1]);
  const end = match[3] ? Number(match[3]) : start;
  if (!Number.isInteger(start) || start < 1 || !Number.isInteger(end) || end < start) return null;
  const column = (value: string | undefined) =>
    value == null ? null : Math.max(0, Number(value) - 1);
  return {
    start,
    end,
    startColumn: column(match[2]),
    endColumn: column(match[4]),
  };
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

interface CodeRow {
  code: HTMLElement;
  numberElement: HTMLElement | null;
  number: number;
}

function codeLineElements(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(".react-code-lines .react-file-line"));
}

function numberLineElements(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(".react-line-numbers [data-line-number], .react-line-numbers-no-virtualization [data-line-number]"));
}

/**
 * Maps rendered code cells to their physical line numbers. GitHub keeps text
 * and number columns separate; a partial render must not be renumbered as if
 * it started at line 1.
 */
function codeRows(): CodeRow[] {
  const numbers = numberLineElements();
  return codeLineElements().map((code, index) => {
    const numberElement = numbers[index] ?? null;
    const labels = [code.dataset.lineNumber, /^LC(\d+)$/.exec(code.id)?.[1], numberElement?.dataset.lineNumber]
      .filter((value): value is string => value !== undefined);
    const parsed = Number(labels[0]);
    return {
      code,
      numberElement,
      number: Number.isSafeInteger(parsed) && parsed > 0 && labels.every((label) => Number(label) === parsed) ? parsed : 0,
    };
  });
}

function isCodeContainer(node: Node | null): boolean {
  return Boolean(
    (node instanceof Element ? node : node?.parentElement)?.closest(".react-code-lines, .react-line-numbers, .react-line-numbers-no-virtualization, .blob-code"),
  );
}

function boundedText(element: HTMLElement): string {
  return (element.textContent ?? "").replace(/\n$/, "");
}

export function readCodeLines(): { text: string; partial: boolean } {
  // 2026 layout: code text and line numbers are separate columns.
  const rows = codeRows();
  if (rows.length > 0) {
    const numbers = numberLineElements();
    const byLine = new Map<number, string>();
    let duplicate = false;
    for (const row of rows) {
      if (byLine.has(row.number)) duplicate = true;
      byLine.set(row.number, boundedText(row.code));
    }
    // Only a contiguous range starting at physical line 1 can be represented as
    // a complete source string. Later visible ranges are reported as partial
    // instead of being shifted upward.
    let last = 0;
    while (byLine.has(last + 1) && last < 1_000_000) last += 1;
    if (last === 0) return { text: "", partial: true };
    const gapAfterPrefix = rows.some((row) => row.number > last);
    const unsorted = rows.some((row, index) => index > 0 && row.number <= rows[index - 1].number);
    const partial =
      gapAfterPrefix || duplicate || unsorted || byLine.has(0) || (numbers.length > 0 && numbers.length !== rows.length);
    const lines: string[] = [];
    for (let line = 1; line <= last; line += 1) lines.push(byLine.get(line) ?? "");
    return { text: lines.join("\n"), partial };
  }
  const lines: string[] = [];
  let highest = 0;
  const legacy = document.querySelectorAll<HTMLElement>(".react-code-lines [data-line-number], .blob-code[data-line-number]");
  for (const row of legacy) {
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

function rowAtNode(rows: CodeRow[], node: Node | null): CodeRow | null {
  const element = node instanceof Element ? node : node?.parentElement ?? null;
  const codeLine = element?.closest<HTMLElement>(".react-file-line");
  if (codeLine) {
    const row = rows.find((candidate) => candidate.code === codeLine);
    if (row) return row;
  }
  const numbered = element?.closest<HTMLElement>("[data-line-number]");
  if (!numbered) return null;
  const number = Number(numbered.dataset.lineNumber);
  if (!Number.isFinite(number) || number < 1) return null;
  return rows.find((row) => row.number === number) ?? null;
}

/** UTF-16 code-unit offset from the start of one rendered line. */
function columnWithin(row: CodeRow | null, node: Node, offset: number, end: boolean): number {
  if (!row) return end ? 0 : 0;
  const element = row.code;
  if (node !== element && !element.contains(node)) {
    return end ? (element.textContent ?? "").length : 0;
  }
  try {
    const range = document.createRange();
    range.selectNodeContents(element);
    range.setEnd(node, offset);
    return range.toString().length;
  } catch {
    return end ? (element.textContent ?? "").length : 0;
  }
}

export function selectionInfo(range: Range): SelectionInfo | null {
  if (range.collapsed || !isCodeContainer(range.commonAncestorContainer)) return null;
  // Read the rendered rows once: a selection report must not rescan the whole
  // document several times while a drag is in progress.
  const rows = codeRows();
  const startRow = rowAtNode(rows, range.startContainer);
  const endRow = rowAtNode(rows, range.endContainer);
  if (!startRow?.number || !endRow?.number) return null;
  const first = startRow;
  const last = endRow;
  const startLine = Math.min(first.number, last.number);
  const endLine = Math.max(first.number, last.number);
  const startColumn =
    first.number === startLine ? columnWithin(startRow, range.startContainer, range.startOffset, false) : 0;
  const endColumn =
    last.number === endLine
        ? columnWithin(endRow, range.endContainer, range.endOffset, true)
        : 0;
  return {
    startLine,
    endLine,
    startColumn: Math.max(0, startColumn),
    endColumn: Math.max(0, endColumn),
    text: range.toString().slice(0, 20_000),
  };
}

const SOURCE_TEXTAREA = "textarea#read-only-cursor-text-area[data-testid='read-only-cursor-text-area'][aria-readonly='true']";

function splitsSurrogatePair(text: string, offset: number): boolean {
  const left = text.charCodeAt(offset - 1);
  const right = text.charCodeAt(offset);
  return left >= 0xd800 && left <= 0xdbff && right >= 0xdc00 && right <= 0xdfff;
}

export function textareaSelection(
  input: HTMLTextAreaElement, source: string, partial: boolean,
): SelectionInfo | null {
  if (!input.matches(SOURCE_TEXTAREA) || !source) return null;
  const viewer = input.closest("#highlighted-line-menu-positioner");
  const code = document.querySelector(".react-code-lines");
  if (!viewer || !code || !viewer.contains(code) || document.querySelectorAll(SOURCE_TEXTAREA).length !== 1) return null;
  const start = input.selectionStart;
  const end = input.selectionEnd;
  if (start >= end) return null;

  // Textarea indexes count UTF-16 code units after browser newline normalization.
  // readCodeLines supplies only the contiguous prefix beginning on physical line 1.
  const observed = source.replace(/\r\n/g, "\n");
  const value = input.value;
  if (end > observed.length || splitsSurrogatePair(value, start) || splitsSurrogatePair(value, end)) return null;
  if (value !== observed && value !== observed + "\n" && !(partial && value.startsWith(observed + "\n"))) return null;

  let line = 1, lineStart = 0;
  function position(offset: number) {
    for (let lf = value.indexOf("\n", lineStart); lf >= 0 && lf < offset; lf = value.indexOf("\n", lineStart)) {
      lineStart = lf + 1;
      line++;
    }
    return { line, column: offset - lineStart };
  }
  const first = position(start);
  const last = position(end);
  return { startLine: first.line, endLine: last.line, startColumn: first.column, endColumn: last.column,
    text: value.slice(start, Math.min(end, start + 20_000)) };
}

function selectedLines(source: string, partial: boolean): SelectionInfo | null {
  const active = document.activeElement;
  if (active instanceof HTMLTextAreaElement && active.matches(SOURCE_TEXTAREA)) {
    return textareaSelection(active, source, partial);
  }
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  try {
    return selectionInfo(selection.getRangeAt(0));
  } catch {
    // Detached or mid-mutation ranges are untrusted DOM state; map nothing.
    return null;
  }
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
  if (normalized === "toml") return "toml";
  return null;
}

function buildContext(): PageSnapshot | null {
  const parsed = parseLocation();
  if (!parsed) return null;
  const { owner, repo, path, ref } = parsed;
  if (!owner || !repo) return null;
  // Turbo sometimes keeps the previous file's payload mounted after a visit.
  // Never attribute its symbols, public visibility or commit to the new URL.
  const payload = readEmbedded();
  const pinned = /^[0-9a-f]{40}$/i.test(ref);
  const embedded = payload &&
    (!payload.repo?.ownerLogin || payload.repo.ownerLogin.toLowerCase() === owner.toLowerCase()) &&
    (!payload.repo?.name || payload.repo.name.toLowerCase() === repo.toLowerCase()) &&
    (payload.path == null || payload.path === path) &&
    (pinned ? payload.refInfo?.currentOid?.toLowerCase() === ref.toLowerCase()
      : !payload.refInfo?.name || payload.refInfo.name === ref) ? payload : null;
  if (parsed.kind === "file" && state.rendered?.href !== location.href) {
    state.rendered = { href: location.href, code: readCodeLines() };
  }
  const code = parsed.kind === "file" && state.rendered ? state.rendered.code : { text: "", partial: false };
  const source = code.text.length ? code.text : null;
  const partial = code.partial || Boolean(embedded?.blob?.truncated);
  const selection = parsed.kind === "file" ? selectedLines(code.text, partial) : null;
  const anchor = parsed.kind === "file" ? lineAnchor() : null;
  const context: GitHubContext = {
    kind: parsed.kind,
    owner,
    repo,
    ref: ref || null,
    commit: pinned ? ref : embedded?.refInfo?.currentOid ?? null,
    path: path || null,
    startLine: selection?.startLine ?? anchor?.start ?? null,
    endLine: selection?.endLine ?? anchor?.end ?? null,
    startColumn: selection?.startColumn ?? anchor?.startColumn ?? null,
    endColumn: selection?.endColumn ?? anchor?.endColumn ?? null,
    selectionKind: selection ? "selection" : anchor ? "anchor" : null,
    url: location.href,
    source,
    sourcePartial: partial,
    language: languageFor(parsed.kind === "file" ? path : null, embedded?.blob?.language ?? null),
    signedIn: null,
    privateView: embedded?.repo?.private ?? null,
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
  try {
    state.snapshot = buildContext();
  } catch {
    state.snapshot = null;
  }
  return state.snapshot;
}

function report(): void {
  const snapshot = currentSnapshot();
  try {
    void chrome.runtime.sendMessage({ type: "context/report", context: snapshot?.context ?? null }).catch(() => {});
  } catch {
    // The extension may have been reloaded; the next navigation reconnects.
  }
}

function onUrlChanged(): void {
  if (location.href === state.lastUrl) return;
  state.lastUrl = location.href;
  state.rendered = null;
  embeddedCache = null;
  state.snapshot = null;
  report();
}

function scheduleReport(delay = 120): void {
  if (state.reportTimer !== null) return;
  state.reportTimer = window.setTimeout(() => {
    state.reportTimer = null;
    report();
  }, delay);
}

function installNavigationWatch(): void {
  if (state.listenerInstalled) return;
  state.listenerInstalled = true;
  function selectionChanged() {
    state.snapshot = null;
    scheduleReport();
  }
  document.addEventListener("selectionchange", selectionChanged, true);
  document.addEventListener("select", (event) => {
    if (event.target instanceof HTMLTextAreaElement && event.target.matches(SOURCE_TEXTAREA)) selectionChanged();
  }, true);
  new MutationObserver((records) => {
    onUrlChanged();
    const changedCode = records.some((record) => isCodeContainer(record.target) ||
      [...record.addedNodes, ...record.removedNodes].some((node) => node instanceof Element &&
        (node.matches(".react-code-lines, .blob-code, .react-line-numbers, .react-line-numbers-no-virtualization") ||
         node.querySelector(".react-code-lines, .blob-code, .react-line-numbers, .react-line-numbers-no-virtualization"))));
    if (changedCode) {
      state.rendered = null;
      embeddedCache = null;
      state.snapshot = null;
      scheduleReport(75);
    }
  }).observe(document, { childList: true, subtree: true, characterData: true });
  window.addEventListener("hashchange", onUrlChanged);
  window.addEventListener("popstate", onUrlChanged);
  setInterval(onUrlChanged, 1000);
  report();
}

function highlightLines(start: number | null, end: number | null, reveal: boolean): void {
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
  const rows = codeRows();
  if (rows.length > 0) {
    for (const row of rows) {
      if (row.number < start || row.number > (end ?? start)) continue;
      row.code.classList.add("glyphibe-flash");
      row.numberElement?.classList.add("glyphibe-flash");
      first ??= row.code;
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
  if (reveal) first?.scrollIntoView({ block: "center", behavior: "smooth" });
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

const extensionActive = typeof chrome !== "undefined" && Boolean(chrome.runtime?.id);

if (extensionActive) {
  chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    const request = message as { type?: string; line?: number; startLine?: number; endLine?: number; reveal?: boolean; url?: string } | null;
    if (request?.type === "context/request") {
      sendResponse({ context: currentSnapshot()?.context ?? null });
      return false;
    }
    if (request?.type === "context/symbol") {
      sendResponse({ extent: symbolAt(Number(request.line)) });
      return false;
    }
    if (request?.type === "context/highlight") {
      if (!request.url || request.url === location.href) highlightLines(request.startLine ?? null, request.endLine ?? null, Boolean(request.reveal));
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  installNavigationWatch();
}
