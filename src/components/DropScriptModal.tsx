import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { computeDropScript } from "../lib/graphUtils";
import { Definition, Dialog } from "./Primitives";
import { DIALECT_OPTIONS } from "../types/graph";
import type { DataFlowGraph, Dialect, EditState } from "../types/graph";

interface DropScriptModalProps {
  graph: DataFlowGraph;
  edits: EditState;
  onClose: () => void;
  generateScript?: (
    graph: DataFlowGraph,
    targets: string[],
    options: { cascade: boolean; includeDependents: boolean; dialect: Dialect },
  ) => Promise<string>;
  onDownloadScript: (filename: string, content: string) => void;
}

export function DropScriptModal({
  graph,
  edits,
  onClose,
  generateScript,
  onDownloadScript,
}: DropScriptModalProps) {
  const [dialect, setDialect] = useState<Dialect>(graph.dialect);
  const [cascade, setCascade] = useState(false);
  const [includeDependents, setIncludeDependents] = useState(false);
  const [script, setScript] = useState("");
  const [error, setError] = useState("");
  const canCascade = ["postgres", "redshift", "duckdb"].includes(dialect);
  const count = script.match(/^DROP /gm)?.length ?? 0;

  useEffect(() => {
    let active = true;
    setError("");
    setScript("");
    const loader = generateScript
      ? generateScript(graph, edits.droppedIds, { cascade, includeDependents, dialect })
      : Promise.resolve(
          computeDropScript(graph, edits.droppedIds, { cascade, includeDependents, dialect }),
        );
    loader
      .then((text) => {
        if (active) setScript(text);
      })
      .catch(() => {
        if (active) setError("Could not prepare SQL. Review the selected objects and try again.");
      });
    return () => {
      active = false;
    };
  }, [graph, edits.droppedIds, cascade, includeDependents, dialect, generateScript]);

  return (
    <Dialog
      title="Review DROP script"
      subtitle="Preview only. DataFlow does not execute SQL."
      onClose={onClose}
    >
      <div className="dialog-scroll paste-body">
        <div className="inline-note" role="status">
          {edits.droppedIds.length} marked ·{" "}
          <strong>
            {count} DROP {count === 1 ? "statement" : "statements"}
          </strong>
          {cascade && <p>CASCADE may remove additional objects in the database.</p>}
          {!edits.droppedIds.length && (
            <p>Choose an object on the graph and select Mark for DROP to preview its SQL.</p>
          )}
          {error && <p role="alert">{error}</p>}
        </div>
        <div className="drop-options">
          <select
            className="control"
            aria-label="Script dialect"
            value={dialect}
            onChange={(e) => {
              setCascade(false);
              setDialect(e.target.value as Dialect);
            }}
          >
            {DIALECT_OPTIONS.filter((item) => item.value !== "auto").map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
          <label>
            <input
              type="checkbox"
              disabled={!canCascade}
              checked={cascade}
              onChange={(e) => setCascade(e.target.checked)}
            />
            CASCADE
          </label>
          <label>
            <input
              type="checkbox"
              checked={includeDependents}
              onChange={(e) => setIncludeDependents(e.target.checked)}
            />
            Include downstream dependents
          </label>
        </div>
        {script && !!edits.droppedIds.length && <Definition sql={script} label="drop_script.sql" />}
      </div>
      <div className="dialog-footer">
        <button
          type="button"
          className="btn primary"
          disabled={!count}
          onClick={() => onDownloadScript("drop_script.sql", script)}
        >
          <Download /> Save .sql
        </button>
      </div>
    </Dialog>
  );
}
