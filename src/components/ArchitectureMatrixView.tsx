import React, { useMemo, useState } from "react";
import { ArrowRight, Crosshair, ExternalLink, Grid3X3, Search, X } from "lucide-react";
import {
  computeArchitectureMatrix,
  type ArchitectureMatrixCell,
  type MatrixColAxis,
  type MatrixRowAxis,
} from "../lib/architectureMetrics";
import {
  getNodeDisplayMeta,
  MATERIALIZATION_META,
  OBJECT_CLASS_META,
} from "../lib/graphUtils";
import type { DataFlowGraph, GraphEdge, GraphNode } from "../types/graph";

interface ArchitectureMatrixViewProps {
  graph: DataFlowGraph;
  visibleNodes: GraphNode[];
  visibleEdges: GraphEdge[];
  blastRadiusMap: Map<string, number>;
  selectedId: string | null;
  onSelectNode: (nodeId: string) => void;
  onFocusNode: (nodeId: string) => void;
  onOpenCellInGraph: (
    rowAxis: MatrixRowAxis,
    row: string,
    colKey: string,
    colAxis: MatrixColAxis,
  ) => void;
}

export const ArchitectureMatrixView: React.FC<ArchitectureMatrixViewProps> = ({
  graph,
  visibleNodes,
  visibleEdges,
  blastRadiusMap,
  selectedId,
  onSelectNode,
  onFocusNode,
  onOpenCellInGraph,
}) => {
  const [rowAxis, setRowAxis] = useState<MatrixRowAxis>("schema");
  const [colAxis, setColAxis] = useState<MatrixColAxis>("layer");
  const [searchTerm, setSearchTerm] = useState("");
  const [hoveredCellKey, setHoveredCellKey] = useState<string | null>(null);
  const [activeCellKey, setActiveCellKey] = useState<string | null>(null);

  const matrix = useMemo(
    () =>
      computeArchitectureMatrix(
        graph,
        visibleNodes,
        visibleEdges,
        rowAxis,
        blastRadiusMap,
        colAxis,
      ),
    [graph, visibleNodes, visibleEdges, rowAxis, blastRadiusMap, colAxis],
  );

  const getColMeta = (key: string) => {
    if (colAxis === "materialization") {
      return (
        MATERIALIZATION_META[key] ?? {
          key,
          label: key === "other" ? "Other" : key,
          short: key.toUpperCase(),
          accent: "#94a3b8",
        }
      );
    }
    return OBJECT_CLASS_META[key] ?? OBJECT_CLASS_META.unknown;
  };

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return matrix.rows;
    return matrix.rows.filter((r) => {
      if (r.toLowerCase().includes(q)) return true;
      for (const c of matrix.columns) {
        const cell = matrix.cells.get(`${r}\0${c}`);
        if (cell?.nodes.some((n) => n.label.toLowerCase().includes(q))) return true;
      }
      return false;
    });
  }, [matrix, searchTerm]);

  const hoverLinks = hoveredCellKey ? matrix.cellLinks.get(hoveredCellKey) : undefined;
  const activeCell: ArchitectureMatrixCell | undefined = activeCellKey
    ? matrix.cells.get(activeCellKey)
    : undefined;

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[var(--df-bg)]">
      {/* Header Controls */}
      <div className="px-4 py-2.5 border-b border-[var(--df-border)] bg-[var(--df-surface)] flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--df-text)]">
            <Grid3X3 className="w-4 h-4 text-[var(--df-accent)]" />
            <span>Architecture Matrix</span>
          </div>
          <div className="inline-flex items-center rounded-lg border border-[var(--df-border)] bg-[var(--df-surface-2)] p-0.5 text-[11px]">
            {(
              [
                ["schema", "Schema Rows"],
                ["database", "Database Rows"],
                ["domain", "Domain / Folder"],
              ] as [MatrixRowAxis, string][]
            ).map(([axis, label]) => (
              <button
                key={axis}
                type="button"
                onClick={() => {
                  setRowAxis(axis);
                  setActiveCellKey(null);
                }}
                className={`px-2.5 py-0.5 rounded-md font-medium transition-colors ${
                  rowAxis === axis
                    ? "bg-[var(--df-surface)] text-[var(--df-accent)] shadow-sm font-semibold"
                    : "text-[var(--df-text-muted)] hover:text-[var(--df-text)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="inline-flex items-center rounded-lg border border-[var(--df-border)] bg-[var(--df-surface-2)] p-0.5 text-[11px]">
            {(
              [
                ["layer", "By Layer"],
                ["materialization", "By Materialization"],
              ] as [MatrixColAxis, string][]
            ).map(([axis, label]) => (
              <button
                key={axis}
                type="button"
                onClick={() => {
                  setColAxis(axis);
                  setActiveCellKey(null);
                }}
                className={`px-2.5 py-0.5 rounded-md font-medium transition-colors ${
                  colAxis === axis
                    ? "bg-[var(--df-surface)] text-[var(--df-accent)] shadow-sm font-semibold"
                    : "text-[var(--df-text-muted)] hover:text-[var(--df-text)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="px-2 py-0.5 rounded-md bg-[var(--df-surface-2)] text-[11px] font-mono text-[var(--df-text-muted)]">
            {filteredRows.length} rows × {matrix.columns.length}{" "}
            {colAxis === "materialization" ? "types" : "layers"} · {matrix.totalNodes} objects
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--df-text-subtle)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter rows or objects..."
              className="h-7 w-52 pl-7 pr-2 rounded-lg border border-[var(--df-border)] bg-[var(--df-surface-2)] text-xs text-[var(--df-text)] outline-none focus:border-[var(--df-accent)]"
            />
          </div>
        </div>
      </div>

      {/* Scrollable Matrix Grid + Cell Object Drawer */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="flex-1 overflow-auto p-4">
          {filteredRows.length === 0 || matrix.columns.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-[var(--df-text-subtle)]">
              No objects match the current filters.
            </div>
          ) : (
            <table className="border-separate border-spacing-1.5 text-xs">
              <thead>
                <tr>
                  <th className="sticky left-0 top-0 z-20 px-3 py-2 rounded-lg bg-[var(--df-surface)] border border-[var(--df-border)] text-left font-bold uppercase tracking-wider text-[10px] text-[var(--df-text-subtle)] min-w-[170px]">
                    {rowAxis} ↓ · {colAxis === "materialization" ? "Materialization" : "Layer"} →
                  </th>
                  {matrix.columns.map((colKey) => {
                    const meta = getColMeta(colKey);
                    return (
                      <th
                        key={colKey}
                        className="sticky top-0 z-10 px-2.5 py-2 rounded-lg bg-[var(--df-surface)] border border-[var(--df-border)] text-left min-w-[118px]"
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="inline-flex items-center gap-1.5">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: meta.accent }}
                            />
                            <span className="font-bold text-[11px] text-[var(--df-text)]">
                              {meta.label}
                            </span>
                          </span>
                          <span className="font-mono text-[10px] text-[var(--df-text-subtle)]">
                            {matrix.colTotals.get(colKey) ?? 0}
                          </span>
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((rowKey) => (
                  <tr key={rowKey}>
                    <th className="sticky left-0 z-10 px-3 py-2 rounded-lg bg-[var(--df-surface)] border border-[var(--df-border)] text-left font-mono text-[11px] font-semibold text-[var(--df-text)]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate max-w-[180px]" title={rowKey}>
                          {rowKey}
                        </span>
                        <span className="text-[10px] font-normal text-[var(--df-text-subtle)]">
                          {matrix.rowTotals.get(rowKey) ?? 0}
                        </span>
                      </div>
                    </th>
                    {matrix.columns.map((colKey) => {
                      const ck = `${rowKey}\0${colKey}`;
                      const cell = matrix.cells.get(ck);
                      const colMeta = getColMeta(colKey);
                      if (!cell || cell.nodes.length === 0) {
                        return (
                          <td
                            key={ck}
                            className="h-14 rounded-lg border border-dashed border-[var(--df-border)]/55 bg-[var(--df-surface)]/30"
                          />
                        );
                      }
                      const isActive = activeCellKey === ck;
                      const isUp = !!hoverLinks?.upstreamCells.has(ck);
                      const isDown = !!hoverLinks?.downstreamCells.has(ck);
                      const subSummary =
                        colAxis === "materialization"
                          ? Object.entries(cell.classBreakdown)
                              .sort((a, b) => b[1] - a[1])
                              .slice(0, 2)
                              .map(
                                ([c, cnt]) =>
                                  `${OBJECT_CLASS_META[c]?.short ?? c.toUpperCase()} ${cnt}`,
                              )
                              .join(" · ")
                          : Object.entries(cell.matBreakdown)
                              .filter(([m]) => m !== "other")
                              .sort((a, b) => b[1] - a[1])
                              .slice(0, 2)
                              .map(
                                ([m, cnt]) =>
                                  `${MATERIALIZATION_META[m]?.short ?? m.toUpperCase()} ${cnt}`,
                              )
                              .join(" · ");

                      return (
                        <td key={ck}>
                          <button
                            type="button"
                            onMouseEnter={() => setHoveredCellKey(ck)}
                            onMouseLeave={() => setHoveredCellKey(null)}
                            onClick={() => setActiveCellKey(isActive ? null : ck)}
                            style={{
                              borderColor: isActive
                                ? "var(--df-accent)"
                                : isUp
                                  ? "#06b6d4"
                                  : isDown
                                    ? "#f59e0b"
                                    : `${colMeta.accent}66`,
                              backgroundColor: `${colMeta.accent}18`,
                            }}
                            className={`w-full h-14 px-2.5 py-1.5 rounded-lg border text-left flex flex-col justify-between transition-all hover:scale-[1.02] ${
                              isActive
                                ? "ring-2 ring-[var(--df-accent)]"
                                : isUp
                                  ? "ring-2 ring-cyan-500/80"
                                  : isDown
                                    ? "ring-2 ring-amber-500/80"
                                    : ""
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span
                                className="text-sm font-bold tabular-nums"
                                style={{ color: colMeta.accent }}
                              >
                                {cell.nodes.length}
                              </span>
                              {cell.totalBlast > 0 && (
                                <span className="text-[9.5px] font-mono text-[var(--df-text-subtle)]">
                                  ↘ {cell.totalBlast}
                                </span>
                              )}
                            </div>
                            <div className="text-[9.5px] font-mono text-[var(--df-text-muted)] truncate">
                              {subSummary || cell.nodes[0]?.label}
                            </div>
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Selected Cell Drawer */}
        {activeCell && (
          <div className="w-80 shrink-0 border-l border-[var(--df-border)] bg-[var(--df-surface)] flex flex-col min-h-0">
            <div className="p-3 border-b border-[var(--df-border)] flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--df-text-subtle)]">
                  {rowAxis}: {activeCell.row}
                </div>
                <div className="text-sm font-bold text-[var(--df-text)] truncate">
                  {getColMeta(activeCell.col).label} ({activeCell.nodes.length})
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveCellKey(null)}
                className="p-1 rounded hover:bg-[var(--df-surface-2)] text-[var(--df-text-subtle)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="px-3 py-2 border-b border-[var(--df-border)]">
              <button
                type="button"
                onClick={() =>
                  onOpenCellInGraph(rowAxis, activeCell.row, activeCell.col, colAxis)
                }
                className="w-full h-8 px-2.5 rounded-lg bg-[var(--df-accent)] text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:opacity-95"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open Cell in Graph</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {activeCell.nodes.map((n) => {
                const { classMeta, matMeta } = getNodeDisplayMeta(n);
                const blast = blastRadiusMap.get(n.id) ?? 0;
                return (
                  <div
                    key={n.id}
                    className={`p-2 rounded-lg border transition-colors ${
                      selectedId === n.id
                        ? "border-[var(--df-accent)] bg-[var(--df-accent-soft)]"
                        : "border-[var(--df-border)] bg-[var(--df-surface-2)]/60 hover:border-[var(--df-border-strong)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={() => onSelectNode(n.id)}
                        className="text-left text-xs font-semibold text-[var(--df-text)] truncate hover:underline"
                      >
                        {n.label}
                      </button>
                      <button
                        type="button"
                        onClick={() => onFocusNode(n.id)}
                        title="Focus neighborhood in Graph view"
                        className="p-1 rounded hover:bg-[var(--df-surface)] text-[var(--df-accent)] shrink-0"
                      >
                        <Crosshair className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10px] font-mono text-[var(--df-text-subtle)]">
                      <span>
                        {classMeta.short}
                        {matMeta ? ` · ${matMeta.short}` : ""}
                      </span>
                      <span className="inline-flex items-center gap-0.5">
                        <ArrowRight className="w-2.5 h-2.5" />
                        {blast} down
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
