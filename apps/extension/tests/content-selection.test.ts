// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { readCodeLines, selectionInfo } from "../src/content/content";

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

  it("ignores selections outside the code container", () => {
    mount([{ line: 1, text: "alpha" }]);
    const outside = document.createElement("p");
    outside.textContent = "not code";
    document.body.append(outside);
    expect(selectionInfo(range(outside.firstChild!, 0, outside.firstChild!, 3))).toBeNull();
  });
});
