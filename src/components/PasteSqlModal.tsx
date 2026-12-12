import React, { useState } from "react";
import { X } from "lucide-react";
import type { Dialect } from "../types/graph";

interface PasteSqlModalProps {
  open: boolean;
  defaultDialect: Dialect;
  onClose: () => void;
  onSubmit: (sql: string, dialect: Dialect) => void;
}

export const PasteSqlModal: React.FC<PasteSqlModalProps> = ({
  open,
  defaultDialect,
  onClose,
  onSubmit,
}) => {
  const [text, setText] = useState("");
  const [dialect, setDialect] = useState<Dialect>(defaultDialect);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl border border-[var(--df-border-strong)] bg-[var(--df-surface)] shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[var(--df-border)] flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[var(--df-text)]">
            Paste SQL, VQL, dbt SQL, or manifest.json
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md hover:bg-[var(--df-surface-2)] text-[var(--df-text-subtle)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-[var(--df-text-muted)]">Dialect</span>
            <select
              value={dialect}
              onChange={(e) => setDialect(e.target.value as Dialect)}
              className="h-8 px-2.5 rounded-lg border border-[var(--df-border-strong)] bg-[var(--df-surface)] text-xs text-[var(--df-text)] outline-none"
            >
              <option value="auto">Auto Detect</option>
              <option value="denodo">Denodo VQL</option>
              <option value="dbt">dbt (SQL / Manifest)</option>
              <option value="postgres">PostgreSQL</option>
              <option value="snowflake">Snowflake</option>
              <option value="redshift">Redshift</option>
              <option value="bigquery">BigQuery</option>
              <option value="duckdb">DuckDB</option>
              <option value="spark">Spark / Databricks</option>
              <option value="clickhouse">ClickHouse</option>
              <option value="trino">Trino / Presto</option>
              <option value="mysql">MySQL</option>
              <option value="tsql">T-SQL</option>
              <option value="oracle">Oracle</option>
              <option value="sqlite">SQLite</option>
            </select>
          </div>

          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={12}
            autoFocus
            placeholder="CREATE VIEW mart_sales AS SELECT * FROM stg_orders JOIN dim_customers ON ...;"
            className="w-full p-3 rounded-xl border border-[var(--df-border-strong)] bg-[var(--df-code-bg)] text-slate-200 font-mono text-xs leading-relaxed outline-none focus:border-[var(--df-accent)]"
          />
        </div>

        <div className="px-4 py-3 border-t border-[var(--df-border)] bg-[var(--df-surface-2)] flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3 rounded-lg border border-[var(--df-border-strong)] bg-[var(--df-surface)] text-xs font-medium text-[var(--df-text)]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!text.trim()}
            onClick={() => {
              onSubmit(text, dialect);
              onClose();
            }}
            className="h-8 px-4 rounded-lg bg-[var(--df-accent)] disabled:opacity-50 text-white text-xs font-medium"
          >
            Parse &amp; Visualize
          </button>
        </div>
      </div>
    </div>
  );
};
