import { quantity } from "../lib/format";
import { ArrowLeft, ChevronRight, Columns3, Eye, Route } from "lucide-react";
import type { DiagramSubset } from "../lib/architectureMetrics";
import type { ColumnTraceResult, DataFlowGraph, PathsBetweenResult } from "../types/graph";

interface Props {
  graph: DataFlowGraph;
  subset: DiagramSubset | null;
  returnTo: string;
  trace: ColumnTraceResult | null;
  path: PathsBetweenResult | null;
  revealed: string | null;
  onBack: () => void;
  onSelect: (id: string) => void;
}

export function ScopeBar({ graph, trace, path, returnTo, subset, revealed, onBack, onSelect }: Props) {
  const names = new Map(graph.nodes.map((n) => [n.id, n.label]));
  return (
    <nav className="scope-bar" aria-label="Temporary graph view">
      <button className="btn" onClick={onBack}>
        <ArrowLeft /> Back to {returnTo} <kbd>Esc</kbd>
      </button>
      {subset && (
        <>
          <Route />
          <strong>{subset.title}</strong>
          <span>
            {quantity(subset.nodes.length, "object")} · {quantity(subset.edges.length, "link")}
          </span>
        </>
      )}
      {trace && (
        <>
          <Columns3 />
          <strong>Column lineage</strong>
          <code title={trace.origin.join(".")}>
            <span className="trace-prefix">{trace.origin[0]}.</span>
            {trace.origin[1]}
          </code>
        </>
      )}
      {path && (
        <>
          <Route />
          <strong>{path.ordered ? "Shortest path" : "Connected paths"}</strong>
          {path.node_ids.map((id, i) => (
            <span key={id}>
              {!!i && path.ordered && <ChevronRight />}
              <button className="text-action" onClick={() => onSelect(id)} title={id}>
                {names.get(id) || id}
              </button>
            </span>
          ))}
        </>
      )}
      {revealed && (
        <>
          <Eye />
          <strong>Outside current filters</strong>
          <code>{revealed}</code> and its direct neighbors
        </>
      )}
    </nav>
  );
}
