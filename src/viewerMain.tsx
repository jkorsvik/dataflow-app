import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactDOM from "react-dom/client";
import "./App.css";
import type { LayoutResult } from "./canvas/layout";
import type { CanvasVisualState } from "./canvas/renderer";
import { exportLayoutToSvg, renderLayoutToPngBlob } from "./canvas/svgExport";
import { DropScriptModal } from "./components/DropScriptModal";
import { InspectorPanel } from "./components/InspectorPanel";
import { LineageCanvas } from "./components/LineageCanvas";
import { SearchPalette } from "./components/SearchPalette";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import {
  applyEditsToGraph,
  computeDropScript,
  computeHiddenNeighborCounts,
  filterAndFocusGraph,
  getAdaptiveGraphDefaults,
  nodeClusterKey,
  pathsBetween,
  renderMermaid,
  traceColumnLineage,
} from "./lib/graphUtils";
import type {
  ColumnTraceResult,
  DataFlowGraph,
  EditState,
  FilterState,
  FocusDepth,
  GroupByMode,
  PathsBetweenResult,
} from "./types/graph";

interface ViewerPayload {
  title: string;
  theme: "auto" | "light" | "dark";
  focus: string[];
  graph: DataFlowGraph;
}

const EMPTY_EDITS: EditState = {
  droppedIds: [],
  addedNodes: [],
  addedEdges: [],
  removedEdges: [],
};

const DEFAULT_FILTERS: FilterState = {
  showCtes: true,
  hideOrphans: false,
  highlightCycles: false,
  types: [],
  classes: [],
  materializations: [],
  database: "",
  folder: "",
  mainDb: "",
  layout: "LR",
  groupBy: "none",
  groupBySchema: false,
  showColumnEdges: false,
  zenMode: false,
};

function downloadFile(filename: string, data: string | Blob, mime = "text/plain") {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function loadPayload(): ViewerPayload | null {
  const el = document.getElementById("dataflow-payload");
  if (!el) return null;
  const raw = (el.textContent || "").trim();
  if (!raw || !raw.startsWith("{")) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as ViewerPayload;
    if (parsed && parsed.graph && Array.isArray(parsed.graph.nodes)) {
      return parsed;
    }
  } catch (err) {
    console.error("Failed to parse DataFlow viewer payload:", err);
  }
  return null;
}

const ViewerApp: React.FC<{ payload: ViewerPayload | null }> = ({ payload }) => {
  const rawGraph = payload?.graph ?? null;
  const initialAdaptive = useMemo(
    () => (rawGraph ? getAdaptiveGraphDefaults(rawGraph) : null),
    [rawGraph],
  );
  const initialFocus = payload?.focus ?? [];

  const [filters, setFilters] = useState<FilterState>(() =>
    initialAdaptive
      ? {
          ...DEFAULT_FILTERS,
          showCtes: initialAdaptive.showCtes,
          groupBy: initialAdaptive.groupBy,
          groupBySchema: initialAdaptive.groupBy === "schema",
        }
      : DEFAULT_FILTERS,
  );
  const [focusIds, setFocusIds] = useState<string[]>(initialFocus);
  const [focusDepth, setFocusDepth] = useState<FocusDepth>({ upDepth: 2, downDepth: 2 });
  const [frontierExtraIds, setFrontierExtraIds] = useState<Set<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [columnTrace, setColumnTrace] = useState<ColumnTraceResult | null>(null);
  const [pathTrace, setPathTrace] = useState<PathsBetweenResult | null>(null);
  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(new Set());
  const [collapsedSchemas, setCollapsedSchemas] = useState<Set<string>>(() =>
    initialFocus.length === 0 && initialAdaptive
      ? initialAdaptive.collapsedGroups
      : new Set(),
  );
  const [autoExpandColumns, setAutoExpandColumns] = useState(false);
  const [fitSeq, setFitSeq] = useState(0);
  const [centerRequest, setCenterRequest] = useState<{ id: string; seq: number } | null>(null);
  const [edits, setEdits] = useState<EditState>(EMPTY_EDITS);
  const [undoStack, setUndoStack] = useState<EditState[]>([]);
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (payload?.theme === "dark") return true;
    if (payload?.theme === "light") return false;
    return (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-color-scheme: dark)").matches
    );
  });
  const [searchOpen, setSearchOpen] = useState(false);
  const [dropModalOpen, setDropModalOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const latestLayoutRef = useRef<{ layout: LayoutResult; state: CanvasVisualState } | null>(null);

  const notify = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((cur) => (cur === msg ? null : cur)), 2400);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
  }, [isDark]);

  const effectiveGraph = useMemo(() => {
    if (!rawGraph) return null;
    return applyEditsToGraph(rawGraph, edits);
  }, [rawGraph, edits]);

  const activeGroupBy: GroupByMode =
    filters.groupBy ?? (filters.groupBySchema ? "schema" : "none");

  const { nodes: filteredBaseNodes } = useMemo(() => {
    if (!effectiveGraph) return { nodes: [], edges: [] };
    return filterAndFocusGraph(effectiveGraph, filters, [], null);
  }, [effectiveGraph, filters]);

  const allowedNodeIds = useMemo(
    () => new Set(filteredBaseNodes.map((n) => n.id)),
    [filteredBaseNodes],
  );

  const { nodes: visibleNodes, edges: visibleEdges } = useMemo(() => {
    if (!effectiveGraph) return { nodes: [], edges: [] };
    return filterAndFocusGraph(
      effectiveGraph,
      filters,
      focusIds,
      focusDepth,
      frontierExtraIds,
    );
  }, [effectiveGraph, filters, focusIds, focusDepth, frontierExtraIds]);

  const hiddenNeighbors = useMemo(() => {
    if (!effectiveGraph || focusIds.length === 0) return undefined;
    const visibleSet = new Set(visibleNodes.map((n) => n.id));
    return computeHiddenNeighborCounts(effectiveGraph, visibleSet, allowedNodeIds);
  }, [effectiveGraph, focusIds.length, visibleNodes, allowedNodeIds]);

  const allClusterKeys = useMemo(() => {
    if (activeGroupBy === "none") return [];
    const s = new Set<string>();
    for (const n of visibleNodes) {
      const ck = nodeClusterKey(n, activeGroupBy);
      if (ck) s.add(ck);
    }
    return [...s];
  }, [visibleNodes, activeGroupBy]);

  const focusLabels = useMemo(() => {
    if (!effectiveGraph || focusIds.length === 0) return [];
    return focusIds.map(
      (fid) => effectiveGraph.nodes.find((n) => n.id === fid)?.label ?? fid,
    );
  }, [effectiveGraph, focusIds]);

  const selectedNode = useMemo(() => {
    if (!effectiveGraph || !selectedId) return null;
    return effectiveGraph.nodes.find((n) => n.id === selectedId) ?? null;
  }, [effectiveGraph, selectedId]);

  const cycleNodeIds = useMemo(() => {
    if (!effectiveGraph) return [];
    const set = new Set<string>();
    for (const cyc of effectiveGraph.stats.cycles) {
      for (const id of cyc) set.add(id);
    }
    return [...set];
  }, [effectiveGraph]);

  const collapseLargeGraphIfNeeded = useCallback(
    (mode: GroupByMode, currentFocusLen: number) => {
      if (
        mode !== "none" &&
        (effectiveGraph?.nodes.length ?? 0) > 60 &&
        currentFocusLen === 0
      ) {
        const nextCollapsed = new Set<string>();
        for (const n of effectiveGraph?.nodes ?? []) {
          const ck = nodeClusterKey(n, mode);
          if (ck) nextCollapsed.add(ck);
        }
        setCollapsedSchemas(nextCollapsed);
      } else {
        setCollapsedSchemas(new Set());
      }
      setFitSeq((s) => s + 1);
    },
    [effectiveGraph],
  );

  const handleGroupByChange = useCallback(
    (mode: GroupByMode) => {
      setFilters((f) => ({ ...f, groupBy: mode, groupBySchema: mode === "schema" }));
      collapseLargeGraphIfNeeded(mode, focusIds.length);
    },
    [focusIds.length, collapseLargeGraphIfNeeded],
  );

  const handleFiltersChange = useCallback(
    (next: FilterState) => {
      const prevMode = filters.groupBy ?? (filters.groupBySchema ? "schema" : "none");
      const nextMode = next.groupBy ?? (next.groupBySchema ? "schema" : "none");
      setFilters(next);
      if (nextMode !== prevMode) {
        collapseLargeGraphIfNeeded(nextMode, focusIds.length);
      }
    },
    [filters, focusIds.length, collapseLargeGraphIfNeeded],
  );

  const handleClearFocus = useCallback(() => {
    setFocusIds([]);
    setFrontierExtraIds(new Set());
    collapseLargeGraphIfNeeded(activeGroupBy, 0);
  }, [activeGroupBy, collapseLargeGraphIfNeeded]);

  const revealAndSelectNode = useCallback(
    (nodeId: string) => {
      if (effectiveGraph && activeGroupBy !== "none") {
        const nd = effectiveGraph.nodes.find((n) => n.id === nodeId);
        if (nd) {
          const ck = nodeClusterKey(nd, activeGroupBy);
          if (ck) {
            setCollapsedSchemas((prev) => {
              if (!prev.has(ck)) return prev;
              const next = new Set(prev);
              next.delete(ck);
              return next;
            });
          }
        }
      }
      setSelectedId(nodeId);
      setCenterRequest((prev) => ({ id: nodeId, seq: (prev?.seq ?? 0) + 1 }));
    },
    [effectiveGraph, activeGroupBy],
  );

  const handleFocusNode = useCallback(
    (nodeId: string) => {
      if (focusIds.length === 1 && focusIds[0] === nodeId) {
        handleClearFocus();
        return;
      }
      setFocusDepth({ upDepth: 2, downDepth: 2 });
      setFrontierExtraIds(new Set());
      setCollapsedSchemas(new Set());
      setCenterRequest(null);
      setFocusIds([nodeId]);
      setFitSeq((s) => s + 1);
    },
    [focusIds, handleClearFocus],
  );

  const handleExpandFrontier = useCallback(
    (nodeId: string, side: "up" | "down") => {
      if (!effectiveGraph) return;
      setFrontierExtraIds((prev) => {
        const next = new Set(prev);
        for (const e of effectiveGraph.edges) {
          if (e.source === e.target) continue;
          if (side === "up" && e.target === nodeId) next.add(e.source);
          if (side === "down" && e.source === nodeId) next.add(e.target);
        }
        return next;
      });
    },
    [effectiveGraph],
  );

  const handleTraceColumn = useCallback(
    (nodeId: string, columnName: string) => {
      if (!effectiveGraph) return;
      const res = traceColumnLineage(effectiveGraph, nodeId, columnName);
      setPathTrace(null);
      setColumnTrace(res);
      setSelectedId(nodeId);
      setExpandedNodes((prev) => {
        const next = new Set(prev);
        next.add(nodeId);
        for (const [nid] of res.nodes) next.add(nid);
        return next;
      });
    },
    [effectiveGraph],
  );

  const handleSelectCanvasNode = useCallback(
    (nodeId: string | null, opts?: { shiftKey?: boolean }) => {
      if (!nodeId) {
        setSelectedId(null);
        return;
      }
      if (opts?.shiftKey && selectedId && selectedId !== nodeId && effectiveGraph) {
        let trace = pathsBetween(effectiveGraph, selectedId, nodeId);
        if (trace.node_ids.length === 0) {
          trace = pathsBetween(effectiveGraph, nodeId, selectedId);
        }
        if (trace.node_ids.length > 0) {
          setColumnTrace(null);
          setPathTrace(trace);
          notify(`Path highlighted: ${trace.node_ids.length} nodes`);
        } else {
          notify(`No directed path between ${selectedId} and ${nodeId}`);
        }
        return;
      }
      setPathTrace(null);
      setSelectedId(nodeId);
    },
    [selectedId, effectiveGraph, notify],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const meta = e.metaKey || e.ctrlKey;
      const inInput =
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement;
      if (meta && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (effectiveGraph) setSearchOpen(true);
      } else if (meta && e.key === "\\") {
        e.preventDefault();
        setFilters((f) => ({ ...f, zenMode: !f.zenMode }));
      } else if (!inInput && !meta && e.key.toLowerCase() === "f" && selectedId) {
        e.preventDefault();
        handleFocusNode(selectedId);
      } else if (!inInput && !meta && e.key === "0" && effectiveGraph) {
        e.preventDefault();
        setFitSeq((s) => s + 1);
      } else if (e.key === "Escape") {
        if (searchOpen) setSearchOpen(false);
        else if (dropModalOpen) setDropModalOpen(false);
        else if (columnTrace || pathTrace) {
          setColumnTrace(null);
          setPathTrace(null);
        } else if (selectedId) {
          setSelectedId(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [effectiveGraph, selectedId, searchOpen, dropModalOpen, columnTrace, pathTrace, handleFocusNode]);

  if (!effectiveGraph) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[var(--df-bg)] text-[var(--df-text)] p-6">
        <div className="max-w-md rounded-2xl border border-[var(--df-border-strong)] bg-[var(--df-surface)] p-6 text-center space-y-2 shadow-xl">
          <div className="text-base font-bold">DataFlow Standalone Viewer</div>
          <p className="text-xs text-[var(--df-text-muted)]">
            No lineage payload embedded in this viewer HTML document. Generate a populated file using{" "}
            <code className="font-mono">dataflow build</code> or Export → Standalone HTML.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-[var(--df-bg)] text-[var(--df-text)] overflow-hidden">
      <TopBar
        readOnly
        hasGraph
        graphSource={payload?.title || effectiveGraph.source}
        dialect={effectiveGraph.dialect}
        isDark={isDark}
        onToggleTheme={() => setIsDark((d) => !d)}
        zenMode={filters.zenMode}
        onToggleZenMode={() => setFilters((f) => ({ ...f, zenMode: !f.zenMode }))}
        groupBy={activeGroupBy}
        onGroupByChange={handleGroupByChange}
        groupBySchema={filters.groupBySchema}
        onToggleGroupBySchema={() =>
          handleGroupByChange(activeGroupBy === "schema" ? "none" : "schema")
        }
        focusCount={focusIds.length}
        onClearFocus={handleClearFocus}
        droppedCount={edits.droppedIds.length}
        canUndo={undoStack.length > 0}
        onUndo={() => {
          setUndoStack((prev) => {
            if (!prev.length) return prev;
            const last = prev[prev.length - 1];
            setEdits(last);
            return prev.slice(0, -1);
          });
        }}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenDropModal={() => setDropModalOpen(true)}
        onExportSvg={() => {
          if (latestLayoutRef.current) {
            downloadFile(
              "lineage.svg",
              exportLayoutToSvg(latestLayoutRef.current.layout, latestLayoutRef.current.state, isDark),
              "image/svg+xml",
            );
          }
        }}
        onExportPng={() => {
          if (latestLayoutRef.current) {
            renderLayoutToPngBlob(
              latestLayoutRef.current.layout,
              latestLayoutRef.current.state,
              isDark,
              2,
            ).then((blob) => downloadFile("lineage_2x.png", blob));
          }
        }}
        onExportMermaid={() =>
          downloadFile("lineage.mmd", renderMermaid(effectiveGraph, filters.layout))
        }
        onExportJson={() =>
          downloadFile(
            "dataflow_graph.json",
            JSON.stringify(effectiveGraph, null, 2),
            "application/json",
          )
        }
      />

      {toastMsg && (
        <div className="fixed bottom-16 right-4 z-50 px-3 py-2 rounded-lg bg-[var(--df-surface)] border border-[var(--df-border-strong)] shadow-xl text-xs font-medium text-[var(--df-text)]">
          {toastMsg}
        </div>
      )}

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {!filters.zenMode && (
          <Sidebar
            graph={effectiveGraph}
            visibleNodes={visibleNodes}
            filters={filters}
            onFiltersChange={handleFiltersChange}
            selectedId={selectedId}
            droppedIds={edits.droppedIds}
            collapsedSchemas={collapsedSchemas}
            onCollapseAllClusters={() => {
              setCollapsedSchemas(new Set(allClusterKeys));
              setFitSeq((s) => s + 1);
            }}
            onExpandAllClusters={() => {
              setCollapsedSchemas(new Set());
              setFitSeq((s) => s + 1);
            }}
            onSelectNode={revealAndSelectNode}
          />
        )}

        <LineageCanvas
          nodes={visibleNodes}
          edges={visibleEdges}
          direction={filters.layout}
          groupBySchema={filters.groupBySchema}
          groupBy={activeGroupBy}
          showColumnEdges={filters.showColumnEdges}
          collapsedSchemas={collapsedSchemas}
          expandedNodes={expandedNodes}
          autoExpandColumns={autoExpandColumns}
          selectedId={selectedId}
          droppedIds={edits.droppedIds}
          cycleIds={cycleNodeIds}
          highlightCycles={filters.highlightCycles}
          mainDb={filters.mainDb}
          isDark={isDark}
          columnTrace={columnTrace}
          pathTrace={pathTrace}
          hiddenNeighbors={hiddenNeighbors}
          clusterKeysCount={allClusterKeys.length}
          focusLabels={focusLabels}
          focusDepth={focusDepth}
          fitSeq={fitSeq}
          centerRequest={centerRequest}
          onSelectNode={handleSelectCanvasNode}
          onToggleNodeExpand={(id) =>
            setExpandedNodes((prev) => {
              const next = new Set(prev);
              if (next.has(id)) next.delete(id);
              else next.add(id);
              return next;
            })
          }
          onToggleSchemaCollapse={(schemaName) =>
            setCollapsedSchemas((prev) => {
              const next = new Set(prev);
              if (next.has(schemaName)) next.delete(schemaName);
              else next.add(schemaName);
              return next;
            })
          }
          onCollapseAllClusters={() => {
            setCollapsedSchemas(new Set(allClusterKeys));
            setFitSeq((s) => s + 1);
          }}
          onExpandAllClusters={() => {
            setCollapsedSchemas(new Set());
            setFitSeq((s) => s + 1);
          }}
          onGroupByChange={handleGroupByChange}
          onFocusDepthChange={(next) => {
            setFocusDepth(next);
            setFrontierExtraIds(new Set());
            setFitSeq((s) => s + 1);
          }}
          onClearFocus={handleClearFocus}
          onExpandFrontier={handleExpandFrontier}
          onTraceColumn={handleTraceColumn}
          onClearTrace={() => {
            setColumnTrace(null);
            setPathTrace(null);
          }}
          onDirectionChange={(dir) => setFilters((f) => ({ ...f, layout: dir }))}
          onToggleGroupBySchema={() =>
            handleGroupByChange(activeGroupBy === "schema" ? "none" : "schema")
          }
          onToggleAutoExpandColumns={() => setAutoExpandColumns((v) => !v)}
          onLayoutSnapshot={(layout, state) => {
            latestLayoutRef.current = { layout, state };
          }}
          onExportSvg={(layout, state) => {
            latestLayoutRef.current = { layout, state };
            downloadFile("lineage.svg", exportLayoutToSvg(layout, state, isDark), "image/svg+xml");
          }}
          onExportPng={(layout, state) => {
            latestLayoutRef.current = { layout, state };
            renderLayoutToPngBlob(layout, state, isDark, 2).then((b) =>
              downloadFile("lineage_2x.png", b),
            );
          }}
        />

        {!filters.zenMode && selectedNode && (
          <InspectorPanel
            graph={effectiveGraph}
            node={selectedNode}
            isDropped={edits.droppedIds.includes(selectedNode.id)}
            isFocused={focusIds.includes(selectedNode.id)}
            columnTrace={columnTrace}
            onSelectNode={revealAndSelectNode}
            onFocusNode={handleFocusNode}
            onToggleDrop={(nodeId) => {
              setUndoStack((prev) => [...prev.slice(-19), edits]);
              setEdits((prev) => {
                const exists = prev.droppedIds.includes(nodeId);
                return {
                  ...prev,
                  droppedIds: exists
                    ? prev.droppedIds.filter((x) => x !== nodeId)
                    : [...prev.droppedIds, nodeId],
                };
              });
            }}
            onTraceColumn={handleTraceColumn}
            onClearTrace={() => {
              setColumnTrace(null);
              setPathTrace(null);
            }}
            onClose={() => setSelectedId(null)}
          />
        )}
      </div>

      <SearchPalette
        open={searchOpen}
        nodes={effectiveGraph.nodes}
        onClose={() => setSearchOpen(false)}
        onSelectNode={revealAndSelectNode}
      />

      <DropScriptModal
        open={dropModalOpen}
        graph={effectiveGraph}
        edits={edits}
        onClose={() => setDropModalOpen(false)}
        generateScript={(g, targets, opts) => Promise.resolve(computeDropScript(g, targets, opts))}
        onDownloadScript={(filename, content) => downloadFile(filename, content, "text/sql")}
      />
    </div>
  );
};

function mount() {
  const root = document.getElementById("root");
  if (!root) return;
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <ViewerApp payload={loadPayload()} />
    </React.StrictMode>,
  );
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mount, { once: true });
} else {
  mount();
}
