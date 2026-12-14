import React, { useMemo, useState } from "react";
import { AlertTriangle, Columns3, Search } from "lucide-react";
import { searchNodes } from "../lib/fuzzy";
import {
  buildAdjacency,
  getNodeDisplayMeta,
  getNodeMaterialization,
  getNodeObjectClass,
  MATERIALIZATION_META,
  nodeClusterKey,
  nodeSchemaKey,
  OBJECT_CLASS_META,
} from "../lib/graphUtils";
import type { DataFlowGraph, FilterState, GraphNode, GroupByMode } from "../types/graph";

interface SidebarProps {
  graph: DataFlowGraph;
  visibleNodes: GraphNode[];
  filters: FilterState;
  onFiltersChange: (next: FilterState) => void;
  selectedId: string | null;
  droppedIds: string[];
  collapsedSchemas?: Set<string>;
  onCollapseAllClusters?: () => void;
  onExpandAllClusters?: () => void;
  onSelectNode: (nodeId: string) => void;
}

const MAX_SIDEBAR_ROWS = 250;

export const Sidebar: React.FC<SidebarProps> = ({
  graph,
  visibleNodes,
  filters,
  onFiltersChange,
  selectedId,
  droppedIds,
  collapsedSchemas,
  onCollapseAllClusters,
  onExpandAllClusters,
  onSelectNode,
}) => {
  const [quickFilter, setQuickFilter] = useState("");
  const droppedSet = useMemo(() => new Set(droppedIds), [droppedIds]);
  const activeGroupBy: GroupByMode =
    filters.groupBy ?? (filters.groupBySchema ? "schema" : "none");

  const { databases, folders, classCounts, matCounts, totalColumns, totalClusters } = useMemo(() => {
    const dbSet = new Set<string>();
    const folderSet = new Set<string>();
    const clusterSet = new Set<string>();
    const cCounts = new Map<string, number>();
    const mCounts = new Map<string, number>();
    let cols = 0;

    for (const n of graph.nodes) {
      const cls = getNodeObjectClass(n);
      cCounts.set(cls, (cCounts.get(cls) ?? 0) + 1);
      const mat = getNodeMaterialization(n);
      if (mat) mCounts.set(mat, (mCounts.get(mat) ?? 0) + 1);
      const db = nodeSchemaKey(n) || n.database || n.schema;
      if (db && n.type !== "cte") dbSet.add(db);
      if (n.folder) folderSet.add(n.folder);
      if (activeGroupBy !== "none") {
        const ck = nodeClusterKey(n, activeGroupBy);
        if (ck) clusterSet.add(ck);
      }
      cols += n.columns?.length ?? 0;
    }

    return {
      databases: [...dbSet].sort(),
      folders: [...folderSet].sort(),
      classCounts: [...cCounts.entries()].sort((a, b) => {
        const oa = OBJECT_CLASS_META[a[0]]?.order ?? 50;
        const ob = OBJECT_CLASS_META[b[0]]?.order ?? 50;
        return oa - ob || a[0].localeCompare(b[0]);
      }),
      matCounts: [...mCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
      totalColumns: cols,
      totalClusters: clusterSet.size,
    };
  }, [graph.nodes, activeGroupBy]);

  const { down, up } = useMemo(
    () => buildAdjacency(graph.nodes, graph.edges),
    [graph.nodes, graph.edges],
  );

  const listNodes = useMemo(() => {
    if (!quickFilter.trim()) return visibleNodes;
    return searchNodes(visibleNodes, quickFilter, 250).map((m) => m.node);
  }, [visibleNodes, quickFilter]);

  const displayedNodes = useMemo(() => listNodes.slice(0, MAX_SIDEBAR_ROWS), [listNodes]);

  const activeClasses = filters.classes ?? [];
  const activeMats = filters.materializations ?? [];
  const hasFilters =
    filters.types.length > 0 ||
    activeClasses.length > 0 ||
    activeMats.length > 0 ||
    !!filters.database ||
    !!filters.folder ||
    !!filters.mainDb;

  const toggleClass = (cls: string) => {
    const exists = activeClasses.includes(cls);
    const next = exists ? activeClasses.filter((x) => x !== cls) : [...activeClasses, cls];
    onFiltersChange({ ...filters, classes: next });
  };

  const toggleMat = (mat: string) => {
    const exists = activeMats.includes(mat);
    const next = exists ? activeMats.filter((x) => x !== mat) : [...activeMats, mat];
    onFiltersChange({ ...filters, materializations: next });
  };

  return (
    <aside className="w-68 shrink-0 h-full border-r border-[var(--df-border)] bg-[var(--df-surface)] flex flex-col overflow-hidden">
      {/* Stats strip */}
      <div className="p-3 border-b border-[var(--df-border)] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--df-text-subtle)]">
            Overview
          </span>
          <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-[var(--df-surface-2)] text-[var(--df-text-muted)]">
            {graph.dialect}
          </span>
        </div>

        <div className="grid grid-cols-4 gap-1">
          <div className="rounded-lg bg-[var(--df-surface-2)] px-2 py-1.5">
            <div className="text-xs font-bold tabular-nums text-[var(--df-text)]">
              {graph.stats.node_count}
            </div>
            <div className="text-[9px] uppercase text-[var(--df-text-subtle)]">Nodes</div>
          </div>
          <div className="rounded-lg bg-[var(--df-surface-2)] px-2 py-1.5">
            <div className="text-xs font-bold tabular-nums text-[var(--df-text)]">
              {graph.stats.edge_count}
            </div>
            <div className="text-[9px] uppercase text-[var(--df-text-subtle)]">Edges</div>
          </div>
          <div className="rounded-lg bg-[var(--df-surface-2)] px-2 py-1.5">
            <div className="text-xs font-bold tabular-nums text-[var(--df-text)]">
              {totalColumns}
            </div>
            <div className="text-[9px] uppercase text-[var(--df-text-subtle)]">Cols</div>
          </div>
          <div className="rounded-lg bg-[var(--df-surface-2)] px-2 py-1.5">
            <div className="text-xs font-bold tabular-nums text-[var(--df-text)]">
              {databases.length}
            </div>
            <div className="text-[9px] uppercase text-[var(--df-text-subtle)]">Sch</div>
          </div>
        </div>

        {graph.stats.cycles.length > 0 && (
          <button
            type="button"
            onClick={() =>
              onFiltersChange({ ...filters, highlightCycles: !filters.highlightCycles })
            }
            className="w-full px-2.5 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-500 text-xs font-medium flex items-center justify-between gap-2"
          >
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" />
              {graph.stats.cycles.length} cycle{graph.stats.cycles.length > 1 ? "s" : ""}
            </span>
            <span className="text-[10px] underline">
              {filters.highlightCycles ? "Showing" : "Highlight"}
            </span>
          </button>
        )}
      </div>

      {/* Adaptive Clustering & Filters */}
      <div className="p-2.5 border-b border-[var(--df-border)] space-y-2 overflow-y-auto max-h-[60%]">
        {/* Cluster By */}
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--df-text-subtle)]">
              Cluster By
            </span>
            {activeGroupBy !== "none" && totalClusters > 0 && (
              <span className="text-[10px] font-mono text-[var(--df-text-subtle)]">
                {collapsedSchemas?.size ?? 0}/{totalClusters}
              </span>
            )}
          </div>
          <div className="grid grid-cols-4 gap-1">
            {(
              [
                ["none", "Off"],
                ["folder", "Folder"],
                ["layer", "Layer"],
                ["schema", "Schema"],
              ] as [GroupByMode, string][]
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() =>
                  onFiltersChange({
                    ...filters,
                    groupBy: mode,
                    groupBySchema: mode === "schema",
                  })
                }
                className={`py-1 px-1.5 rounded-md border text-[11px] font-medium transition-colors ${
                  activeGroupBy === mode
                    ? "bg-[var(--df-accent-soft)] border-[var(--df-accent)] text-[var(--df-accent)] font-semibold"
                    : "bg-[var(--df-surface-2)] border-[var(--df-border)] text-[var(--df-text-muted)] hover:border-[var(--df-border-strong)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {activeGroupBy !== "none" &&
            totalClusters > 0 &&
            (onCollapseAllClusters || onExpandAllClusters) && (
              <div className="flex items-center gap-1.5">
                {onCollapseAllClusters && (
                  <button
                    type="button"
                    onClick={onCollapseAllClusters}
                    className="flex-1 py-1 px-2 rounded-md border border-[var(--df-border)] bg-[var(--df-surface-2)] hover:border-[var(--df-accent)] text-[10.5px] font-medium text-[var(--df-text-muted)]"
                  >
                    Collapse All
                  </button>
                )}
                {onExpandAllClusters && (
                  <button
                    type="button"
                    onClick={onExpandAllClusters}
                    className="flex-1 py-1 px-2 rounded-md border border-[var(--df-border)] bg-[var(--df-surface-2)] hover:border-[var(--df-accent)] text-[10.5px] font-medium text-[var(--df-text-muted)]"
                  >
                    Expand All
                  </button>
                )}
              </div>
            )}
        </div>

        {/* Filters header */}
        <div className="flex items-center justify-between pt-0.5">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--df-text-subtle)]">
            Object Classes
          </span>
          {hasFilters && (
            <button
              type="button"
              onClick={() =>
                onFiltersChange({
                  ...filters,
                  types: [],
                  classes: [],
                  materializations: [],
                  database: "",
                  folder: "",
                  mainDb: "",
                })
              }
              className="text-[11px] text-[var(--df-accent)] hover:underline"
            >
              Reset
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1">
          {classCounts.map(([clsKey, count]) => {
            const meta = OBJECT_CLASS_META[clsKey] ?? OBJECT_CLASS_META.unknown;
            const active = activeClasses.includes(clsKey);
            return (
              <button
                key={clsKey}
                type="button"
                onClick={() => toggleClass(clsKey)}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10.5px] transition-colors ${
                  active
                    ? "bg-[var(--df-accent-soft)] border-[var(--df-accent)] text-[var(--df-text)] font-semibold"
                    : "bg-[var(--df-surface-2)] border-[var(--df-border)] text-[var(--df-text-muted)] hover:border-[var(--df-border-strong)]"
                }`}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: meta.accent }}
                />
                <span>
                  {meta.label} ({count})
                </span>
              </button>
            );
          })}
        </div>

        {matCounts.length > 1 && (
          <div className="space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--df-text-subtle)]">
              Materialization
            </span>
            <div className="flex flex-wrap gap-1">
              {matCounts.map(([matKey, count]) => {
                const meta = MATERIALIZATION_META[matKey];
                const active = activeMats.includes(matKey);
                return (
                  <button
                    key={matKey}
                    type="button"
                    onClick={() => toggleMat(matKey)}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[9.5px] font-mono transition-colors ${
                      active
                        ? "bg-[var(--df-accent-soft)] border-[var(--df-accent)] text-[var(--df-text)] font-semibold"
                        : "bg-[var(--df-surface-2)] border-[var(--df-border)] text-[var(--df-text-muted)] hover:border-[var(--df-border-strong)]"
                    }`}
                  >
                    <span style={{ color: meta?.accent ?? "var(--df-text-muted)" }}>
                      {meta?.short ?? matKey.toUpperCase()}
                    </span>
                    <span className="opacity-75">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {databases.length > 0 && (
          <select
            aria-label="Filter by schema"
            value={filters.database}
            onChange={(e) => onFiltersChange({ ...filters, database: e.target.value })}
            className="w-full h-8 px-2 rounded-lg border border-[var(--df-border-strong)] bg-[var(--df-surface)] text-xs text-[var(--df-text)] outline-none focus:border-[var(--df-accent)]"
          >
            <option value="">All schemas ({databases.length})</option>
            {databases.map((db) => (
              <option key={db} value={db}>
                {db}
              </option>
            ))}
          </select>
        )}

        {folders.length > 0 && (
          <select
            aria-label="Filter by folder"
            value={filters.folder}
            onChange={(e) => onFiltersChange({ ...filters, folder: e.target.value })}
            className="w-full h-8 px-2 rounded-lg border border-[var(--df-border-strong)] bg-[var(--df-surface)] text-xs text-[var(--df-text)] outline-none focus:border-[var(--df-accent)]"
          >
            <option value="">All folders ({folders.length})</option>
            {folders.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        )}

        <div className="space-y-1 pt-0.5 text-xs text-[var(--df-text-muted)]">
          <label className="flex items-center justify-between cursor-pointer py-0.5">
            <span>Show CTEs</span>
            <input
              type="checkbox"
              checked={filters.showCtes}
              onChange={(e) => onFiltersChange({ ...filters, showCtes: e.target.checked })}
              className="accent-[var(--df-accent)]"
            />
          </label>
          <label className="flex items-center justify-between cursor-pointer py-0.5">
            <span>Hide orphans</span>
            <input
              type="checkbox"
              checked={filters.hideOrphans}
              onChange={(e) => onFiltersChange({ ...filters, hideOrphans: e.target.checked })}
              className="accent-[var(--df-accent)]"
            />
          </label>
          <label className="flex items-center justify-between cursor-pointer py-0.5">
            <span>Column edge curves</span>
            <input
              type="checkbox"
              checked={filters.showColumnEdges}
              onChange={(e) => onFiltersChange({ ...filters, showColumnEdges: e.target.checked })}
              className="accent-[var(--df-accent)]"
            />
          </label>
          <label className="flex items-center justify-between cursor-pointer py-0.5">
            <span>Highlight cycles</span>
            <input
              type="checkbox"
              checked={filters.highlightCycles}
              onChange={(e) =>
                onFiltersChange({ ...filters, highlightCycles: e.target.checked })
              }
              className="accent-[var(--df-accent)]"
            />
          </label>
        </div>
      </div>

      {/* Object Explorer List */}
      <div className="px-3 pt-2.5 pb-1.5 flex items-center justify-between">
        <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--df-text-subtle)]">
          Objects ({listNodes.length})
        </span>
      </div>
      <div className="px-3 pb-2">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[var(--df-text-subtle)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={quickFilter}
            onChange={(e) => setQuickFilter(e.target.value)}
            placeholder="Filter objects..."
            className="w-full h-7 pl-7 pr-2 rounded-md border border-[var(--df-border)] bg-[var(--df-surface-2)] text-xs text-[var(--df-text)] outline-none focus:border-[var(--df-accent)]"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-2 pb-2 space-y-0.5">
        {displayedNodes.map((n) => {
          const { classMeta } = getNodeDisplayMeta(n);
          const isSelected = selectedId === n.id;
          const isDropped = droppedSet.has(n.id);
          const inDeg = up.get(n.id)?.size ?? 0;
          const outDeg = down.get(n.id)?.size ?? 0;
          const colCount = n.columns?.length ?? 0;
          return (
            <button
              key={n.id}
              type="button"
              onClick={() => onSelectNode(n.id)}
              title={n.full_name}
              className={`w-full text-left px-2 py-1.5 rounded-lg flex items-center justify-between gap-2 transition-colors ${
                isSelected
                  ? "bg-[var(--df-accent-soft)] text-[var(--df-text)]"
                  : "hover:bg-[var(--df-surface-2)] text-[var(--df-text-muted)]"
              } ${isDropped ? "line-through opacity-60" : ""}`}
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: isDropped ? "#dc2626" : classMeta.accent }}
                />
                <span
                  className="text-[9px] font-bold font-mono px-1 rounded shrink-0"
                  style={{
                    backgroundColor: `${classMeta.accent}1f`,
                    color: classMeta.accent,
                  }}
                >
                  {classMeta.short}
                </span>
                <span className="text-xs font-medium truncate">{n.label}</span>
              </span>
              <span className="flex items-center gap-1.5 shrink-0 text-[10px] font-mono text-[var(--df-text-subtle)]">
                {colCount > 0 && (
                  <span className="inline-flex items-center gap-0.5 opacity-80">
                    <Columns3 className="w-2.5 h-2.5" />
                    {colCount}
                  </span>
                )}
                <span>
                  {inDeg}→{outDeg}
                </span>
              </span>
            </button>
          );
        })}
        {listNodes.length > MAX_SIDEBAR_ROWS && (
          <div className="px-2 py-1.5 text-[10.5px] text-center text-[var(--df-text-subtle)]">
            Showing first {MAX_SIDEBAR_ROWS} of {listNodes.length} — use ⌘K Search or filters
          </div>
        )}
      </div>
    </aside>
  );
};
