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
  filterAndFocusGraph,
  pathsBetween,
  renderMermaid,
  traceColumnLineage,
} from "./lib/graphUtils";
import type {
  ColumnTraceResult,
  DataFlowGraph,
  EditState,
  FilterState,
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
  database: "",
  folder: "",
  mainDb: "",
  layout: "LR",
  groupBySchema: true,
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
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [focusIds, setFocusIds] = useState<string[]>(payload?.focus ?? []);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [columnTrace, setColumnTrace] = useState<ColumnTraceResult | null>(null);
  const [pathTrace, setPathTrace] = useState<PathsBetweenResult | null>(null);
  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(new Set());
  const [collapsedSchemas, setCollapsedSchemas] = useState<Set<string>>(new Set());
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

  const { nodes: visibleNodes, edges: visibleEdges } = useMemo(() => {
    if (!effectiveGraph) return { nodes: [], edges: [] };
    return filterAndFocusGraph(effectiveGraph, filters, focusIds, null);
  }, [effectiveGraph, filters, focusIds]);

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

  const handleFocusNode = useCallback((nodeId: string) => {
    setFocusIds((prev) =>
      prev.length === 1 && prev[0] === nodeId ? [] : [nodeId],
    );
    setFitSeq((s) => s + 1);
  }, []);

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
        groupBySchema={filters.groupBySchema}
        onToggleGroupBySchema={() =>
          setFilters((f) => ({ ...f, groupBySchema: !f.groupBySchema }))
        }
        focusCount={focusIds.length}
        onClearFocus={() => {
          setFocusIds([]);
          setFitSeq((s) => s + 1);
        }}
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
            onFiltersChange={setFilters}
            selectedId={selectedId}
            droppedIds={edits.droppedIds}
            onSelectNode={(id) => {
              setSelectedId(id);
              setCenterRequest((prev) => ({ id, seq: (prev?.seq ?? 0) + 1 }));
            }}
          />
        )}

        <LineageCanvas
          nodes={visibleNodes}
          edges={visibleEdges}
          direction={filters.layout}
          groupBySchema={filters.groupBySchema}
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
          onTraceColumn={handleTraceColumn}
          onClearTrace={() => {
            setColumnTrace(null);
            setPathTrace(null);
          }}
          onDirectionChange={(dir) => setFilters((f) => ({ ...f, layout: dir }))}
          onToggleGroupBySchema={() =>
            setFilters((f) => ({ ...f, groupBySchema: !f.groupBySchema }))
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
            onSelectNode={(id) => {
              setSelectedId(id);
              setCenterRequest((prev) => ({ id, seq: (prev?.seq ?? 0) + 1 }));
            }}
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
        onSelectNode={(id) => {
          setSelectedId(id);
          setCenterRequest((prev) => ({ id, seq: (prev?.seq ?? 0) + 1 }));
        }}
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

