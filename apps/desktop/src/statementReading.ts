// SPDX-License-Identifier: MPL-2.0
type Name = { name: string };
type Statement = {
  kind: string;
  text: string;
  span: { start_line: number; end_line: number };
  reads: Name[];
  writes: Name[];
  calls: Name[];
};

// Only explain a complete, single Python statement corroborated by the parser.
// A compound expression, an alias or a missing operand needs the raw evidence.
export function statementReading(path: string, statement: Statement, declarations: Name[]) {
  const { kind, span, text, reads, writes, calls } = statement;
  if (!path.endsWith(".py") || span.start_line !== span.end_line || text.length > 240) return null;
  const read = (name: string) => reads.some(r => r.name === name);
  if (kind === "assignment" && calls.length === 1) {
    const call = /^([a-zA-Z_]\w*)\s*=\s*([a-zA-Z_]\w*)\(\s*([a-zA-Z_]\w*)\s*\)$/.exec(text.trim());
    if (!call) return null;
    const [, target, callee, input] = call;
    if (calls[0].name !== callee || !read(input) ||
        ![...declarations, ...writes].some(w => w.name === target)) return null;
    return { kind: "call", target, callee, input } as const;
  }
  if (kind !== "return" || calls.length || writes.length) return null;
  const choice = /^return\s+([a-zA-Z_]\w*)\s+if\s+\1\s*(>=|<=|>|<)\s*(-?(?:0|[1-9]\d?))\s+else\s+(-?(?:0|[1-9]\d?))$/.exec(text.trim());
  if (!choice || !read(choice[1])) return null;
  const [, input, op, threshold, fallback] = choice;
  const n = Number(threshold);
  const examples = [n - 1, n, n + 1].map(value => {
    const matches = op === ">" ? value > n : op === ">=" ? value >= n :
      op === "<" ? value < n : value <= n;
    return { value, matches, result: matches ? value : Number(fallback) };
  });
  return { kind: "choice", input, op, threshold, fallback, examples } as const;
}
