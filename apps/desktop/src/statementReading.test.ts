// SPDX-License-Identifier: MPL-2.0
import { expect, it } from "vitest";
import { statementReading } from "./statementReading";

const x = { name: "x" };
const call = {
  kind: "assignment", text: "y = f(x)", span: { start_line: 3, end_line: 3 },
  reads: [x], writes: [{ name: "y" }], calls: [{ name: "f" }],
};
const choice = { ...call, kind: "return", text: "return x if x >= -1 else 5", writes: [], calls: [] };

it("requires direct input, call and destination evidence", () => {
  expect(statementReading("a.py", call, [])).toEqual({ kind: "call", target: "y", input: "x", callee: "f" });
  for (const change of [{ reads: [] }, { writes: [] }, { calls: [{ name: "g" }] },
    { text: "y = f(g(x))" }, { text: "y = f(x) + 1" }, { span: { start_line: 3, end_line: 4 } }]) {
    expect(statementReading("a.py", { ...call, ...change }, [])).toBeNull();
  }
});

it.each([
  [">=", [5, -1, 0]], [">", [5, 5, 0]], ["<=", [-2, -1, 5]], ["<", [-2, 5, 5]],
] as const)("compares both sides and equality for %s", (op, expected) => {
  const reading = statementReading("a.py", { ...choice, text: choice.text.replace(">=", op) }, []);
  expect(reading?.kind === "choice" && reading.examples.map(e => e.result)).toEqual(expected);
});

it("does not guess from a lookalike, missing read or another grammar", () => {
  for (const text of ["return y if x > 0 else 0", "return x if x > 0 else f()", "return x if x > 0 else 0 + 1"]) {
    expect(statementReading("a.py", { ...choice, text }, [])).toBeNull();
  }
  expect(statementReading("a.py", { ...choice, reads: [] }, [])).toBeNull();
  expect(statementReading("a.js", choice, [])).toBeNull();
});
