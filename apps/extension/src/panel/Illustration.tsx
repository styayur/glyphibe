// SPDX-License-Identifier: MPL-2.0
import { useState } from "react";
import type { SemanticPart } from "../shared/learning";
import type { Language } from "../shared/i18n";

const operations: Record<string, (x: number, n: number) => boolean | number> = {
  "+": (x, n) => x + n, "-": (x, n) => x - n, "*": (x, n) => x * n,
  "<": (x, n) => x < n, "<=": (x, n) => x <= n, ">": (x, n) => x > n,
  ">=": (x, n) => x >= n, "==": (x, n) => x === n, "!=": (x, n) => x !== n,
};

// Require an entire supported shape plus independent operand roles from the
// parser. No evaluation, generated code, source lookups or property traversal.
export function illustration(parts: SemanticPart[]) {
  const steps = parts.filter(p => ["step", "branch", "loop", "output"].includes(p.kind));
  if (steps.length !== 1) return null;
  const step = steps[0];
  if (step.text.length > 240) return null;
  const branch = step.kind === "branch";
  const match = branch
    ? /^()([a-zA-Z_]\w*)\s*(<=|>=|==|!=|<|>)\s*(-?(?:0|[1-9]\d?))$/.exec(step.text.trim())
    : /^(?:(?:let |const |var )?([a-zA-Z_]\w*)\s*=\s*|return\s+)([a-zA-Z_]\w*)\s*([+*-])\s*((?:0|[1-9]\d?));?$/.exec(step.text.trim());
  if (!match || step.span.start_line !== step.span.end_line) return null;
  const [, target, input, op, value] = match;
  const observed = (kind: string, text: string) => parts.some(p => p.kind === kind && p.text === text &&
    p.span.path === step.span.path && p.span.start_line === step.span.start_line);
  if (!observed("read", input) || !observed("operator", op) || (target && !observed("write", target))) return null;
  return { input, target, op, n: Number(value), line: step.span.start_line, branch };
}

export function Illustration({ parts, language }: { parts: SemanticPart[]; language: Language }) {
  const [open, setOpen] = useState(false);
  const [x, setX] = useState(2);
  const spec = illustration(parts);
  if (!spec) return null;
  const zh = language === "zh";
  const { input, target, op, n, line, branch } = spec;
  const label = (v: number | boolean) => typeof v === "number" ? String(v)
    : v ? (zh ? "条件成立" : "Condition true") : (zh ? "条件不成立" : "Condition false");
  const result = (v: number) => operations[op](v, n);
  const title = branch ? (zh ? "哪一边成立？" : "When is the condition true?")
    : (zh ? "改变输入会怎样？" : "What changes with the input?");
  return <details className="illustration" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{title}</summary>
    {open && <>
      <p className="note">{zh ? "示例假设普通整数运算。没有执行代码，实际类型和值未知。"
        : "Example using ordinary integers. No code ran. Actual types and values are unknown."} · L{line}</p>
      <label>{input} = {x}
        <input type="range" min={-100} max={100} value={x} aria-label={input} onChange={e => setX(Number(e.target.value))} />
      </label>
      <output>{x} {op} {n} → {target && target + " = "}{label(result(x))}</output>
      <div className="actions">
        {(branch ? [n - 1, n, n + 1] : [x - 1, x, x + 1]).filter(v => Math.abs(v) <= 100).map(v =>
          <button key={v} type="button" aria-pressed={v === x} onClick={() => setX(v)}>
            {v} → {label(result(v))}
          </button>)}
      </div>
    </>}
  </details>;
}
