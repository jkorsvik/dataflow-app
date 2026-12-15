import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { Dialog } from "./Primitives";
import { DIALECT_OPTIONS } from "../types/graph";
import type { Dialect } from "../types/graph";

interface PasteSqlModalProps {
  defaultDialect: Dialect;
  onClose: () => void;
  onSubmit: (sql: string, dialect: Dialect) => void;
  loading: boolean;
  error?: string;
}

export function PasteSqlModal({ defaultDialect, onClose, onSubmit, loading, error }: PasteSqlModalProps) {
  const [text, setText] = useState("");
  const [dialect, setDialect] = useState(defaultDialect);
  const submit = () => {
    if (text.trim() && !loading) onSubmit(text, dialect);
  };
  return (
    <Dialog
      title="Paste a query or manifest"
      subtitle="SQL, Denodo VQL and dbt manifests are parsed on this device."
      onClose={onClose}
      className="paste-dialog"
    >
      <div className="dialog-scroll paste-body">
        <label>
          Dialect
          <select
            className="control"
            value={dialect}
            onChange={(e) => setDialect(e.target.value as Dialect)}
          >
            {DIALECT_OPTIONS.map(({ value, label }) => (
              <option value={value} key={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <textarea
          data-autofocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="SQL, VQL, or dbt manifest"
          spellCheck={false}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") submit();
          }}
          placeholder="CREATE VIEW daily_sales AS SELECT order_day, SUM(amount) AS revenue FROM orders GROUP BY order_day;"
        />
        {error && (
          <div role="alert" className="error-bar">
            {error}
          </div>
        )}
      </div>
      <div className="dialog-footer">
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        <button className="btn primary" disabled={!text.trim() || loading} onClick={submit}>
          {loading ? "Reading…" : "Explore lineage"} <ArrowRight />
        </button>
      </div>
    </Dialog>
  );
}
