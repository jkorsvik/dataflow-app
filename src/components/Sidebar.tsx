import React, { useMemo, useState } from "react";
import { AlertTriangle, Columns3, Search } from "lucide-react";
import { searchNodes } from "../lib/fuzzy";
import { buildAdjacency, NODE_TYPE_META, nodeSchemaKey } from "../lib/graphUtils";
import type { DataFlowGraph, FilterState, GraphNode, NodeType } from "../types/graph";

interface SidebarProps {
  graph: DataFlowGraph;
  visibleNodes: GraphNode[];
  filters: FilterState;
  onFiltersChange: (next: FilterState) => void;
  selectedId: string | null;
  droppedIds: string[];
  onSelectNode: (nodeId: string) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  graph,
  visibleNodes,
  filters,
  onFiltersChange,
  selectedId,
  droppedIds,
  onSelectNode,
}) => {
  const [quickFilter, setQuickFilter] = useState("");
  const droppedSet = useMemo(() => new Set(droppedIds), [droppedIds]);

  const { databases, folders, typeCounts, totalColumns } = useMemo(() => {
    const dbSet = new Set<string>();
    const folderSet = new Set<string>();
    const counts = new Map<NodeType, number>();
    let cols = 0;
    for (const n of graph.nodes) {
      counts.set(n.type, (counts.get(n.type) ?? 0) + 1);
      const db = nodeSchemaKey(n) || n.database || n.schema;
      if (db && n.type !== "cte") dbSet.add(db);
      if (n.folder) folderSet.add(n.folder);
      cols += n.columns?.length ?? 0;
    }
    return {
      databases: [...dbSet].sort(),
      folders: [...folderSet].sort(),
      typeCounts: [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0])),
      totalColumns: cols,
    };
  }, [graph.nodes]);

  const { down, up } = useMemo(
    () => buildAdjacency(graph.nodes, graph.edges),
    [graph.nodes, graph.edges],
  );

  const listNodes = useMemo(() => {
    if (!quickFilter.trim()) return visibleNodes;
    return searchNodes(visibleNodes, quickFilter, 100).map((m) => m.node);
  }, [visibleNodes, quickFilter]);

  const toggleType = (t: NodeType) => {
    const exists = filters.types.includes(t);
    const nextTypes = exists ? filters.types.filter((x) => x !== t) : [...filters.types, t];
    onFiltersChange({ ...filters, types: nextTypes });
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
            <div className="text-xs font-bold tabular-nums text-[var(--df-text)]">{graph.stats.node_count}</div>
            <div className="text-[9px] uppercase text-[var(--df-text-subtle)]">Nodes</div>
          </div>
          <div className="rounded-lg bg-[var(--df-surface-2)] px-2 py-1.5">
            <div className="text-xs font-bold tabular-nums text-[var(--df-text)]">{graph.stats.edge_count}</div>
            <div className="text-[9px] uppercase text-[var(--df-text-subtle)]">Edges</div>
          </div>
          <div className="rounded-lg bg-[var(--df-surface-2)] px-2 py-1.5">
            <div className="text-xs font-bold tabular-nums text-[var(--df-text)]">{totalColumns}</div>
            <div className="text-[9px] uppercase text-[var(--df-text-subtle)]">Cols</div>
          </div>
          <div className="rounded-lg bg-[var(--df-surface-2)] px-2 py-1.5">
            <div className="text-xs font-bold tabular-nums text-[var(--df-text)]">{databases.length}</div>
            <div className="text-[9px] uppercase text-[var(--df-text-subtle)]">Sch</div>
          </div>
        </div>

        {graph.stats.cycles.length > 0 && (
          <button
            type="button"
            onClick={() =>
              onFiltersChange({ ...filters, highlightCycles: !filters.highlightCycles })
            }
            className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              filters.highlightCycles
                ? "bg-amber-500/20 text-amber-700 dark:text-amber-300"
                : "bg-amber-500/10 text-amber-700 dark:text-amber-400 hover:bg-amber-500/15"
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>
              {graph.stats.cycles.length} cycle{graph.stats.cycles.length > 1 ? "s" : ""} detected
            </span>
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="p-3 border-b border-[var(--df-border)] space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--df-text-subtle)]">
            Filters
          </span>
          {(filters.types.length > 0 || filters.database || filters.folder || filters.mainDb) && (
            <button
              type="button"
              onClick={() =>
                onFiltersChange({
                  ...filters,
                  types: [],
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
          {typeCounts.map(([typeKey, count]) => {
            const meta = NODE_TYPE_META[typeKey] ?? NODE_TYPE_META.unknown;
            const active = filters.types.includes(typeKey);
            return (
              <button
                key={typeKey}
                type="button"
                onClick={() => toggleType(typeKey)}
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] transition-colors ${
                  active
                    ? "bg-[var(--df-accent-soft)] border-[var(--df-accent)] text-[var(--df-text)] font-semibold"
                    : "bg-[var(--df-surface-2)] border-[var(--df-border)] text-[var(--df-text-muted)] hover:border-[var(--df-border-strong)]"
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: meta.accent }}
                />
                <span>
                  {meta.label} ({count})
                </span>
              </button>
            );
          })}
        </div>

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
            <span>Schema swimlanes</span>
            <input
              type="checkbox"
              checked={filters.groupBySchema}
              onChange={(e) => onFiltersChange({ ...filters, groupBySchema: e.target.checked })}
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
        {listNodes.map((n) => {
          const meta = NODE_TYPE_META[n.type] ?? NODE_TYPE_META.unknown;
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
              <span className="flex items-center gap-2 min-w-0">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: isDropped ? "#dc2626" : meta.accent }}
                />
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
      </div>
    </aside>
  );
};
