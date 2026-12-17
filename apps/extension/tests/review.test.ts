// SPDX-License-Identifier: MPL-2.0
import { expect, it } from "vitest";
import { checkHunks, comparison, pullLocation } from "../src/shared/review";
import { illustration } from "../src/panel/Illustration";
import type { SemanticPart } from "../src/shared/learning";

it("only accepts a GitHub files page and safe paths in a pinned comparison", () => {
  expect(pullLocation("https://github.com/a/b/pull/1/files#diff-1")?.number).toBe("1");
  for (const url of ["https://github.com.evil/a/b/pull/1/files", "https://github.com/a/b/pull/0/files",
    "https://github.com/a/b/pull/1", "https://github.com/../b/pull/1/files"]) expect(pullLocation(url)).toBeNull();
  const input = { merge_base_commit: { sha: "b".repeat(40) },
    files: ["a.py", "../a.py", "unsafe\nname.py", "a/./b", "a\u202eb"].map(filename => ({ filename, status: "modified" })) };
  expect(() => comparison(input, "main", "g")).toThrow();
  const result = comparison(input, "a".repeat(40), "g");
  expect(result.files).toEqual([{ before: "a.py", after: "a.py", patch: null }]);
  expect(result.omitted).toBe(true);
});

it("checks both coordinates and text before choosing changed lines", () => {
  expect(checkHunks("@@ -0,0 +1 @@\n+x", "", "x")).toEqual([0, 1]);
  expect(checkHunks("@@ -1 +0,0 @@\n-x", "x\n", "")).toEqual([1, 0]);
  const patch = "@@ -1,2 +1,2 @@\n a\n-b\n+c";
  expect(checkHunks(patch, "a\nb", "a\nc")).toEqual([2, 2]);
  expect(checkHunks(patch, "a\nb", "a\nd")).toBeNull();
  expect(checkHunks(patch, "z\nb", "a\nc")).toBeNull();
  expect(checkHunks(patch + "\n+c", "a\nb", "a\nc")).toBeNull();
  expect(checkHunks(patch + "\n" + patch, "a\nb", "a\nc")).toBeNull();
  expect(checkHunks("@@ -0,0 +1 @@\n+", "", "")).toBeNull();
});

it("refuses illustrative expressions without independent roles and rejects executable text", () => {
  const part = (kind: string, text: string) => ({ kind, text, span: { path: "a.py", start_line: 1, end_line: 1 } } as SemanticPart);
  const evidence = [part("read", "x"), part("operator", "*"), part("write", "y")];
  expect(illustration([part("step", "y = x * 3"), ...evidence])?.n).toBe(3);
  expect(illustration([part("step", "y = x * 3")])).toBeNull();
  for (const text of ["y = x * 3; run()", "y = eval(x) * 3", "y = x ** 3", "y = x * 10e30", "z = x * 3"])
    expect(illustration([part("step", text), ...evidence])).toBeNull();
});
