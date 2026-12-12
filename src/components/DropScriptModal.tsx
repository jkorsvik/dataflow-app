import React, { useEffect, useMemo, useState } from "react";
import { Check, Copy, Download, X } from "lucide-react";
import { computeDropScript } from "../lib/graphUtils";
import { tokenizeSql, type SqlTokenKind } from "../lib/sqlHighlight";
import type { DataFlowGraph, Dialect, EditState } from "../types/graph";

interface DropScriptModalProps {
  open: boolean;
  graph: DataFlowGraph;
  edits: EditState;
  onClose: () => void;
  generateScript?: (
    graph: DataFlowGraph,
    targets: string[],
    options: { cascade: boolean; includeDependents: boolean; dialect: Dialect },
  ) => Promise<string>;
  onDownloadScript?: (filename: string, content: string) => void;
}

const TOKEN_CLASSES: Record<SqlTokenKind, string> = {
  kw: "text-sky-300 font-semibold",
  str: "text-emerald-300",
  num: "text-rose-300",
  cmt: "text-slate-500 italic",
  jinja: "text-teal-300 font-semibold",
  plain: "text-slate-200",
};

export const DropScriptModal: React.FC<DropScriptModalProps> = ({
  open,
  graph,
  edits,
  onClose,
  generateScript,
  onDownloadScript,
}) => {
  const [dialect, setDialect] = useState<Dialect>(graph.dialect);
  const [cascade, setCascade] = useState(false);
  const [includeDependents, setIncludeDependents] = useState(true);
  const [script, setScript] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setDialect(graph.dialect);
  }, [graph.dialect]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const loader = generateScript
      ? generateScript(graph, edits.droppedIds, { cascade, includeDependents, dialect })
      : Promise.resolve(computeDropScript(graph, edits.droppedIds, { cascade, includeDependents, dialect }));
    loader.then((text) => {
      if (active) setScript(text);
    });
    return () => {
      active = false;
    };
  }, [open, graph, edits.droppedIds, cascade, includeDependents, dialect, generateScript]);

  const tokens = useMemo(() => tokenizeSql(script), [script]);

  if (!open) return null;

  const handleDownload = () => {
    if (onDownloadScript) {
      onDownloadScript("drop_script.sql", script);
      return;
    }
    const blob = new Blob([script], { type: "text/sql" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "drop_script.sql";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl border border-[var(--df-border-strong)] bg-[var(--df-surface)] shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[var(--df-border)] flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[var(--df-text)]">
            Impact &amp; DROP Script Generator
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md hover:bg-[var(--df-surface-2)] text-[var(--df-text-subtle)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-3">
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-800 dark:text-amber-300">
            <strong>{edits.droppedIds.length}</strong> object(s) marked for DROP ·{" "}
            <strong>{edits.addedNodes.length}</strong> added node(s) ·{" "}
            <strong>{edits.addedEdges.length}</strong> added edge(s) ·{" "}
            <strong>{edits.removedEdges.length}</strong> removed edge(s)
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--df-text)]">
            <select
              value={dialect}
              onChange={(e) => setDialect(e.target.value as Dialect)}
              className="h-8 px-2.5 rounded-lg border border-[var(--df-border-strong)] bg-[var(--df-surface)] text-xs outline-none"
            >
              <option value="postgres">PostgreSQL / Standard</option>
              <option value="snowflake">Snowflake</option>
              <option value="redshift">Redshift</option>
              <option value="denodo">Denodo VQL</option>
              <option value="duckdb">DuckDB</option>
              <option value="spark">Spark / Databricks</option>
              <option value="clickhouse">ClickHouse</option>
              <option value="trino">Trino</option>
              <option value="mysql">MySQL</option>
              <option value="tsql">T-SQL (SQL Server)</option>
              <option value="oracle">Oracle</option>
            </select>

            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={cascade}
                onChange={(e) => setCascade(e.target.checked)}
                className="accent-[var(--df-accent)]"
              />
              <span>CASCADE</span>
            </label>

            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeDependents}
                onChange={(e) => setIncludeDependents(e.target.checked)}
                className="accent-[var(--df-accent)]"
              />
              <span>Include downstream dependents</span>
            </label>
          </div>

          <pre className="p-3 rounded-xl bg-[var(--df-code-bg)] text-[var(--df-code-text)] text-[11px] leading-relaxed font-mono overflow-x-auto max-h-80">
            {tokens.map((tok, idx) =>
              tok.kind === "plain" ? (
                <React.Fragment key={idx}>{tok.text}</React.Fragment>
              ) : (
                <span key={idx} className={TOKEN_CLASSES[tok.kind]}>
                  {tok.text}
                </span>
              ),
            )}
          </pre>
        </div>

        <div className="px-4 py-3 border-t border-[var(--df-border)] bg-[var(--df-surface-2)] flex justify-end gap-2">
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(script);
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            }}
            className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg border border-[var(--df-border-strong)] bg-[var(--df-surface)] text-xs font-medium text-[var(--df-text)]"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? "Copied" : "Copy Script"}</span>
          </button>

          <button
            type="button"
            onClick={handleDownload}
            className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg bg-[var(--df-accent)] text-white text-xs font-medium"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Save .sql</span>
          </button>
        </div>
      </div>
    </div>
  );
};
