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

export function DepthPicker({ value, onChange, language }: { value: number; onChange: (depth: number) => void; language: Language }) {
  const t = messages[language];
  const labels = [t.depth1, t.depth2, t.depth3, t.depth4];
  return (
    <div className="depth-picker" role="radiogroup" aria-label={t.depth}>
      {labels.map((label, index) => (
        <button
          key={label}
          type="button"
          role="radio"
          aria-checked={value === index + 1}
          className={value === index + 1 ? "depth active" : "depth"}
          onClick={() => onChange(index + 1)}
          title={label}
        >
          {index + 1}
        </button>
      ))}
    </div>
  );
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
