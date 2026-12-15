import { quantity } from "../lib/format";
import { useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Download, Route, Search } from "lucide-react";
import { NODE_TYPE_META } from "../lib/graphUtils";
import {
  filterImpact,
  impactCsv,
  impactPath,
  impactReport,
  type Direction,
  type ImpactFilters,
} from "../lib/lineageAnalysis";
import type { DataFlowGraph, PathsBetweenResult } from "../types/graph";
import { Dialog, ObjectIcon } from "./Primitives";

interface Props {
  open: boolean;
  graph: DataFlowGraph;
  origin: string;
  initialDirection: Direction;
  onClose: () => void;
  onSave: (filename: string, csv: string) => void;
  onPath: (path: PathsBetweenResult, target: string) => void;
}

export function ImpactDialog({ open, graph, origin, initialDirection, onSave, onPath, onClose }: Props) {
  const [direction, setDirection] = useState(initialDirection);
  const [filters, setFilters] = useState<ImpactFilters>({});
  const [limit, setLimit] = useState(80);
  const reports = useMemo(
    () => ({
      upstream: impactReport(graph, origin, "upstream"),
      downstream: impactReport(graph, origin, "downstream"),
    }),
    [graph, origin],
  );
  const report = reports[direction];
  if (!open) return null;
  const types = [...new Set(report.rows.map((row) => row.node.type))].sort();
  const owners = [...new Set(report.rows.map((row) => row.owner).filter(Boolean))].sort();
  const results = filterImpact(report.rows, filters);
  const direct = results.filter((row) => row.hops === 1).length;
  const change = (f: ImpactFilters) => {
    setFilters(f);
    setLimit(80);
  };

  return (
    <Dialog title="Impact analysis" subtitle={origin} className="report-dialog" onClose={onClose}>
      <div className="report-toolbar">
        <div className="segment">
          {(["upstream", "downstream"] as const).map((d) => (
            <button
              key={d}
              aria-pressed={direction === d}
              onClick={() => {
                setDirection(d);
                change({});
              }}
            >
              {d === "upstream" ? (
                <>
                  <ArrowLeft /> Upstream
                </>
              ) : (
                <>
                  Downstream <ArrowRight />
                </>
              )}
              <span>{reports[d].rows.length}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          className="btn primary"
          disabled={!results.length}
          onClick={() => onSave(direction + "-impact.csv", impactCsv(report, results))}
        >
          <Download /> Export CSV
        </button>
      </div>
      <div className="report-filters">
        <label className="inline-search">
          <Search />
          <input
            type="search"
            aria-label="Filter impact"
            placeholder="Find an object or owner"
            value={filters.query ?? ""}
            onChange={(e) => change({ ...filters, query: e.target.value })}
          />
        </label>
        <select
          className="control"
          value={filters.depth ?? "all"}
          aria-label="Distance"
          onChange={(e) => change({ ...filters, depth: e.target.value as ImpactFilters["depth"] })}
        >
          <option value="all">All distances</option>
          <option value="direct">Direct only</option>
          <option value="indirect">Indirect only</option>
        </select>
        <select
          className="control"
          value={filters.type ?? ""}
          aria-label="Object type"
          onChange={(e) => change({ ...filters, type: e.target.value })}
        >
          <option value="">All types</option>
          {types.map((t) => (
            <option value={t} key={t}>
              {NODE_TYPE_META[t]?.label}
            </option>
          ))}
        </select>
        {owners.length > 0 && (
          <select
            className="control"
            value={filters.owner ?? ""}
            aria-label="Owner"
            onChange={(e) => change({ ...filters, owner: e.target.value })}
          >
            <option value="">All owners</option>
            {owners.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        )}
      </div>
      <div className="report-summary" role="status">
        {results.length} of {quantity(report.rows.length, "object")} · {direct} direct ·{" "}
        {results.length - direct} indirect
        {results.length < report.rows.length && (
          <button className="text-action" onClick={() => change({})}>
            Clear filters
          </button>
        )}
      </div>
      <div className="dialog-scroll report-rows" key={direction}>
        {!results.length ? (
          <div className="empty-message">
            {report.rows.length
              ? "No objects match these filters."
              : "No " + direction + " links recorded for this object."}
          </div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Object</th>
                <th>Type</th>
                {Boolean(owners.length) && <th>Owner</th>}
                <th>Hops</th>
                <th>Evidence</th>
              </tr>
            </thead>
            <tbody>
              {results.slice(0, limit).map(({ node, owner, hops }) => (
                <tr key={node.id}>
                  <td>
                    <div className="report-name">
                      <ObjectIcon type={node.type} />
                      <span>{node.full_name}</span>
                    </div>
                  </td>
                  <td>{NODE_TYPE_META[node.type]?.label}</td>
                  {Boolean(owners.length) && <td>{owner || "—"}</td>}
                  <td>{hops}</td>
                  <td>
                    <button
                      type="button"
                      className="btn ghost compact"
                      aria-label={"Show path to " + node.full_name}
                      onClick={() => onPath(impactPath(graph, report, node.id), node.id)}
                    >
                      <Route /> Show path
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {results.length > limit && (
          <button className="btn ghost" onClick={() => setLimit((n) => n + 80)}>
            Show more objects
          </button>
        )}
      </div>
      <div className="dialog-footer note">
        Uses the full graph. Hops measure the shortest recorded path. A dependency indicates possible
        impact.
      </div>
    </Dialog>
  );
}
