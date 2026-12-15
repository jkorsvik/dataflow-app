import { quantity } from "../lib/format";
import { useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Download,
  FileUp,
  GitCompareArrows,
  Search,
} from "lucide-react";
import type { DataFlowGraph, Dialect } from "../types/graph";
import type { Workspace } from "../lib/workspaces";
import { changesCsv, compareSnapshots, usesStructureOnly, type ChangeKind } from "../lib/snapshots";
import { readGraphSource, readSourceFile, SOURCE_ACCEPT } from "../lib/sources";
import { diffSql } from "../lib/sqlDiff";
import { Definition, Dialog, ObjectIcon } from "./Primitives";

function DefinitionPair({ before, after }: { before?: string | null; after?: string | null }) {
  const diff = useMemo(() => (before && after ? diffSql(before, after) : undefined), [before, after]);
  return (
    <div className="code-pair">
      {before && <Definition sql={before} label="Baseline" diff={diff?.before} />}
      {after && <Definition sql={after} label="Current" diff={diff?.after} />}
    </div>
  );
}

interface Props {
  current: DataFlowGraph;
  name: string;
  open: boolean;
  onClose: () => void;
  saved?: Workspace[];
  onParse?: (text: string, dialect: Dialect, name: string) => Promise<DataFlowGraph>;
  onSave: (name: string, csv: string) => void;
  onSelect: (id: string) => void;
}

const labels = {
  all: "All",
  added: "Added",
  removed: "Removed",
  modified: "Modified",
  downstream: "Downstream",
};
type Category = ChangeKind | "all";

export function CompareDialog({ current, name, open, saved, onClose, onSave, onSelect, onParse }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [baseline, setBaseline] = useState<{ graph: DataFlowGraph; label: string }>();
  const [category, setCategory] = useState<Category>("all");
  const [query, setQuery] = useState("");
  const [detail, setDetail] = useState("");
  const [error, setError] = useState("");
  const [limit, setLimit] = useState(60);
  const [busy, setBusy] = useState(false);
  const changes = useMemo(
    () => (baseline ? compareSnapshots(baseline.graph, current) : []),
    [baseline, current],
  );
  const rows = useMemo(
    () =>
      changes.filter(
        ({ kind, node, details }) =>
          (category === "all" || kind === category) &&
          [node.id, node.full_name, ...details].some((value) =>
            value.toLowerCase().includes(query.toLowerCase().trim()),
          ),
      ),
    [category, query, changes],
  );

  function reset() {
    setCategory("all");
    setQuery("");
    setError("");
    setDetail("");
    setLimit(60);
  }

  async function readFile(file: File) {
    reset();
    setBusy(true);
    try {
      const { graph, snapshot } = await readGraphSource(
        await readSourceFile(file),
        file.name,
        current.dialect,
        onParse,
      );
      if (!snapshot && !graph.nodes.length)
        throw new Error("No objects found. Check that the baseline uses the current SQL dialect.");
      setBaseline({ graph, label: file.name });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;
  const removed = changes.filter((c) => c.kind === "removed").length;
  const noOverlap =
    baseline && removed === baseline.graph.nodes.length && removed > 0 && current.nodes.length > 0;
  return (
    <Dialog
      title="Compare snapshots"
      className="report-dialog compare-dialog"
      subtitle={baseline ? undefined : "Choose an earlier graph to compare with " + name + "."}
      onClose={onClose}
    >
      {!baseline ? (
        <div className="dialog-scroll baseline-picker">
          <div className="compare-sources">
            <div>
              <span>Baseline</span>
              <button className="btn primary" disabled={busy} onClick={() => fileInput.current?.click()}>
                <FileUp />
                {busy ? "Reading…" : "Choose baseline"}
              </button>
            </div>
            <ArrowRight />
            <div>
              <span>Current</span>
              <strong>{name}</strong>
              <small>{quantity(current.nodes.length, "object")}</small>
            </div>
          </div>
          <input
            type="file"
            className="hidden"
            ref={fileInput}
            aria-label="Baseline file"
            accept={onParse ? SOURCE_ACCEPT : ".json"}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) readFile(file);
            }}
          />
          {error && (
            <div role="alert" className="error-bar">
              {error}
            </div>
          )}
          <p>
            Use <b>Export → Graph JSON</b> to capture a baseline.{" "}
            {onParse
              ? "You can also open a dbt manifest or source file in the current dialect."
              : "This offline viewer reads Graph JSON files."}{" "}
            Comparisons stay on this device.
          </p>
          {saved && saved.length > 0 && (
            <section>
              <h3>Saved workspaces</h3>
              {saved.map((w) => (
                <button
                  type="button"
                  key={w.id}
                  disabled={busy}
                  onClick={() => {
                    reset();
                    setBaseline({ graph: w.graph, label: w.label });
                  }}
                >
                  <GitCompareArrows />
                  <span>{w.label}</span>
                  <small>{w.savedAt && new Date(w.savedAt).toLocaleString()}</small>
                  <ChevronRight />
                </button>
              ))}
            </section>
          )}
        </div>
      ) : (
        <>
          <div className="report-toolbar">
            <div className="compared">
              <span title={baseline.label}>
                <small>Baseline</small>
                {baseline.label}
              </span>
              <ArrowRight />
              <span title={name}>
                <small>Current</small>
                {name}
              </span>
            </div>
            <button
              className="btn"
              onClick={() => {
                reset();
                setBaseline(undefined);
              }}
            >
              Change baseline
            </button>
          </div>
          {(usesStructureOnly(baseline.graph) || usesStructureOnly(current)) && (
            <p className="inline-note" role="status">
              Structure only. SQL and descriptive metadata are excluded from this comparison.
            </p>
          )}
          {(noOverlap ||
            baseline.graph.dialect !== current.dialect ||
            baseline.graph.warnings.length > 0 ||
            current.warnings.length > 0) && (
            <p className="inline-note" role="status">
              {noOverlap
                ? "No object IDs match. Check that both snapshots describe the same project."
                : baseline.graph.dialect !== current.dialect
                  ? "These snapshots use different SQL dialects. IDs and parser output may differ."
                  : "One or both graphs have parser warnings. Some dependencies may be missing."}
            </p>
          )}
          <div className="search-modes change-categories">
            {(Object.keys(labels) as Category[]).map((key) => (
              <button
                key={key}
                data-kind={key}
                aria-pressed={category === key}
                onClick={() => {
                  setCategory(key);
                  setDetail("");
                  setLimit(60);
                }}
              >
                {labels[key]}{" "}
                <span>{key === "all" ? changes.length : changes.filter((c) => c.kind === key).length}</span>
              </button>
            ))}
          </div>
          {!!changes.length && (
            <div className="report-filters">
              <label className="inline-search">
                <Search />
                <input
                  type="search"
                  value={query}
                  aria-label="Search changes"
                  placeholder="Find an object, column or change"
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setLimit(60);
                  }}
                />
              </label>
              <button
                className="btn primary"
                disabled={!rows.length}
                onClick={() => onSave("lineage-changes.csv", changesCsv(rows))}
              >
                <Download /> Export CSV
              </button>
            </div>
          )}
          <div className="dialog-scroll report-rows change-list" key={category}>
            {!rows.length && (
              <p className="empty-message">
                {changes.length
                  ? "No changes match these filters."
                  : "No changes found across " +
                    quantity(current.nodes.length, "object") +
                    " and recorded dependencies."}
              </p>
            )}
            {rows.slice(0, limit).map(({ node, kind, details, before, after }) => (
              <div key={node.id}>
                <button
                  type="button"
                  className="change-row"
                  aria-expanded={detail === node.id}
                  onClick={() => setDetail((d) => (d === node.id ? "" : node.id))}
                >
                  {detail === node.id ? <ChevronDown /> : <ChevronRight />}
                  <span className="status-tag" data-kind={kind}>
                    {labels[kind]}
                  </span>
                  <span className="report-name">
                    <ObjectIcon type={node.type} />
                    <span>{node.full_name}</span>
                  </span>
                  <span>
                    {details[0]}
                    {details.length > 1 && "  +" + (details.length - 1)}
                  </span>
                </button>
                {detail === node.id && (
                  <div className="change-detail">
                    <ul>
                      {details.map((d, i) => (
                        <li key={i}>{d}</li>
                      ))}
                    </ul>
                    {before?.definition !== after?.definition && (
                      <DefinitionPair before={before?.definition} after={after?.definition} />
                    )}
                    {after && (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          onSelect(node.id);
                          onClose();
                        }}
                      >
                        Inspect in current graph <ArrowRight />
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
            {rows.length > limit && (
              <button type="button" className="btn ghost" onClick={() => setLimit((n) => n + 60)}>
                Show more changes
              </button>
            )}
          </div>
          <p className="dialog-footer note">
            Matched by object ID. Downstream objects are unchanged and may be affected. No row data was
            compared.
          </p>
        </>
      )}
    </Dialog>
  );
}
