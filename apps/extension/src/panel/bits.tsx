// SPDX-License-Identifier: MPL-2.0
import type { ReactNode } from "react";
import type { Evidence } from "../shared/graph";
import type { Language } from "../shared/i18n";
import { messages } from "../shared/i18n";

export function Chip({ tone = "neutral", children }: { tone?: "neutral" | "ok" | "warn" | "error"; children: ReactNode }) {
  return <span className={`chip chip-${tone}`}>{children}</span>;
}

export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="section">
      <header className="section-head">
        <h3>{title}</h3>
        {aside}
      </header>
      {children}
    </section>
  );
}

export function EvidenceLine({ evidence, language }: { evidence: Evidence; language: Language }) {
  const t = messages[language];
  const label = t[evidence.kind] ?? evidence.kind;
  return (
    <p className="evidence-line">
      <span className={`dot dot-${evidence.kind}`} aria-hidden />
      <span className="evidence-kind">{label}</span>
      <span className="evidence-method">{evidence.method}</span>
    </p>
  );
}

export function ChoiceBar({ items, label, active, className, onPick }: {
  items: string[]; label: string; active: number; className: "depth" | "scale"; onPick: (index: number) => void;
}) {
  return (
    <div role="radiogroup" className={className === "depth" ? "depth-picker" : "scale-strip"}
      aria-label={label}
      onKeyDown={(event) => {
        const next = { ArrowRight: active + 1, ArrowDown: active + 1, ArrowUp: active - 1, ArrowLeft: active - 1,
          Home: 0, End: items.length - 1 }[event.key];
        if (next == null) return;
        event.preventDefault();
        const index = (next + items.length) % items.length;
        event.currentTarget.querySelectorAll("button")[index]?.focus();
        onPick(index);
      }}>
      {items.map((item, index) => (
        <button key={item} type="button" role="radio" aria-checked={active === index}
          aria-label={className === "depth" ? `${index + 1} ${item}` : item}
          tabIndex={active === index ? 0 : -1} className={className + (active === index ? " active" : "")}
          onClick={() => onPick(index)}>
          {item}
        </button>
      ))}
    </div>
  );
}

export function DepthPicker({ value, onChange, language }: { value: number; onChange: (depth: number) => void; language: Language }) {
  const t = messages[language];
  return <ChoiceBar label={t.depth} active={value - 1} onPick={(index) => onChange(index + 1)}
    className="depth" items={[t.depth1, t.depth2, t.depth3, t.depth4]} />;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function Spinner({ label }: { label: string }) {
  return (
    <div className="spinner" role="status">
      <span className="ring" aria-hidden />
      <span>{label}</span>
    </div>
  );
}

export function kindLabel(kind: string, language: Language): string {
  const labels: Record<string, [string, string]> = {
    domain: ["Domain", "领域"],
    cluster: ["Cluster", "聚类"],
    component: ["Component", "组件"],
    file: ["File", "文件"],
    class: ["Class", "类"],
    function: ["Function", "函数"],
    block: ["Block", "代码块"],
    statement: ["Statement", "语句"],
    expression: ["Expression", "表达式"],
    concept: ["Concept", "概念"],
    explanation: ["Explanation", "解释"],
  };
  const entry = labels[kind] ?? [kind, kind];
  return language === "zh" ? entry[1] : entry[0];
}
