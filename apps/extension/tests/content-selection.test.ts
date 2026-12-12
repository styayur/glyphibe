// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { observedPrefixEnd } from "../src/panel/learning-source";
import { lineAnchor, readCodeLines, safeDecode, selectionInfo, textareaSelection } from "../src/content/content";

function mount(rows: { line: number; text: string }[]) {
  document.body.innerHTML = `
    <div class="react-code-lines">
      ${rows.map((row) => `<div class="react-file-line"><span>${row.text}</span></div>`).join("")}
    </div>
    <div class="react-line-numbers">
      ${rows.map((row) => `<div data-line-number="${row.line}"></div>`).join("")}
    </div>
  `;
  return Array.from(document.querySelectorAll<HTMLElement>(".react-file-line span"));
}

function range(start: Node, startOffset: number, end: Node, endOffset: number): Range {
  const value = document.createRange();
  value.setStart(start, startOffset);
  value.setEnd(end, endOffset);
  return value;
}

describe("GitHub code-line adapter", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("reports UTF-16 selection columns", () => {
    const [line] = mount([{ line: 1, text: "let 😀x = 1;" }]);
    const text = line.firstChild!;
    expect(selectionInfo(range(text, 4, text, 7))).toEqual({
      startLine: 1,
      endLine: 1,
      startColumn: 4,
      endColumn: 7,
      text: "\u{1F600}x",
    });
  });

  it("keeps line and column pairs across multiple lines", () => {
    const [first, second] = mount([
      { line: 1, text: "first line" },
      { line: 2, text: "second line" },
    ]);
    const value = selectionInfo(range(first.firstChild!, 3, second.firstChild!, 6));
    expect(value).toMatchObject({ startLine: 1, endLine: 2, startColumn: 3, endColumn: 6 });
    expect(value?.text).toContain("st line");
    expect(value?.text).toContain("second");
  });

  it("never shifts a partial rendered range up to line one", () => {
    mount([
      { line: 1, text: "alpha" },
      { line: 2, text: "beta" },
    ]);
    expect(readCodeLines()).toEqual({ text: "alpha\nbeta", partial: false });
    mount([
      { line: 1, text: "alpha" },
      { line: 2, text: "beta" },
      { line: 5, text: "epsilon" },
    ]);
    expect(readCodeLines()).toEqual({ text: "alpha\nbeta", partial: true });
    mount([
      { line: 5, text: "epsilon" },
      { line: 6, text: "zeta" },
    ]);
    expect(readCodeLines()).toEqual({ text: "", partial: true });
  });

  it("uses the real nonvirtualized gutter and LC ids on later render windows", () => {
    mount([{ line: 400, text: "late" }]);
    const gutter = document.querySelector(".react-line-numbers")!;
    gutter.className = "react-line-numbers-no-virtualization";
    expect(readCodeLines()).toEqual({ text: "", partial: true });
    const row = document.querySelector(".react-file-line")!;
    row.id = "LC400";
    gutter.remove();
    expect(readCodeLines()).toEqual({ text: "", partial: true });
    row.id = "LC1";
    expect(readCodeLines()).toEqual({ text: "late", partial: false });
    document.body.append(gutter);
    expect(readCodeLines()).toEqual({ text: "", partial: true });
  });

  it("uses the kernel line count for a partial prefix ending in a blank row", () => {
    mount([{ line: 1, text: "one" }, { line: 2, text: "" }, { line: 4, text: "omitted" }]);
    const source = readCodeLines();
    expect(source).toEqual({ text: "one\n", partial: true });
    expect(observedPrefixEnd(source.text)).toBe(1);
    expect(observedPrefixEnd("one\r\n\r\n")).toBe(2);
    expect(observedPrefixEnd("")).toBe(1);
  });

  it("ignores selections outside the code container", () => {
    mount([{ line: 1, text: "alpha" }]);
    const outside = document.createElement("p");
    outside.textContent = "not code";
    document.body.append(outside);
    expect(selectionInfo(range(outside.firstChild!, 0, outside.firstChild!, 3))).toBeNull();
  });

  it("keeps malformed URL escapes as text instead of throwing", () => {
    expect(safeDecode("%E0%A4%A")).toBe("%E0%A4%A");
    expect(safeDecode("caf%C3%A9.py")).toBe("café.py");
  });

  it("parses line anchors and converts 1-based columns to UTF-16 offsets", () => {
    history.replaceState(null, "", "#L10");
    expect(lineAnchor()).toEqual({ start: 10, end: 10, startColumn: null, endColumn: null });
    history.replaceState(null, "", "#L10-L20");
    expect(lineAnchor()).toEqual({ start: 10, end: 20, startColumn: null, endColumn: null });
    history.replaceState(null, "", "#L10C3-L20C8");
    expect(lineAnchor()).toEqual({ start: 10, end: 20, startColumn: 2, endColumn: 7 });
    history.replaceState(null, "", "#L20-L10");
    expect(lineAnchor()).toBeNull();
    history.replaceState(null, "", "");
  });

  it("does not renumber a hostile line number sequence", () => {
    mount([
      { line: 999999, text: "far" },
      { line: 1000000, text: "farther" },
    ]);
    expect(readCodeLines()).toEqual({ text: "", partial: true });
  });

  it("keeps markup-like code as text instead of parsing it", () => {
    document.body.innerHTML = `<div class="react-code-lines"><div class="react-file-line"><span></span></div></div><div class="react-line-numbers"><div data-line-number="1"></div></div>`;
    const span = document.querySelector(".react-file-line span")!;
    span.textContent = "\u202E<img src=x onerror=alert(1)>\u202C";
    expect(document.querySelector(".react-code-lines img")).toBeNull();
    const lines = readCodeLines();
    expect(lines.partial).toBe(false);
    expect(lines.text).toContain("<img src=x onerror=alert(1)>");
    expect(lines.text).toContain("\u202E");
  });

  it("caps hostile selection text without dropping the span", () => {
    const [line] = mount([{ line: 1, text: "a".repeat(30_000) }]);
    const text = line.firstChild!;
    const info = selectionInfo(range(text, 0, text, text.textContent!.length));
    expect(info?.text).toHaveLength(20_000);
    expect(info?.startColumn).toBe(0);
    expect(info?.endColumn).toBe(30_000);
  });
});

describe("GitHub source textarea", () => {
  function overlay(source: string) {
    document.body.innerHTML = '<div id="highlighted-line-menu-positioner"><div class="react-code-lines"></div><textarea id="read-only-cursor-text-area" data-testid="read-only-cursor-text-area" aria-readonly="true"></textarea></div>';
    const area = document.querySelector("textarea")!;
    area.value = source;
    area.focus();
    return area;
  }

  it("maps backwards UTF-16 selections across CRLF, blank lines and emoji", () => {
    const source = "a😀b\r\n\r\n中文value";
    const area = overlay(source);
    area.setSelectionRange(1, 8, "backward");
    expect(textareaSelection(area, source, false)).toEqual({ startLine: 1, startColumn: 1,
      endLine: 3, endColumn: 2, text: "😀b\n\n中文" });
    area.setSelectionRange(2, 3);
    expect(textareaSelection(area, source, false)).toBeNull();
    area.setSelectionRange(3, 3);
    expect(textareaSelection(area, source, false)).toBeNull();
  });

  it("accepts only bytes covered by the observed source prefix", () => {
    const area = overlay("first\nsecond\nlast");
    area.setSelectionRange(6, 12);
    expect(textareaSelection(area, "first\nsecond", true)?.text).toBe("second");
    expect(textareaSelection(area, "first\nsecond", false)).toBeNull();
    expect(textareaSelection(area, "first\ndiffer", true)).toBeNull();
    area.setSelectionRange(13, 17);
    expect(textareaSelection(area, "first\nsecond", true)).toBeNull();
    expect(textareaSelection(area, "", true)).toBeNull();
    area.value = "first\n";
    area.setSelectionRange(0, 5);
    expect(textareaSelection(area, "first", false)?.text).toBe("first");
    area.setSelectionRange(0, 6);
    expect(textareaSelection(area, "first", false)).toBeNull();
  });

  it("rejects unbound, unmarked and duplicate input controls", () => {
    const area = overlay("hello");
    area.setSelectionRange(0, 5);
    const other = document.createElement("textarea");
    other.value = area.value;
    document.body.append(other);
    other.setSelectionRange(0, 5);
    expect(textareaSelection(other, "hello", false)).toBeNull();
    area.setAttribute("aria-readonly", "false");
    expect(textareaSelection(area, "hello", false)).toBeNull();
    area.setAttribute("aria-readonly", "true");
    const duplicate = area.cloneNode(true) as HTMLTextAreaElement;
    area.parentElement!.append(duplicate);
    expect(textareaSelection(area, "hello", false)).toBeNull();
    duplicate.remove();
    document.body.append(area);
    expect(textareaSelection(area, "hello", false)).toBeNull();
  });
});
