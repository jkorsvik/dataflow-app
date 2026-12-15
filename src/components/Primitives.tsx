import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import brand from "../brand.svg";
import {
  Box,
  Braces,
  ChartNoAxesCombined,
  Check,
  Copy,
  Database,
  Eye,
  FileStack,
  Layers3,
  Moon,
  PanelsTopLeft,
  Sun,
  Table2,
  X,
  type LucideIcon,
} from "lucide-react";
import { tokenizeSql } from "../lib/sqlHighlight";
import type { ReviewToken } from "../lib/sqlDiff";
import { NODE_TYPE_META } from "../lib/graphUtils";
import type { GraphNode, NodeType } from "../types/graph";

const metricFields = [
  ["metric_type", "Metric type"],
  ["agg", "Aggregation"],
  ["input_field", "Input field"],
  ["measure", "Measure"],
  ["input_metric", "Input metric"],
  ["input_metrics", "Inputs"],
  ["numerator", "Numerator"],
  ["denominator", "Denominator"],
  ["base_metric", "Base metric"],
  ["conversion_metric", "Conversion metric"],
  ["window", "Window"],
  ["grain_to_date", "Grain to date"],
  ["filter", "Filter"],
] as const;

export function MetricDefinition({ node }: { node: GraphNode }) {
  const details = metricFields.flatMap(([key, title]) => {
    const value = node.metadata?.[key];
    return typeof value === "string" && value.trim() ? [{ title, value }] : [];
  });
  const expression = node.definition === node.metadata?.input_field ? null : node.definition;
  if (!expression && !details.length) return <p>No metric definition recorded.</p>;
  return (
    <div className="metric-definition">
      {!!details.length && (
        <dl>
          {details.map(({ title, value }) => (
            <div key={title}>
              <dt>{title}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {expression && <Definition sql={expression} label="Expression" />}
    </div>
  );
}

export function Brand({ onHome, version }: { onHome?: () => void; version?: string }) {
  const mark = (
    <>
      <img alt="" className="brand-mark" width="32" height="32" src={brand} />
      <span>DataFlow{version && <small className="app-version">v{version}</small>}</span>
    </>
  );
  return onHome ? (
    <button
      type="button"
      className="brand"
      title="DataFlow home"
      aria-label="DataFlow home"
      onClick={onHome}
    >
      {mark}
    </button>
  ) : (
    <div className="brand">{mark}</div>
  );
}

export function ThemeButton({ isDark, onToggleTheme }: { isDark: boolean; onToggleTheme: () => void }) {
  const title = isDark ? "Switch to light theme" : "Switch to dark theme";
  return (
    <button
      type="button"
      className="btn icon ghost"
      title={title}
      aria-label={title}
      onClick={onToggleTheme}
    >
      {isDark ? <Sun /> : <Moon />}
    </button>
  );
}

const typeIcons: Partial<Record<NodeType, LucideIcon>> = {
  dbt_source: Database,
  datasource: Database,
  dbt_exposure: PanelsTopLeft,
  dbt_metric: ChartNoAxesCombined,
  dbt_model: Box,
  dbt_snapshot: FileStack,
  materialized_view: Layers3,
  view: Eye,
  base_view: Eye,
  cte: Braces,
};

export function ObjectIcon({ type }: { type: NodeType }) {
  const Icon = typeIcons[type] ?? Table2;
  return (
    <span className="object-icon" data-type={type} title={NODE_TYPE_META[type]?.label ?? type}>
      <Icon aria-hidden="true" />
    </span>
  );
}

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  subtitle?: ReactNode;
  hideHeading?: boolean;
}

export function Dialog({ title, onClose, children, className = "", subtitle, hideHeading }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    el.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={"df-dialog " + className}
      aria-labelledby={heading}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="dialog-content">
        {hideHeading ? (
          <h2 id={heading} className="sr-only">
            {title}
          </h2>
        ) : (
          <div className="dialog-heading">
            <div className="min-w-0">
              <h2 id={heading}>{title}</h2>
              {subtitle && <div className="dialog-subtitle">{subtitle}</div>}
            </div>
            <button type="button" className="btn ghost icon" onClick={onClose} aria-label="Close dialog">
              <X />
            </button>
          </div>
        )}
        {children}
      </div>
    </dialog>
  );
}

interface DefinitionProps {
  sql: string;
  label?: string;
  highlight?: string;
  diff?: ReviewToken[];
}

export function Definition({ sql, label, highlight, diff }: DefinitionProps) {
  const [status, setStatus] = useState("");
  const block = useRef<HTMLPreElement>(null);
  const tokens = useMemo<ReviewToken[]>(() => diff ?? tokenizeSql(sql), [sql, diff]);
  const pattern = useMemo(
    () =>
      highlight
        ? new RegExp(
            "(?<![\\p{L}\\p{N}_$])(" +
              highlight.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
              ")(?![\\p{L}\\p{N}_$])",
            "giu",
          )
        : null,
    [highlight],
  );
  useEffect(() => {
    const pre = block.current;
    const match = pre?.querySelector("mark, del, ins");
    if (!pre || !match) return;
    // Move the code only. Scrolling the page would hide the active trace step.
    const top = match.getBoundingClientRect().top - pre.getBoundingClientRect().top;
    if (top < 0 || top > pre.clientHeight - 28) pre.scrollTop += top - pre.clientHeight / 3;
  }, [tokens, pattern]);
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(""), 1800);
    return () => clearTimeout(timer);
  }, [status]);

  return (
    <div className="definition">
      <div>
        <span>{label || "Definition"}</span>
        <button
          className="btn ghost"
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(sql);
              setStatus("Copied");
            } catch {
              setStatus("Select text to copy");
            }
          }}
        >
          {status === "Copied" ? <Check /> : <Copy />} {status || "Copy"}
        </button>
      </div>
      <pre tabIndex={0} ref={block}>
        <code>
          {tokens.map(({ kind, text, change }, i) => (
            <span className={"sql-" + kind} key={i}>
              {change === "removed" ? (
                <del>{text}</del>
              ) : change === "added" ? (
                <ins>{text}</ins>
              ) : pattern ? (
                text.split(pattern).map((part, j) => (j % 2 ? <mark key={j}>{part}</mark> : part))
              ) : (
                text
              )}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}
