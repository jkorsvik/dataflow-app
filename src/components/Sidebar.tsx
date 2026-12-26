import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Columns3,
  FolderTree,
  Layers,
  Minus,
  Search,
  SlidersHorizontal,
  Tag,
} from "lucide-react";
import { resolveNodeLensColor } from "../lib/architectureMetrics";
import { searchNodes } from "../lib/fuzzy";
import {
  buildAdjacency,
  getNodeAccess,
  getNodeDatabase,
  getNodeDisplayMeta,
  getNodeFolderAtDepth,
  getNodeMaterialization,
  getNodeObjectClass,
  getNodeOwner,
  getNodePackage,
  MATERIALIZATION_META,
  nodeClusterKey,
  nodeSchemaKey,
  OBJECT_CLASS_META,
} from "../lib/graphUtils";
import type {
  DataFlowGraph,
  FilterState,
  FolderDepth,
  GraphNode,
  GroupByMode,
} from "../types/graph";

interface SidebarProps {
  graph: DataFlowGraph;
  visibleNodes: GraphNode[];
  filters: FilterState;
  onFiltersChange: (next: FilterState) => void;
  blastRadiusMap?: Map<string, number>;
  maxBlastRadius?: number;
  selectedId: string | null;
  droppedIds: string[];
  collapsedSchemas?: Set<string>;
  onCollapseAllClusters?: () => void;
  onExpandAllClusters?: () => void;
  onSelectNode: (nodeId: string) => void;
}

const MAX_SIDEBAR_ROWS = 250;

function toggleArrayItem(arr: string[] | undefined, value: string): string[] {
  const cur = arr ?? [];
  return cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value];
}

export const Sidebar: React.FC<SidebarProps> = ({
  graph,
  visibleNodes,
  filters,
  onFiltersChange,
  blastRadiusMap,
  maxBlastRadius = 1,
  selectedId,
  droppedIds,
  collapsedSchemas,
  onCollapseAllClusters,
  onExpandAllClusters,
  onSelectNode,
}) => {
  const [activeTab, setActiveTab] = useState<"filters" | "objects">("filters");
  const [quickFilter, setQuickFilter] = useState("");
  const [schemaFilterText, setSchemaFilterText] = useState("");
  const [schemasExpanded, setSchemasExpanded] = useState(true);
  const [foldersExpanded, setFoldersExpanded] = useState(false);
  const [govExpanded, setGovExpanded] = useState(false);
  const [expandedDbNodes, setExpandedDbNodes] = useState<Set<string>>(new Set());

  const droppedSet = useMemo(() => new Set(droppedIds), [droppedIds]);
  const activeGroupBy: GroupByMode =
    filters.groupBy ?? (filters.groupBySchema ? "schema" : "none");
  const activeFolderDepth: FolderDepth = filters.folderDepth ?? 0;

  const {
    dbTree,
    totalSchemas,
    l1Folders,
    l2FoldersByL1,
    classCounts,
    matCounts,
    tagCounts,
    ownerCounts,
    accessCounts,
    packageCounts,
    totalColumns,
    totalClusters,
    clusterKeysSet,
  } = useMemo(() => {
    const dbMap = new Map<
      string,
      { count: number; schemas: Map<string, number> }
    >();
    const schemaSet = new Set<string>();
    const l1Map = new Map<string, number>();
    const l2Map = new Map<string, Map<string, number>>();
    const cCounts = new Map<string, number>();
    const mCounts = new Map<string, number>();
    const tCounts = new Map<string, number>();
    const oCounts = new Map<string, number>();
    const aCounts = new Map<string, number>();
    const pCounts = new Map<string, number>();
    const clusterSet = new Set<string>();
    let cols = 0;

    for (const n of graph.nodes) {
      const cls = getNodeObjectClass(n);
      cCounts.set(cls, (cCounts.get(cls) ?? 0) + 1);
      const mat = getNodeMaterialization(n);
      if (mat) mCounts.set(mat, (mCounts.get(mat) ?? 0) + 1);

      if (n.type !== "cte") {
        const db = getNodeDatabase(n) || "default";
        const sk = nodeSchemaKey(n) || n.database || n.schema;
        if (sk) {
          schemaSet.add(sk);
          let entry = dbMap.get(db);
          if (!entry) {
            entry = { count: 0, schemas: new Map() };
            dbMap.set(db, entry);
          }
          entry.count++;
          entry.schemas.set(sk, (entry.schemas.get(sk) ?? 0) + 1);
        }

        const fFull = getNodeFolderAtDepth(n, 0);
        if (fFull) {
          const parts = fFull.split("/");
          const top = parts[0];
          l1Map.set(top, (l1Map.get(top) ?? 0) + 1);
          if (parts.length > 1) {
            let subMap = l2Map.get(top);
            if (!subMap) {
              subMap = new Map();
              l2Map.set(top, subMap);
            }
            subMap.set(fFull, (subMap.get(fFull) ?? 0) + 1);
          }
        }
      }

      for (const tg of n.tags ?? []) {
        if (tg) tCounts.set(tg, (tCounts.get(tg) ?? 0) + 1);
      }
      const own = getNodeOwner(n);
      if (own) oCounts.set(own, (oCounts.get(own) ?? 0) + 1);
      const acc = getNodeAccess(n);
      if (acc) aCounts.set(acc, (aCounts.get(acc) ?? 0) + 1);
      const pkg = getNodePackage(n);
      if (pkg) pCounts.set(pkg, (pCounts.get(pkg) ?? 0) + 1);

      if (activeGroupBy !== "none") {
        const ck = nodeClusterKey(n, activeGroupBy, activeFolderDepth);
        if (ck) clusterSet.add(ck);
      }
      cols += n.columns?.length ?? 0;
    }

    const sortedDbTree = [...dbMap.entries()]
      .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
      .map(([db, info]) => ({
        db,
        count: info.count,
        schemas: [...info.schemas.entries()].sort((a, b) => a[0].localeCompare(b[0])),
      }));

    return {
      dbTree: sortedDbTree,
      totalSchemas: schemaSet.size,
      l1Folders: [...l1Map.entries()].sort((a, b) => a[0].localeCompare(b[0])),
      l2FoldersByL1: l2Map,
      classCounts: [...cCounts.entries()].sort((a, b) => {
        const oa = OBJECT_CLASS_META[a[0]]?.order ?? 50;
        const ob = OBJECT_CLASS_META[b[0]]?.order ?? 50;
        return oa - ob || a[0].localeCompare(b[0]);
      }),
      matCounts: [...mCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
      tagCounts: [...tCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
      ownerCounts: [...oCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
      accessCounts: [...aCounts.entries()].sort((a, b) => a[0].localeCompare(b[0])),
      packageCounts: [...pCounts.entries()].sort((a, b) => a[0].localeCompare(b[0])),
      totalColumns: cols,
      totalClusters: clusterSet.size,
      clusterKeysSet: clusterSet,
    };
  }, [graph.nodes, activeGroupBy, activeFolderDepth]);

  const visibleCollapsedCount = useMemo(() => {
    if (!collapsedSchemas || collapsedSchemas.size === 0) return 0;
    let count = 0;
    for (const k of collapsedSchemas) {
      if (clusterKeysSet.has(k)) count++;
    }
    return count;
  }, [collapsedSchemas, clusterKeysSet]);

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
  const excludedClasses = filters.excludedClasses ?? [];
  const activeMats = filters.materializations ?? [];
  const excludedMats = filters.excludedMaterializations ?? [];
  const incDbs = filters.databases ?? [];
  const excDbs = filters.excludedDatabases ?? [];
  const incSchemas = filters.schemas ?? [];
  const excSchemas = filters.excludedSchemas ?? [];
  const incFolders = filters.folders ?? [];
  const excFolders = filters.excludedFolders ?? [];
  const incTags = filters.tags ?? [];
  const excTags = filters.excludedTags ?? [];
  const incOwners = filters.owners ?? [];
  const incAccesses = filters.accesses ?? [];
  const incPackages = filters.packages ?? [];

  const activeFilterCount =
    activeClasses.length +
    excludedClasses.length +
    activeMats.length +
    excludedMats.length +
    incDbs.length +
    excDbs.length +
    incSchemas.length +
    excSchemas.length +
    incFolders.length +
    excFolders.length +
    incTags.length +
    excTags.length +
    incOwners.length +
    incAccesses.length +
    incPackages.length +
    (filters.database ? 1 : 0) +
    (filters.folder ? 1 : 0) +
    (filters.selectorQuery?.trim() ? 1 : 0);

  const activeLens = filters.colorLens ?? "layer";

  const resetAllFilters = () =>
    onFiltersChange({
      ...filters,
      types: [],
      classes: [],
      excludedClasses: [],
      materializations: [],
      excludedMaterializations: [],
      databases: [],
      excludedDatabases: [],
      schemas: [],
      excludedSchemas: [],
      folders: [],
      excludedFolders: [],
      tags: [],
      excludedTags: [],
      owners: [],
      accesses: [],
      packages: [],
      selectorQuery: "",
      database: "",
      folder: "",
      mainDb: "",
    });

  return (
    <aside className="w-72 shrink-0 h-full border-r border-[var(--df-border)] bg-[var(--df-surface)] flex flex-col overflow-hidden">
      {/* Compact Stats Header */}
      <div className="p-2.5 border-b border-[var(--df-border)] space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--df-text-subtle)]">
            Overview
          </span>
          <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-[var(--df-surface-2)] text-[var(--df-text-muted)]">
            {graph.dialect}
          </span>
        </div>

        <div className="grid grid-cols-4 gap-1">
          <div className="rounded-lg bg-[var(--df-surface-2)] px-2 py-1">
            <div className="text-xs font-bold tabular-nums text-[var(--df-text)]">
              {graph.stats.node_count}
            </div>
            <div className="text-[9px] uppercase text-[var(--df-text-subtle)]">Nodes</div>
          </div>
          <div className="rounded-lg bg-[var(--df-surface-2)] px-2 py-1">
            <div className="text-xs font-bold tabular-nums text-[var(--df-text)]">
              {graph.stats.edge_count}
            </div>
            <div className="text-[9px] uppercase text-[var(--df-text-subtle)]">Edges</div>
          </div>
          <div className="rounded-lg bg-[var(--df-surface-2)] px-2 py-1">
            <div className="text-xs font-bold tabular-nums text-[var(--df-text)]">
              {totalColumns}
            </div>
            <div className="text-[9px] uppercase text-[var(--df-text-subtle)]">Cols</div>
          </div>
          <div className="rounded-lg bg-[var(--df-surface-2)] px-2 py-1">
            <div className="text-xs font-bold tabular-nums text-[var(--df-text)]">
              {totalSchemas}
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
            className="w-full px-2.5 py-1 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-500 text-xs font-medium flex items-center justify-between gap-2"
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

      {/* 2-Tab Navigation: Filters vs Objects */}
      <div className="p-2 border-b border-[var(--df-border)] grid grid-cols-2 gap-1 bg-[var(--df-surface-2)]/40 shrink-0">
        <button
          type="button"
          onClick={() => setActiveTab("filters")}
          className={`py-1 px-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
            activeTab === "filters"
              ? "bg-[var(--df-surface)] text-[var(--df-text)] shadow-sm"
              : "text-[var(--df-text-muted)] hover:text-[var(--df-text)]"
          }`}
        >
          <SlidersHorizontal className="w-3 h-3 text-[var(--df-accent)]" />
          <span>Filters</span>
          {activeFilterCount > 0 && (
            <span className="px-1.5 py-0.2 rounded-full bg-[var(--df-accent)] text-white text-[9.5px] font-bold">
              {activeFilterCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("objects")}
          className={`py-1 px-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
            activeTab === "objects"
              ? "bg-[var(--df-surface)] text-[var(--df-text)] shadow-sm"
              : "text-[var(--df-text-muted)] hover:text-[var(--df-text)]"
          }`}
        >
          <span>Objects ({visibleNodes.length})</span>
        </button>
      </div>

      {activeTab === "filters" ? (
        <div className="flex-1 overflow-y-auto p-2.5 space-y-3">
          {/* Cluster By */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--df-text-subtle)] inline-flex items-center gap-1">
                <Layers className="w-3 h-3" />
                Cluster By
              </span>
              {activeGroupBy !== "none" && totalClusters > 0 && (
                <span className="text-[10px] font-mono text-[var(--df-text-subtle)]">
                  {visibleCollapsedCount}/{totalClusters}
                </span>
              )}
            </div>

            <div className="grid grid-cols-5 gap-1">
              {(
                [
                  ["none", "Off"],
                  ["database", "DB"],
                  ["schema", "Sch"],
                  ["folder", "Dir"],
                  ["layer", "Layer"],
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
                  className={`py-1 px-1 rounded-md border text-[10.5px] font-medium transition-colors ${
                    activeGroupBy === mode
                      ? "bg-[var(--df-accent-soft)] border-[var(--df-accent)] text-[var(--df-accent)] font-semibold"
                      : "bg-[var(--df-surface-2)] border-[var(--df-border)] text-[var(--df-text-muted)] hover:border-[var(--df-border-strong)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {activeGroupBy === "folder" && (
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="text-[10px] text-[var(--df-text-subtle)]">Folder Depth</span>
                <div className="inline-flex rounded-md border border-[var(--df-border)] bg-[var(--df-surface-2)] p-0.5">
                  {([
                    [1, "L1"],
                    [2, "L2"],
                    [0, "Full"],
                  ] as [FolderDepth, string][]).map(([d, lbl]) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => onFiltersChange({ ...filters, folderDepth: d })}
                      className={`px-2 py-0.5 rounded text-[10px] font-mono ${
                        activeFolderDepth === d
                          ? "bg-[var(--df-surface)] text-[var(--df-accent)] font-bold shadow-sm"
                          : "text-[var(--df-text-muted)]"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            )}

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

          {/* Active Filter Reset Header */}
          {activeFilterCount > 0 && (
            <div className="flex items-center justify-between pt-1 border-t border-[var(--df-border)]">
              <span className="text-[10.5px] font-semibold text-[var(--df-accent)]">
                {activeFilterCount} filter{activeFilterCount > 1 ? "s" : ""} active
              </span>
              <button
                type="button"
                onClick={resetAllFilters}
                className="text-[11px] font-semibold text-[var(--df-accent)] hover:underline"
              >
                Reset all
              </button>
            </div>
          )}

          {/* Databases & Schemas Collapsible Multi-Select Tree */}
          {dbTree.length > 0 && (
            <div className="space-y-1.5 border-t border-[var(--df-border)] pt-2">
              <button
                type="button"
                onClick={() => setSchemasExpanded((v) => !v)}
                className="w-full flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wider text-[var(--df-text-subtle)] hover:text-[var(--df-text)]"
              >
                <span className="inline-flex items-center gap-1">
                  {schemasExpanded ? (
                    <ChevronDown className="w-3 h-3" />
                  ) : (
                    <ChevronRight className="w-3 h-3" />
                  )}
                  Databases & Schemas ({totalSchemas})
                </span>
                {(incDbs.length + excDbs.length + incSchemas.length + excSchemas.length > 0) && (
                  <span className="text-[10px] font-mono text-[var(--df-accent)]">
                    {incDbs.length + incSchemas.length} in / {excDbs.length + excSchemas.length} ex
                  </span>
                )}
              </button>

              {schemasExpanded && (
                <div className="space-y-1">
                  {totalSchemas > 6 && (
                    <input
                      type="text"
                      value={schemaFilterText}
                      onChange={(e) => setSchemaFilterText(e.target.value)}
                      placeholder="Filter schemas..."
                      className="w-full h-6 px-2 rounded border border-[var(--df-border)] bg-[var(--df-surface-2)] text-[11px] text-[var(--df-text)] outline-none focus:border-[var(--df-accent)]"
                    />
                  )}
                  <div className="space-y-1 max-h-44 overflow-y-auto pr-0.5">
                    {dbTree.map(({ db, count, schemas }) => {
                      const sq = schemaFilterText.trim().toLowerCase();
                      const filteredSchemas = sq
                        ? schemas.filter(([sk]) => sk.toLowerCase().includes(sq))
                        : schemas;
                      if (sq && !db.toLowerCase().includes(sq) && filteredSchemas.length === 0) {
                        return null;
                      }
                      const dbIncluded = incDbs.includes(db);
                      const dbExcluded = excDbs.includes(db);
                      const isOpen = expandedDbNodes.has(db) || dbTree.length <= 3 || !!sq;
                      return (
                        <div key={db} className="space-y-0.5">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedDbNodes((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(db)) next.delete(db);
                                  else next.add(db);
                                  return next;
                                })
                              }
                              className="p-0.5 text-[var(--df-text-subtle)] hover:text-[var(--df-text)]"
                            >
                              {isOpen ? (
                                <ChevronDown className="w-3 h-3" />
                              ) : (
                                <ChevronRight className="w-3 h-3" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onFiltersChange({
                                  ...filters,
                                  databases: toggleArrayItem(filters.databases, db),
                                  excludedDatabases: excDbs.filter((x) => x !== db),
                                })
                              }
                              className={`flex-1 flex items-center justify-between px-1.5 py-0.5 rounded text-[11px] text-left transition-colors ${
                                dbIncluded
                                  ? "bg-[var(--df-accent-soft)] text-[var(--df-accent)] font-semibold"
                                  : dbExcluded
                                    ? "bg-rose-500/12 text-rose-500 line-through"
                                    : "hover:bg-[var(--df-surface-2)] text-[var(--df-text)]"
                              }`}
                            >
                              <span className="truncate font-mono">{db}</span>
                              <span className="text-[10px] font-mono opacity-75 ml-1">
                                {count}
                              </span>
                            </button>
                            <button
                              type="button"
                              title={`Exclude database ${db}`}
                              onClick={() =>
                                onFiltersChange({
                                  ...filters,
                                  excludedDatabases: toggleArrayItem(filters.excludedDatabases, db),
                                  databases: incDbs.filter((x) => x !== db),
                                })
                              }
                              className={`p-0.5 rounded ${
                                dbExcluded
                                  ? "bg-rose-500 text-white"
                                  : "text-[var(--df-text-subtle)] hover:bg-rose-500/15 hover:text-rose-500"
                              }`}
                            >
                              <Minus className="w-2.5 h-2.5" />
                            </button>
                          </div>

                          {isOpen && (
                            <div className="pl-4 space-y-0.5">
                              {filteredSchemas.map(([sk, scnt]) => {
                                const skIn = incSchemas.includes(sk);
                                const skEx = excSchemas.includes(sk);
                                const shortLabel = sk.startsWith(`${db}.`)
                                  ? sk.slice(db.length + 1)
                                  : sk;
                                return (
                                  <div key={sk} className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onFiltersChange({
                                          ...filters,
                                          schemas: toggleArrayItem(filters.schemas, sk),
                                          excludedSchemas: excSchemas.filter((x) => x !== sk),
                                        })
                                      }
                                      className={`flex-1 flex items-center justify-between px-1.5 py-0.5 rounded text-[10.5px] text-left transition-colors ${
                                        skIn
                                          ? "bg-[var(--df-accent-soft)] text-[var(--df-accent)] font-semibold"
                                          : skEx
                                            ? "bg-rose-500/12 text-rose-500 line-through"
                                            : "hover:bg-[var(--df-surface-2)] text-[var(--df-text-muted)]"
                                      }`}
                                      title={sk}
                                    >
                                      <span className="truncate font-mono">{shortLabel}</span>
                                      <span className="text-[9.5px] font-mono opacity-75 ml-1">
                                        {scnt}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      title={`Exclude schema ${sk}`}
                                      onClick={() =>
                                        onFiltersChange({
                                          ...filters,
                                          excludedSchemas: toggleArrayItem(
                                            filters.excludedSchemas,
                                            sk,
                                          ),
                                          schemas: incSchemas.filter((x) => x !== sk),
                                        })
                                      }
                                      className={`p-0.5 rounded ${
                                        skEx
                                          ? "bg-rose-500 text-white"
                                          : "text-[var(--df-text-subtle)] hover:bg-rose-500/15 hover:text-rose-500"
                                      }`}
                                    >
                                      <Minus className="w-2.5 h-2.5" />
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Folders Tree */}
          {l1Folders.length > 0 && (
            <div className="space-y-1.5 border-t border-[var(--df-border)] pt-2">
              <button
                type="button"
                onClick={() => setFoldersExpanded((v) => !v)}
                className="w-full flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wider text-[var(--df-text-subtle)] hover:text-[var(--df-text)]"
              >
                <span className="inline-flex items-center gap-1">
                  {foldersExpanded ? (
                    <ChevronDown className="w-3 h-3" />
                  ) : (
                    <ChevronRight className="w-3 h-3" />
                  )}
                  <FolderTree className="w-3 h-3" />
                  Folders ({l1Folders.length})
                </span>
                {incFolders.length + excFolders.length > 0 && (
                  <span className="text-[10px] font-mono text-[var(--df-accent)]">
                    {incFolders.length} in / {excFolders.length} ex
                  </span>
                )}
              </button>

              {foldersExpanded && (
                <div className="space-y-1 max-h-40 overflow-y-auto pr-0.5">
                  {l1Folders.map(([topFolder, cnt]) => {
                    const topIn = incFolders.includes(topFolder);
                    const topEx = excFolders.includes(topFolder);
                    const subFolders = l2FoldersByL1.get(topFolder);
                    return (
                      <div key={topFolder} className="space-y-0.5">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              onFiltersChange({
                                ...filters,
                                folders: toggleArrayItem(filters.folders, topFolder),
                                excludedFolders: excFolders.filter((x) => x !== topFolder),
                              })
                            }
                            className={`flex-1 flex items-center justify-between px-1.5 py-0.5 rounded text-[11px] font-mono text-left ${
                              topIn
                                ? "bg-[var(--df-accent-soft)] text-[var(--df-accent)] font-semibold"
                                : topEx
                                  ? "bg-rose-500/12 text-rose-500 line-through"
                                  : "hover:bg-[var(--df-surface-2)] text-[var(--df-text)]"
                            }`}
                          >
                            <span className="truncate">{topFolder}</span>
                            <span className="text-[9.5px] opacity-75 ml-1">{cnt}</span>
                          </button>
                          <button
                            type="button"
                            title={`Exclude folder ${topFolder}`}
                            onClick={() =>
                              onFiltersChange({
                                ...filters,
                                excludedFolders: toggleArrayItem(filters.excludedFolders, topFolder),
                                folders: incFolders.filter((x) => x !== topFolder),
                              })
                            }
                            className={`p-0.5 rounded ${
                              topEx
                                ? "bg-rose-500 text-white"
                                : "text-[var(--df-text-subtle)] hover:bg-rose-500/15 hover:text-rose-500"
                            }`}
                          >
                            <Minus className="w-2.5 h-2.5" />
                          </button>
                        </div>
                        {subFolders && subFolders.size > 0 && (
                          <div className="pl-3 space-y-0.5">
                            {[...subFolders.entries()]
                              .sort((a, b) => a[0].localeCompare(b[0]))
                              .map(([subPath, subCnt]) => {
                                const subIn = incFolders.includes(subPath);
                                const subEx = excFolders.includes(subPath);
                                return (
                                  <div key={subPath} className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onFiltersChange({
                                          ...filters,
                                          folders: toggleArrayItem(filters.folders, subPath),
                                          excludedFolders: excFolders.filter((x) => x !== subPath),
                                        })
                                      }
                                      className={`flex-1 flex items-center justify-between px-1.5 py-0.5 rounded text-[10px] font-mono text-left ${
                                        subIn
                                          ? "bg-[var(--df-accent-soft)] text-[var(--df-accent)] font-semibold"
                                          : subEx
                                            ? "bg-rose-500/12 text-rose-500 line-through"
                                            : "hover:bg-[var(--df-surface-2)] text-[var(--df-text-muted)]"
                                      }`}
                                    >
                                      <span className="truncate">{subPath}</span>
                                      <span className="opacity-75 ml-1">{subCnt}</span>
                                    </button>
                                  </div>
                                );
                              })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Object Classes / Layers (Click = Include, Alt+Click = Exclude) */}
          <div className="space-y-1.5 border-t border-[var(--df-border)] pt-2">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--df-text-subtle)]">
                Object Classes
              </span>
              <span className="text-[9.5px] text-[var(--df-text-subtle)]">Alt+click: exclude</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {classCounts.map(([clsKey, count]) => {
                const meta = OBJECT_CLASS_META[clsKey] ?? OBJECT_CLASS_META.unknown;
                const active = activeClasses.includes(clsKey);
                const excluded = excludedClasses.includes(clsKey);
                return (
                  <button
                    key={clsKey}
                    type="button"
                    onClick={(e) => {
                      if (e.altKey) {
                        onFiltersChange({
                          ...filters,
                          excludedClasses: toggleArrayItem(filters.excludedClasses, clsKey),
                          classes: activeClasses.filter((x) => x !== clsKey),
                        });
                      } else {
                        onFiltersChange({
                          ...filters,
                          classes: toggleArrayItem(filters.classes, clsKey),
                          excludedClasses: excludedClasses.filter((x) => x !== clsKey),
                        });
                      }
                    }}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10.5px] transition-colors ${
                      active
                        ? "bg-[var(--df-accent-soft)] border-[var(--df-accent)] text-[var(--df-text)] font-semibold"
                        : excluded
                          ? "bg-rose-500/12 border-rose-500/40 text-rose-500 line-through"
                          : "bg-[var(--df-surface-2)] border-[var(--df-border)] text-[var(--df-text-muted)] hover:border-[var(--df-border-strong)]"
                    }`}
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: excluded ? "#ef4444" : meta.accent }}
                    />
                    <span>
                      {meta.label} ({count})
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Materialization */}
          {matCounts.length > 0 && (
            <div className="space-y-1 border-t border-[var(--df-border)] pt-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--df-text-subtle)]">
                  Materialization
                </span>
                <span className="text-[9.5px] text-[var(--df-text-subtle)]">Alt+click: exclude</span>
              </div>
              <div className="flex flex-wrap gap-1">
                {matCounts.map(([matKey, count]) => {
                  const meta = MATERIALIZATION_META[matKey];
                  const active = activeMats.includes(matKey);
                  const excluded = excludedMats.includes(matKey);
                  return (
                    <button
                      key={matKey}
                      type="button"
                      onClick={(e) => {
                        if (e.altKey) {
                          onFiltersChange({
                            ...filters,
                            excludedMaterializations: toggleArrayItem(
                              filters.excludedMaterializations,
                              matKey,
                            ),
                            materializations: activeMats.filter((x) => x !== matKey),
                          });
                        } else {
                          onFiltersChange({
                            ...filters,
                            materializations: toggleArrayItem(filters.materializations, matKey),
                            excludedMaterializations: excludedMats.filter((x) => x !== matKey),
                          });
                        }
                      }}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[9.5px] font-mono transition-colors ${
                        active
                          ? "bg-[var(--df-accent-soft)] border-[var(--df-accent)] text-[var(--df-text)] font-semibold"
                          : excluded
                            ? "bg-rose-500/12 border-rose-500/40 text-rose-500 line-through"
                            : "bg-[var(--df-surface-2)] border-[var(--df-border)] text-[var(--df-text-muted)] hover:border-[var(--df-border-strong)]"
                      }`}
                    >
                      <span
                        style={{
                          color: excluded ? "#ef4444" : (meta?.accent ?? "var(--df-text-muted)"),
                        }}
                      >
                        {meta?.short ?? matKey.toUpperCase()}
                      </span>
                      <span className="opacity-75">{count}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Tags, Owners, Access & Packages */}
          {(tagCounts.length > 0 || ownerCounts.length > 0 || accessCounts.length > 0) && (
            <div className="space-y-1.5 border-t border-[var(--df-border)] pt-2">
              <button
                type="button"
                onClick={() => setGovExpanded((v) => !v)}
                className="w-full flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wider text-[var(--df-text-subtle)] hover:text-[var(--df-text)]"
              >
                <span className="inline-flex items-center gap-1">
                  {govExpanded ? (
                    <ChevronDown className="w-3 h-3" />
                  ) : (
                    <ChevronRight className="w-3 h-3" />
                  )}
                  <Tag className="w-3 h-3" />
                  Tags & Governance
                </span>
                {(incTags.length + incOwners.length + incAccesses.length + incPackages.length > 0) && (
                  <span className="text-[10px] font-mono text-[var(--df-accent)]">active</span>
                )}
              </button>

              {govExpanded && (
                <div className="space-y-2">
                  {tagCounts.length > 0 && (
                    <div className="space-y-1">
                      <span className="text-[9.5px] uppercase text-[var(--df-text-subtle)]">Tags</span>
                      <div className="flex flex-wrap gap-1">
                        {tagCounts.slice(0, 14).map(([tg, cnt]) => {
                          const active = incTags.includes(tg);
                          return (
                            <button
                              key={tg}
                              type="button"
                              onClick={() =>
                                onFiltersChange({
                                  ...filters,
                                  tags: toggleArrayItem(filters.tags, tg),
                                })
                              }
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-mono ${
                                active
                                  ? "bg-[var(--df-accent-soft)] border-[var(--df-accent)] text-[var(--df-accent)] font-semibold"
                                  : "bg-[var(--df-surface-2)] border-[var(--df-border)] text-[var(--df-text-muted)]"
                              }`}
                            >
                              #{tg} ({cnt})
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {ownerCounts.length > 0 && (
                    <div className="space-y-1">
                      <span className="text-[9.5px] uppercase text-[var(--df-text-subtle)]">
                        Owners
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {ownerCounts.map(([own, cnt]) => {
                          const active = incOwners.includes(own);
                          return (
                            <button
                              key={own}
                              type="button"
                              onClick={() =>
                                onFiltersChange({
                                  ...filters,
                                  owners: toggleArrayItem(filters.owners, own),
                                })
                              }
                              className={`px-1.5 py-0.5 rounded border text-[10px] ${
                                active
                                  ? "bg-[var(--df-accent-soft)] border-[var(--df-accent)] text-[var(--df-accent)] font-semibold"
                                  : "bg-[var(--df-surface-2)] border-[var(--df-border)] text-[var(--df-text-muted)]"
                              }`}
                            >
                              {own} ({cnt})
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {accessCounts.length > 0 && (
                    <div className="space-y-1">
                      <span className="text-[9.5px] uppercase text-[var(--df-text-subtle)]">
                        Access
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {accessCounts.map(([acc, cnt]) => {
                          const active = incAccesses.includes(acc);
                          return (
                            <button
                              key={acc}
                              type="button"
                              onClick={() =>
                                onFiltersChange({
                                  ...filters,
                                  accesses: toggleArrayItem(filters.accesses, acc),
                                })
                              }
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-mono uppercase ${
                                active
                                  ? "bg-[var(--df-accent-soft)] border-[var(--df-accent)] text-[var(--df-accent)] font-semibold"
                                  : "bg-[var(--df-surface-2)] border-[var(--df-border)] text-[var(--df-text-muted)]"
                              }`}
                            >
                              {acc} ({cnt})
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {packageCounts.length > 1 && (
                    <div className="space-y-1">
                      <span className="text-[9.5px] uppercase text-[var(--df-text-subtle)]">
                        Packages
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {packageCounts.map(([pkg, cnt]) => {
                          const active = incPackages.includes(pkg);
                          return (
                            <button
                              key={pkg}
                              type="button"
                              onClick={() =>
                                onFiltersChange({
                                  ...filters,
                                  packages: toggleArrayItem(filters.packages, pkg),
                                })
                              }
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-mono ${
                                active
                                  ? "bg-[var(--df-accent-soft)] border-[var(--df-accent)] text-[var(--df-accent)] font-semibold"
                                  : "bg-[var(--df-surface-2)] border-[var(--df-border)] text-[var(--df-text-muted)]"
                              }`}
                            >
                              {pkg} ({cnt})
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Display Toggles */}
          <div className="space-y-1 border-t border-[var(--df-border)] pt-2 text-xs text-[var(--df-text-muted)]">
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
                onChange={(e) =>
                  onFiltersChange({ ...filters, showColumnEdges: e.target.checked })
                }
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
      ) : (
        /* Objects Explorer Tab */
        <div className="flex-1 flex flex-col min-h-0">
          <div className="p-2.5 pb-2">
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
              const lensColor = resolveNodeLensColor(n, activeLens, blastRadiusMap, maxBlastRadius);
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
                      style={{ backgroundColor: isDropped ? "#dc2626" : lensColor }}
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
        </div>
      )}
    </aside>
  );
};
