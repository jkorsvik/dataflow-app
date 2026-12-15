import { useMemo, useState } from "react";
import { ArrowDown, ArrowRight, ArrowUp, ChevronDown, Download, LocateFixed, X } from "lucide-react";
import { mappingLabel, traceCsv, traceSteps, type Direction } from "../lib/lineageAnalysis";
import type { ColumnTraceResult, DataFlowGraph } from "../types/graph";
import { Definition, MetricDefinition } from "./Primitives";

interface Props {
  graph: DataFlowGraph;
  trace: ColumnTraceResult;
  onBack: () => void;
  onSave: (name: string, csv: string) => void;
  onSelect: (id: string) => void;
  onTrace: (id: string, column: string) => void;
  onCenter: (id: string) => void;
}

export function TracePanel({ graph, trace, onBack, onSave, onSelect, onTrace, onCenter }: Props) {
  const [origin, column] = trace.origin;
  const nodeMap = useMemo(() => new Map(graph.nodes.map((node) => [node.id, node])), [graph.nodes]);
  const groups = useMemo(
    () => ({
      upstream: traceSteps(trace, "upstream"),
      downstream: traceSteps(trace, "downstream"),
    }),
    [trace],
  );
  const unmapped = useMemo(() => {
    const ids = new Set(trace.nodes.map(([id]) => id));
    return graph.edges.filter((e) => (ids.has(e.target) || ids.has(e.source)) && !e.column_lineage?.length)
      .length;
  }, [graph.edges, trace]);
  const [openStep, setOpenStep] = useState("");
  const steps = [...groups.upstream, ...groups.downstream];
  const node = nodeMap.get(origin);
  return (
    <aside className="inspector trace-panel" aria-label="Column mapping details">
      <div className="inspector-head">
        <div className="panel-top">
          <span className="eyebrow">Tracing column</span>
          <button type="button" className="btn ghost icon" aria-label="Exit column trace" onClick={onBack}>
            <X />
          </button>
        </div>
        <h2>{column}</h2>
        <button type="button" className="text-action" onClick={() => onSelect(origin)}>
          {node?.full_name || origin}
          <ArrowRight />
        </button>
        <div className="panel-actions">
          <button type="button" className="btn" onClick={() => onCenter(origin)}>
            <LocateFixed /> Center
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => onSave("column-lineage.csv", traceCsv(trace, steps))}
            disabled={!steps.length}
          >
            <Download /> Export CSV
          </button>
        </div>
      </div>
      <div className="panel-scroll">
        {(unmapped > 0 || !steps.length) && (
          <div className="inline-note">
            {!steps.length && "No recorded mappings for this column. "}
            {unmapped > 0 &&
              (unmapped === 1 ? "1 adjacent link has" : unmapped + " adjacent links have") +
                " no column mappings. "}
            Other dependencies may exist.
          </div>
        )}
        {(["upstream", "downstream"] as Direction[]).map((direction) => {
          const up = direction === "upstream";
          return (
            <section key={direction}>
              <h3>
                {up ? (
                  <>
                    <ArrowUp /> Upstream
                  </>
                ) : (
                  <>
                    <ArrowDown /> Downstream
                  </>
                )}{" "}
                <span>{groups[direction].length}</span>
              </h3>
              {!groups[direction].length && <p>No {direction} mappings recorded.</p>}
              {groups[direction].map(({ edge, hops }, i) => {
                const id = up ? edge.source : edge.target;
                const name = up ? edge.source_column : edge.target_column;
                const target = nodeMap.get(edge.target);
                const key = direction + i;
                return (
                  <div className="step" key={key}>
                    <button
                      type="button"
                      aria-expanded={openStep === key}
                      className="step-title"
                      onClick={() => {
                        setOpenStep((prev) => (prev === key ? "" : key));
                        if (openStep !== key) onCenter(id);
                      }}
                    >
                      <span className="step-info">
                        <span className="step-meta">
                          <span data-transform={edge.transform}>{mappingLabel(edge)}</span>
                          {hops} {hops === 1 ? "hop" : "hops"}
                        </span>
                        <b>{name}</b>
                        <span>{nodeMap.get(id)?.full_name || id}</span>
                      </span>
                      <ChevronDown />
                    </button>
                    {openStep === key && (
                      <div className="step-detail">
                        <code>
                          {edge.source}.{edge.source_column} → {edge.target}.{edge.target_column}
                        </code>
                        {edge.transform === "join_key" && (
                          <p>
                            This field participates in a join. Its value may not be copied into the result.
                          </p>
                        )}
                        {target?.type === "dbt_metric" ? (
                          <MetricDefinition node={target} />
                        ) : target?.definition ? (
                          <Definition
                            sql={target.definition}
                            label={target.label}
                            highlight={edge.target_column}
                          />
                        ) : (
                          <p>No target definition available.</p>
                        )}
                        <div className="panel-actions">
                          <button className="btn compact" onClick={() => onSelect(id)}>
                            View object
                          </button>
                          <button className="btn compact" onClick={() => onTrace(id, name)}>
                            Trace from here
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          );
        })}
        <p className="trace-note">
          Only recorded column mappings appear here. Choose a step to read its target definition.
        </p>
      </div>
    </aside>
  );
}
