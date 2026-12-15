import { quantity } from "../lib/format";
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Crosshair, Download, Grid3X3, Network, Search, X } from "lucide-react";
import {
  computeArchitectureMatrix,
  type DiagramSubset,
  type MatrixRowAxis,
} from "../lib/architectureMetrics";
import { getNodeMaterialization, MATERIALIZATION_META, OBJECT_CLASS_META } from "../lib/graphUtils";
import { csv } from "../lib/lineageAnalysis";
import type { DataFlowGraph, GraphEdge, GraphNode } from "../types/graph";
import { ObjectIcon } from "./Primitives";

interface Props {
  graph: DataFlowGraph;
  visibleNodes: GraphNode[];
  visibleEdges: GraphEdge[];
  blastRadiusMap: Map<string, number>;
  selectedId: string | null;
  onSelectNode: (nodeId: string) => void;
  onFocusNode: (nodeId: string) => void;
  onExplore: (data: DiagramSubset) => void;
  onSave: (filename: string, data: string) => void;
}

const axes = { schema: "Schema", database: "Database", domain: "Domain or folder" };
const layerName = (key: string) => OBJECT_CLASS_META[key]?.label ?? key;
const pageSize = 75;

export function ArchitectureMatrixView({
  graph,
  visibleNodes,
  visibleEdges,
  blastRadiusMap,
  selectedId,
  onSelectNode,
  onFocusNode,
  onExplore,
  onSave,
}: Props) {
  const [axis, setAxis] = useState<MatrixRowAxis>("schema");
  const [term, setTerm] = useState("");
  const [hover, setHover] = useState("");
  const [selected, setSelected] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const matrix = useMemo(
    () => computeArchitectureMatrix(graph, visibleNodes, visibleEdges, axis, blastRadiusMap),
    [graph, visibleNodes, visibleEdges, axis, blastRadiusMap],
  );
  const rows = useMemo(() => {
    const q = term.trim().toLowerCase();
    if (!q) return matrix.rows;
    return matrix.rows.filter(
      (row) =>
        row.toLowerCase().includes(q) ||
        matrix.columns.some((col) =>
          matrix.cells
            .get(row + "\0" + col)
            ?.nodes.some((node) => node.full_name.toLowerCase().includes(q)),
        ),
    );
  }, [matrix, term]);
  const links = matrix.cellLinks.get(hover || selected);
  const active = matrix.cells.get(selected);
  const exportRows = () => {
    const data: (string | number)[][] = [
      [axis, "layer", "object", "materialization", "downstream_in_full_graph"],
    ];
    for (const row of rows)
      for (const col of matrix.columns) {
        for (const node of matrix.cells.get(row + "\0" + col)?.nodes ?? []) {
          data.push([row, col, node.id, getNodeMaterialization(node), blastRadiusMap.get(node.id) ?? 0]);
        }
      }
    onSave("architecture-matrix.csv", csv(data));
  };
  return (
    <section className="analysis-view" aria-label="Architecture matrix">
      <div className="analysis-options">
        <h2>
          <Grid3X3 /> Architecture matrix
        </h2>
        <select
          aria-label="Group rows by"
          className="control"
          value={axis}
          onChange={(e) => {
            setAxis(e.target.value as MatrixRowAxis);
            setSelected("");
            setLimit(pageSize);
          }}
        >
          {Object.entries(axes).map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
        <label className="inline-search">
          <Search />
          <input
            type="search"
            aria-label="Filter matrix rows"
            placeholder="Find a row or object"
            value={term}
            onChange={(e) => {
              setTerm(e.target.value);
              setLimit(pageSize);
              setSelected("");
            }}
          />
        </label>
        <button className="btn" disabled={!rows.length} onClick={exportRows}>
          <Download /> Export CSV
        </button>
      </div>
      <div className="analysis-body">
        <div className="analysis-content">
          <p className="analysis-hint">
            Select a cell to explore its objects. Arrows show linked cells.
            <span>
              <ArrowUp /> Upstream
            </span>
            <span>
              <ArrowDown /> Downstream
            </span>
          </p>
          <div className="analysis-scroll" tabIndex={0} role="region" aria-label="Object counts by layer">
            {!rows.length ? (
              <p className="empty-message">No matching rows.</p>
            ) : (
              <table className="architecture-table">
                <thead>
                  <tr>
                    <th scope="col">{axes[axis]}</th>
                    {matrix.columns.map((col) => (
                      <th key={col} scope="col">
                        <div>
                          <i style={{ background: OBJECT_CLASS_META[col]?.accent }} />
                          {layerName(col)}
                          <small>{matrix.colTotals.get(col)}</small>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, limit).map((row) => (
                    <tr key={row}>
                      <th scope="row">
                        <div>
                          <span title={row}>{row}</span>
                          <small>{matrix.rowTotals.get(row)}</small>
                        </div>
                      </th>
                      {matrix.columns.map((col) => {
                        const key = row + "\0" + col;
                        const cell = matrix.cells.get(key);
                        if (!cell)
                          return (
                            <td key={key}>
                              <span aria-label="No objects">—</span>
                            </td>
                          );
                        const up = links?.upstreamCells.has(key);
                        const down = links?.downstreamCells.has(key);
                        const materials = Object.entries(cell.matBreakdown)
                          .filter(([key]) => key !== "other")
                          .sort((a, b) => b[1] - a[1])
                          .slice(0, 2)
                          .map(([m, n]) => (MATERIALIZATION_META[m]?.label ?? m) + " " + n);
                        const material =
                          materials.length &&
                          (materials.length > 1 || !materials[0].startsWith(layerName(col) + " "))
                            ? materials.join(" · ")
                            : cell.nodes.length === 1
                              ? cell.nodes[0].label
                              : "objects";
                        return (
                          <td key={key}>
                            <button
                              type="button"
                              aria-pressed={key === selected}
                              aria-label={
                                row + " · " + layerName(col) + " · " + quantity(cell.nodes.length, "object")
                              }
                              data-linked={Boolean(up || down)}
                              onMouseEnter={() => setHover(key)}
                              onMouseLeave={() => setHover("")}
                              onFocus={() => setHover(key)}
                              onBlur={() => setHover("")}
                              onClick={() => setSelected(selected === key ? "" : key)}
                              style={{ backgroundColor: OBJECT_CLASS_META[col].accent + "18" }}
                            >
                              <b>
                                {cell.nodes.length}
                                {up && <ArrowUp />}
                                {down && <ArrowDown />}
                              </b>
                              <small title={material}>{material}</small>
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {rows.length > limit && (
              <button className="btn" onClick={() => setLimit((n) => n + pageSize)}>
                Show more rows
              </button>
            )}
          </div>
        </div>
        {active && (
          <aside className="analysis-side" aria-label="Selected cell">
            <div className="analysis-head">
              <h3>
                {active.row} · {layerName(active.col)}
              </h3>
              <button className="btn icon ghost" onClick={() => setSelected("")} aria-label="Close cell">
                <X />
              </button>
            </div>
            <div className="analysis-list">
              <button
                className="btn primary"
                onClick={() => {
                  const ids = new Set(active.nodes.map((n) => n.id));
                  onExplore({
                    title: active.row + " · " + layerName(active.col),
                    nodes: active.nodes,
                    edges: visibleEdges.filter((e) => ids.has(e.source) && ids.has(e.target)),
                  });
                }}
              >
                <Network /> Show in graph
              </button>
              {active.nodes.map((node) => (
                <div className="analysis-item" key={node.id}>
                  <button onClick={() => onSelectNode(node.id)} aria-pressed={selectedId === node.id}>
                    <ObjectIcon type={node.type} />
                    <span>
                      {node.label}
                      <small>{blastRadiusMap.get(node.id) ?? 0} downstream in full graph</small>
                    </span>
                  </button>
                  <button
                    className="btn icon ghost"
                    onClick={() => onFocusNode(node.id)}
                    title={"Focus on " + node.full_name}
                  >
                    <Crosshair />
                  </button>
                </div>
              ))}
            </div>
          </aside>
        )}
      </div>
    </section>
  );
}
