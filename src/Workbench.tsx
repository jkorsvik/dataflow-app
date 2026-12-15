import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArchitectureMatrixView } from "./components/ArchitectureMatrixView";
import { DropScriptModal } from "./components/DropScriptModal";
import { FilterRibbon } from "./components/FilterRibbon";
import { InspectorPanel } from "./components/InspectorPanel";
import { LineageCanvas } from "./components/LineageCanvas";
import { SchemaCouplingView } from "./components/SchemaCouplingView";
import { SearchPalette } from "./components/SearchPalette";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { workspaceId, type Workspace } from "./lib/workspaces";
import { CompareDialog } from "./components/CompareDialog";
import { ImpactDialog } from "./components/ImpactDialog";
import { TracePanel } from "./components/TracePanel";
import { ScopeBar } from "./components/ScopeBar";
import { traceScene, type Direction } from "./lib/lineageAnalysis";
import { structureOnlyGraph, usesStructureOnly } from "./lib/snapshots";
import { downloadFile } from "./lib/download";
import { preferredDirection, type LayoutResult } from "./canvas/layout";
import type { CanvasVisualState } from "./canvas/renderer";
import { exportLayoutToSvg, renderLayoutToPngBlob } from "./canvas/svgExport";
import type { DiagramSubset } from "./lib/architectureMetrics";
import {
  applyEditsToGraph,
  computeBlastRadiusMap,
  computeHiddenNeighborCounts,
  filterAndFocusGraph,
  getAdaptiveGraphDefaults,
  nodeClusterKey,
  OBJECT_CLASS_META,
  pathsBetween,
  renderMermaid,
  traceColumnLineage,
} from "./lib/graphUtils";
import { getSavedViewPresets, type ViewPreset } from "./lib/presets";
import type {
  ColumnTraceResult,
  Dialect,
  DrillScopeItem,
  EditState,
  FilterState,
  FocusDepth,
  FolderDepth,
  GroupByMode,
  PathsBetweenResult,
  ViewMode,
} from "./types/graph";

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
  excludedClasses: [],
  materializations: [],
  databases: [],
  excludedDatabases: [],
  schemas: [],
  excludedSchemas: [],
  folders: [],
  excludedFolders: [],
  tags: [],
  excludedTags: [],
  owners: [],
  packages: [],
  accesses: [],
  selectorQuery: "",
  database: "",
  folder: "",
  mainDb: "",
  layout: "LR",
  groupBy: "none",
  groupBySchema: false,
  folderDepth: 0,
  edgeMode: "strict",
  colorLens: "layer",
  semanticZoom: false,
  showColumnEdges: false,
  zenMode: false,
};

type Tools = typeof import("./lib/backend");

interface WorkbenchProps {
  workspace: Workspace;
  isDark: boolean;
  onToggleTheme: () => void;
  saved?: Workspace[];
  onSave?: (workspace: Workspace) => void;
  onHome?: () => void;
  onOpenFile?: () => void;
  onOpenFolder?: () => void;
  onPaste?: () => void;
  onDialectChange?: (dialect: Dialect) => void;
  onExportHtml?: Tools["exportHtml"];
  onExportMermaid?: Tools["exportMermaid"];
  onGenerateScript?: Tools["generateDropScript"];
  onParse?: Tools["parseSqlText"];
  onSaveText?: Tools["saveTextOutput"];
  onSavePng?: Tools["savePngOutput"];
}

const emptyIds = new Set<string>();

export function Workbench({
  workspace,
  isDark,
  onToggleTheme,
  saved,
  onSave,
  onHome,
  onOpenFile,
  onOpenFolder,
  onPaste,
  onDialectChange,
  onExportHtml,
  onExportMermaid,
  onGenerateScript,
  onParse,
  onSaveText,
  onSavePng,
}: WorkbenchProps) {
  const rawGraph = workspace.graph;
  const structureOnly = useMemo(() => usesStructureOnly(rawGraph), [rawGraph]);
  const [adaptive] = useState(() => getAdaptiveGraphDefaults(rawGraph));
  const [temporaryDirection, setTemporaryDirection] = useState<"LR" | "TB">();
  const [filters, setFilters] = useState<FilterState>(() => ({
    ...DEFAULT_FILTERS,
    showCtes: adaptive.showCtes,
    groupBy: adaptive.groupBy,
    folderDepth: adaptive.folderDepth,
    groupBySchema: adaptive.groupBy === "schema",
    layout: preferredDirection(
      rawGraph.nodes,
      rawGraph.edges,
      window.innerWidth - 265,
      window.innerHeight - 118,
    ),
    ...workspace.filters,
    zenMode: false,
  }));
  const [viewMode, setViewMode] = useState<ViewMode>(workspace.view ?? "graph");
  const [drillScope, setDrillScope] = useState<DrillScopeItem[]>(workspace.drillScope ?? []);
  const [focusIds, setFocusIds] = useState<string[]>(workspace.focus ?? []);
  const [focusDepth, setFocusDepth] = useState<FocusDepth>(workspace.depth ?? { upDepth: 2, downDepth: 2 });
  const [frontierExtraIds, setFrontierExtraIds] = useState(() => new Set(workspace.extra));
  const [selectedId, setSelectedId] = useState<string | null>(
    workspace.selected ?? workspace.trace?.[0] ?? null,
  );
  const [inspectorTab, setInspectorTab] = useState<"overview" | "columns" | "sql">("overview");
  const [columnTrace, setColumnTrace] = useState<ColumnTraceResult | null>(() =>
    workspace.trace ? traceColumnLineage(rawGraph, ...workspace.trace) : null,
  );
  const [subset, setSubset] = useState<DiagramSubset | null>(null);
  const [pathTrace, setPathTrace] = useState<PathsBetweenResult | null>(null);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [expandedNodes, setExpandedNodes] = useState(() => new Set(workspace.expanded));
  const [collapsedSchemas, setCollapsedSchemas] = useState(() =>
    workspace.collapsed
      ? new Set(workspace.collapsed)
      : focusIds.length
        ? new Set<string>()
        : adaptive.collapsedGroups,
  );
  const [autoExpandColumns, setAutoExpandColumns] = useState(workspace.autoExpand ?? false);
  const [fitSeq, setFitSeq] = useState(0);
  const [centerRequest, setCenterRequest] = useState<{ id: string; seq: number } | null>(null);

  const [edits, setEdits] = useState<EditState>(EMPTY_EDITS);
  const [undoStack, setUndoStack] = useState<EditState[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [dropModalOpen, setDropModalOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [impact, setImpact] = useState<{ id: string; direction: Direction; browsing?: boolean } | null>(
    null,
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const notify = useCallback((msg: string) => setToastMsg(msg), []);
  useEffect(() => {
    if (!toastMsg) return;
    const timeout = setTimeout(() => setToastMsg(null), 3200);
    return () => clearTimeout(timeout);
  }, [toastMsg]);

  const saveTextOutput = useCallback(
    async (filename: string, text: string, mime: string) => {
      try {
        if (onSaveText) return await onSaveText(filename, text, mime);
        downloadFile(filename, new Blob([text], { type: mime }));
        return true;
      } catch (error) {
        setErrorMsg(String(error));
        return false;
      }
    },
    [onSaveText],
  );
  const saveCsv = useCallback(
    async (filename: string, text: string) => {
      if (await saveTextOutput(filename, text, "text/csv;charset=utf-8")) notify("Saved " + filename);
    },
    [saveTextOutput, notify],
  );

  const effectiveGraph = useMemo(() => applyEditsToGraph(rawGraph, edits), [rawGraph, edits]);
  const activeGroupBy: GroupByMode = filters.groupBy ?? (filters.groupBySchema ? "schema" : "none");
  const folderDepth: FolderDepth = filters.folderDepth ?? 0;
  const colorLens = filters.colorLens ?? "layer";
  const edgeMode = filters.edgeMode ?? "strict";

  const blastRadiusMap = useMemo(() => computeBlastRadiusMap(effectiveGraph), [effectiveGraph]);

  const maxBlastRadius = useMemo(() => {
    let m = 1;
    for (const v of blastRadiusMap.values()) {
      if (v > m) m = v;
    }
    return m;
  }, [blastRadiusMap]);

  const presets = useMemo(() => getSavedViewPresets(effectiveGraph), [effectiveGraph]);

  const {
    nodes: visibleNodes,
    edges: visibleEdges,
    boundaryIds,
    bridgedEdgeCount,
    selectorResult,
  } = useMemo(
    () => filterAndFocusGraph(effectiveGraph, filters, focusIds, focusDepth, frontierExtraIds, drillScope),
    [effectiveGraph, filters, focusIds, focusDepth, frontierExtraIds, drillScope],
  );
  const visibleIds = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);
  const allowedNodeIds = useMemo(() => {
    if (!focusIds.length) return visibleIds;
    const base = filterAndFocusGraph(effectiveGraph, filters, [], null, undefined, drillScope);
    return new Set(base.nodes.map((n) => n.id));
  }, [effectiveGraph, filters, focusIds.length, drillScope, visibleIds]);
  const scene = useMemo(() => {
    if (columnTrace) return traceScene(effectiveGraph, columnTrace);
    if (pathTrace) {
      const route = new Set(pathTrace.node_ids);
      return { nodes: effectiveGraph.nodes.filter((n) => route.has(n.id)), edges: pathTrace.edges };
    }
    if (subset) return subset;
    if (revealed) {
      const edges = effectiveGraph.edges.filter((e) => e.source === revealed || e.target === revealed);
      const nearby = new Set([revealed, ...edges.flatMap((e) => [e.source, e.target])]);
      return { nodes: effectiveGraph.nodes.filter((n) => nearby.has(n.id)), edges };
    }
    return { nodes: visibleNodes, edges: visibleEdges };
  }, [effectiveGraph, columnTrace, pathTrace, subset, revealed, visibleNodes, visibleEdges]);
  const temporary = Boolean(columnTrace || pathTrace || revealed || subset);
  const suggested = useMemo(() => {
    if (!temporary) return filters.layout;
    return preferredDirection(
      scene.nodes,
      scene.edges,
      window.innerWidth - 350,
      window.innerHeight - 118,
      Boolean(columnTrace),
    );
  }, [temporary, columnTrace, scene, filters.layout]);

  const sceneExpanded = useMemo(
    () => (columnTrace ? new Set(scene.nodes.map((n) => n.id)) : expandedNodes),
    [columnTrace, scene.nodes, expandedNodes],
  );

  // Do not auto-open an entire large graph when clearing a narrow filter.
  useEffect(() => {
    if (visibleNodes.length > 45) setAutoExpandColumns(false);
  }, [visibleNodes.length]);

  const clearTrace = useCallback(() => {
    setTemporaryDirection(undefined);
    setSubset(null);
    setImpact(null);
    setColumnTrace(null);
    setPathTrace(null);
    setRevealed(null);
    setSelectedId((id) => {
      if (!id || !visibleIds.has(id)) return null;
      const node = effectiveGraph.nodes.find((n) => n.id === id);
      return node && collapsedSchemas.has(nodeClusterKey(node, activeGroupBy, folderDepth)) ? null : id;
    });
    setCenterRequest(null);
    setFitSeq((s) => s + 1);
  }, [visibleIds, collapsedSchemas, activeGroupBy, folderDepth, effectiveGraph]);

  const backToView = useCallback(() => {
    clearTrace();
    if (impact?.browsing) {
      setImpact({ ...impact, browsing: false });
      setSelectedId(impact.id);
    } else if (subset) setSelectedId(null);
  }, [clearTrace, impact, subset]);

  useEffect(() => {
    if (!temporary && selectedId && !visibleIds.has(selectedId)) setSelectedId(null);
  }, [selectedId, temporary, visibleIds]);

  const hiddenNeighbors = useMemo(() => {
    if (focusIds.length === 0) return undefined;
    const visibleSet = new Set(visibleNodes.map((n) => n.id));
    return computeHiddenNeighborCounts(effectiveGraph, visibleSet, allowedNodeIds);
  }, [effectiveGraph, focusIds.length, visibleNodes, allowedNodeIds]);

  const allClusterKeys = useMemo(() => {
    if (activeGroupBy === "none") return [];
    const s = new Set<string>();
    for (const n of visibleNodes) {
      const ck = nodeClusterKey(n, activeGroupBy, folderDepth);
      if (ck) s.add(ck);
    }
    return [...s];
  }, [visibleNodes, activeGroupBy, folderDepth]);

  const hasActiveFilters = useMemo(
    () =>
      drillScope.length > 0 ||
      focusIds.length > 0 ||
      Boolean(filters.selectorQuery?.trim()) ||
      edgeMode !== "strict" ||
      colorLens !== "layer" ||
      filters.showCtes !== adaptive.showCtes ||
      filters.hideOrphans ||
      filters.highlightCycles ||
      filters.showColumnEdges ||
      filters.types.length > 0 ||
      (filters.classes?.length ?? 0) > 0 ||
      (filters.excludedClasses?.length ?? 0) > 0 ||
      (filters.materializations?.length ?? 0) > 0 ||
      (filters.databases?.length ?? 0) > 0 ||
      (filters.excludedDatabases?.length ?? 0) > 0 ||
      (filters.schemas?.length ?? 0) > 0 ||
      (filters.excludedSchemas?.length ?? 0) > 0 ||
      (filters.folders?.length ?? 0) > 0 ||
      (filters.excludedFolders?.length ?? 0) > 0 ||
      (filters.tags?.length ?? 0) > 0 ||
      (filters.excludedTags?.length ?? 0) > 0 ||
      (filters.owners?.length ?? 0) > 0 ||
      (filters.packages?.length ?? 0) > 0 ||
      (filters.accesses?.length ?? 0) > 0 ||
      Boolean(filters.database) ||
      Boolean(filters.folder),
    [drillScope.length, focusIds.length, filters, edgeMode, colorLens, adaptive.showCtes],
  );

  const focusLabels = useMemo(() => {
    if (focusIds.length === 0) return [];
    return focusIds.map((fid) => effectiveGraph.nodes.find((n) => n.id === fid)?.label ?? fid);
  }, [effectiveGraph, focusIds]);

  const selectedNode = useMemo(() => {
    if (!selectedId) return null;
    return effectiveGraph.nodes.find((n) => n.id === selectedId) ?? null;
  }, [effectiveGraph, selectedId]);

  const cycleNodeIds = useMemo(() => {
    const set = new Set<string>();
    for (const cyc of effectiveGraph.stats.cycles) {
      for (const id of cyc) set.add(id);
    }
    return [...set];
  }, [effectiveGraph]);

  const collapseLargeGraphIfNeeded = useCallback(
    (mode: GroupByMode, currentFocusLen: number, depthOverride?: FolderDepth) => {
      const effectiveDepth = depthOverride ?? folderDepth;
      if (mode !== "none" && effectiveGraph.nodes.length > 60 && currentFocusLen === 0) {
        const nextCollapsed = new Set<string>();
        for (const n of effectiveGraph.nodes) {
          const ck = nodeClusterKey(n, mode, effectiveDepth);
          if (ck) nextCollapsed.add(ck);
        }
        setCollapsedSchemas(nextCollapsed);
      } else {
        setCollapsedSchemas(new Set());
      }
      setFitSeq((s) => s + 1);
    },
    [effectiveGraph, folderDepth],
  );

  const handleGroupByChange = useCallback(
    (mode: GroupByMode) => {
      setFilters((f) => ({ ...f, groupBy: mode, groupBySchema: mode === "schema" }));
      collapseLargeGraphIfNeeded(mode, focusIds.length);
    },
    [focusIds.length, collapseLargeGraphIfNeeded],
  );

  const handleFolderDepthChange = useCallback(
    (nextDepth: FolderDepth) => {
      setFilters((f) => ({ ...f, folderDepth: nextDepth }));
      if (activeGroupBy === "folder") {
        collapseLargeGraphIfNeeded("folder", focusIds.length, nextDepth);
      } else {
        setFitSeq((s) => s + 1);
      }
    },
    [activeGroupBy, focusIds.length, collapseLargeGraphIfNeeded],
  );

  const handleFiltersChange = useCallback(
    (next: FilterState) => {
      const prevMode = filters.groupBy ?? (filters.groupBySchema ? "schema" : "none");
      const nextMode = next.groupBy ?? (next.groupBySchema ? "schema" : "none");
      const prevDepth = filters.folderDepth ?? 0;
      const nextDepth = next.folderDepth ?? 0;
      if (next.showColumnEdges && !filters.showColumnEdges) {
        next = { ...next, layout: "LR" };
        if (visibleNodes.length <= 45) {
          setAutoExpandColumns(true);
          setCollapsedSchemas(new Set());
          setExpandedNodes(new Set());
        } else {
          notify("Expand two linked cards to see their recorded column mappings.");
        }
        setFitSeq((s) => s + 1);
      }
      setFilters(next);
      if (nextMode !== prevMode || (nextMode === "folder" && nextDepth !== prevDepth)) {
        collapseLargeGraphIfNeeded(nextMode, focusIds.length, nextDepth);
      }
    },
    [filters, focusIds.length, collapseLargeGraphIfNeeded, visibleNodes.length, notify],
  );

  const handleResetAllFilters = useCallback(() => {
    const adaptive = getAdaptiveGraphDefaults(effectiveGraph);
    setFilters({
      ...DEFAULT_FILTERS,
      showCtes: adaptive.showCtes,
      groupBy: adaptive.groupBy,
      folderDepth: adaptive.folderDepth,
      groupBySchema: adaptive.groupBy === "schema",
      layout: filters.layout,
      zenMode: filters.zenMode,
    });
    setDrillScope([]);
    setFocusIds([]);
    setFrontierExtraIds(new Set());
    setCollapsedSchemas(adaptive.collapsedGroups);
    setAutoExpandColumns(false);
    setExpandedNodes(new Set());
    setFitSeq((s) => s + 1);
  }, [effectiveGraph, filters.layout, filters.zenMode]);

  const handleDrillIntoCluster = useCallback(
    (groupName: string) => {
      if (activeGroupBy === "none") return;
      let nextItem: DrillScopeItem;
      if (activeGroupBy === "database") {
        nextItem = { kind: "database", value: groupName };
      } else if (activeGroupBy === "schema") {
        nextItem = { kind: "schema", value: groupName };
      } else if (activeGroupBy === "folder") {
        nextItem = { kind: "folder", value: groupName };
      } else {
        const classKey =
          Object.entries(OBJECT_CLASS_META).find(([, m]) => m.label === groupName)?.[0] ??
          groupName.toLowerCase();
        nextItem = { kind: "layer", value: classKey };
      }
      setDrillScope((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.kind === nextItem.kind && last.value === nextItem.value) return prev;
        return [...prev, nextItem];
      });
      setCollapsedSchemas(new Set());
      setFitSeq((s) => s + 1);
    },
    [activeGroupBy],
  );

  const handleDrillScopePop = useCallback(
    (toIndex: number) => {
      if (toIndex < 0) {
        setDrillScope([]);
        collapseLargeGraphIfNeeded(activeGroupBy, focusIds.length);
      } else {
        setDrillScope((prev) => prev.slice(0, toIndex + 1));
        setCollapsedSchemas(new Set());
        setFitSeq((s) => s + 1);
      }
    },
    [activeGroupBy, focusIds.length, collapseLargeGraphIfNeeded],
  );

  const handleApplyPreset = useCallback(
    (preset: ViewPreset) => {
      setFilters((f) => ({ ...f, ...preset.patch }));
      const nextDepth = (preset.patch.folderDepth ?? filters.folderDepth ?? 0) as FolderDepth;
      const nextGroup = (preset.patch.groupBy ?? activeGroupBy) as GroupByMode;
      if (
        preset.clearFocus ||
        preset.id === "reset_default" ||
        preset.id === "bridged_e2e" ||
        preset.id === "macro_schemas" ||
        preset.id === "layer_flow"
      ) {
        setDrillScope([]);
      }
      if (preset.clearFocus) {
        setFocusIds([]);
        setFrontierExtraIds(new Set());
      }
      setViewMode(preset.viewMode);
      if (preset.collapseAll && nextGroup !== "none") {
        const nextCollapsed = new Set<string>();
        for (const n of effectiveGraph.nodes) {
          const ck = nodeClusterKey(n, nextGroup, nextDepth);
          if (ck) nextCollapsed.add(ck);
        }
        setCollapsedSchemas(nextCollapsed);
      } else {
        setCollapsedSchemas(new Set());
      }
      setFitSeq((s) => s + 1);
      notify(`Applied view: ${preset.label}`);
    },
    [effectiveGraph, filters.folderDepth, activeGroupBy, notify],
  );

  const exploreSubset = useCallback((data: DiagramSubset) => {
    setTemporaryDirection(undefined);
    setSubset(data);
    setSelectedId(null);
    setCenterRequest(null);
    setFitSeq((s) => s + 1);
  }, []);

  const showPath = useCallback((path: PathsBetweenResult, targetId: string) => {
    setSubset(null);
    setColumnTrace(null);
    setRevealed(null);
    setTemporaryDirection(undefined);
    setPathTrace(path);
    setSelectedId(targetId);
    setCenterRequest(null);
    setInspectorTab("overview");
    setFitSeq((s) => s + 1);
  }, []);

  const handleIncludeSchema = useCallback(
    (schemaKey: string) => {
      if (drillScope.some((s) => s.kind === "schema")) {
        const drilledSchemas = drillScope.filter((s) => s.kind === "schema").map((s) => s.value);
        setDrillScope((prev) => prev.filter((s) => s.kind !== "schema"));
        setFilters((f) => ({
          ...f,
          excludedSchemas: (f.excludedSchemas ?? []).filter((s) => s !== schemaKey),
          schemas: [...new Set([...(f.schemas ?? []), ...drilledSchemas, schemaKey])],
        }));
      } else {
        setFilters((f) => {
          const nextExcluded = (f.excludedSchemas ?? []).filter((s) => s !== schemaKey);
          const nextSchemas =
            (f.schemas ?? []).length > 0 && !f.schemas!.includes(schemaKey)
              ? [...f.schemas!, schemaKey]
              : f.schemas;
          const q = (f.selectorQuery ?? "").trim();
          const nextQuery = q ? `${q} schema:${schemaKey}` : f.selectorQuery;
          return {
            ...f,
            excludedSchemas: nextExcluded,
            schemas: nextSchemas,
            selectorQuery: nextQuery,
          };
        });
      }
      notify(`Included schema ${schemaKey}`);
    },
    [drillScope, notify],
  );

  const handleClearFocus = useCallback(() => {
    setFocusIds([]);
    setFrontierExtraIds(new Set());
    collapseLargeGraphIfNeeded(activeGroupBy, 0);
  }, [activeGroupBy, collapseLargeGraphIfNeeded]);

  const revealAndSelectNode = useCallback(
    (nodeId: string) => {
      setImpact(null);
      setSubset(null);
      setTemporaryDirection(undefined);
      setColumnTrace(null);
      setPathTrace(null);
      setInspectorTab("overview");
      const hidden = !visibleIds.has(nodeId);
      setRevealed(hidden ? nodeId : null);
      if (hidden) setViewMode("graph");
      if (!hidden && activeGroupBy !== "none") {
        const nd = effectiveGraph.nodes.find((n) => n.id === nodeId);
        if (nd) {
          const ck = nodeClusterKey(nd, activeGroupBy, folderDepth);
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
    [effectiveGraph, activeGroupBy, folderDepth, visibleIds],
  );

  const handleToggleDrop = useCallback(
    (nodeId: string) => {
      setUndoStack((prev) => [...prev.slice(-19), edits]);
      setEdits((prev) => {
        const exists = prev.droppedIds.includes(nodeId);
        return {
          ...prev,
          droppedIds: exists ? prev.droppedIds.filter((x) => x !== nodeId) : [...prev.droppedIds, nodeId],
        };
      });
    },
    [edits],
  );

  const handleUndo = useCallback(() => {
    if (!undoStack.length) return;
    setEdits(undoStack[undoStack.length - 1]);
    setUndoStack(undoStack.slice(0, -1));
  }, [undoStack]);

  const handleFocusNode = useCallback(
    (nodeId: string) => {
      if (temporary) clearTrace();
      if (!allowedNodeIds.has(nodeId)) {
        handleResetAllFilters();
        setFilters((f) => ({ ...f, showCtes: true }));
      }
      if (focusIds.length === 1 && focusIds[0] === nodeId) {
        handleClearFocus();
        return;
      }
      setViewMode("graph");
      setFocusDepth({ upDepth: 2, downDepth: 2 });
      setFrontierExtraIds(new Set());
      setCollapsedSchemas(new Set());
      setCenterRequest(null);
      setFocusIds([nodeId]);
      setFitSeq((s) => s + 1);
    },
    [focusIds, handleClearFocus, temporary, clearTrace, allowedNodeIds, handleResetAllFilters],
  );

  const handleExpandFrontier = useCallback(
    (nodeId: string, side: "up" | "down") => {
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

  const toggleColumns = useCallback(
    (id: string) => {
      const expanding = !autoExpandColumns && !expandedNodes.has(id);
      if (autoExpandColumns) {
        setAutoExpandColumns(false);
        setExpandedNodes(new Set(scene.nodes.map((n) => n.id).filter((nodeId) => nodeId !== id)));
      } else {
        const next = new Set(expandedNodes);
        if (expanding) next.add(id);
        else next.delete(id);
        setExpandedNodes(next);
      }
      setCenterRequest((prev) => ({ id, seq: (prev?.seq ?? 0) + 1 }));
    },
    [scene.nodes, autoExpandColumns, expandedNodes],
  );

  const handleTraceColumn = useCallback(
    (nodeId: string, name: string) => {
      setImpact(null);
      setSubset(null);
      setRevealed(null);
      setPathTrace(null);
      setTemporaryDirection(undefined);
      setColumnTrace(traceColumnLineage(effectiveGraph, nodeId, name));
      setSelectedId(nodeId);
      setCenterRequest(null);
      setInspectorTab("columns");
      setFitSeq((s) => s + 1);
    },
    [effectiveGraph],
  );

  const handleSelectCanvasNode = useCallback(
    (id: string | null, opts?: { shiftKey?: boolean }) => {
      if (opts?.shiftKey && selectedId && id && id !== selectedId) {
        let path = pathsBetween(effectiveGraph, selectedId, id);
        if (!path.node_ids.length) path = pathsBetween(effectiveGraph, id, selectedId);
        if (path.node_ids.length) showPath(path, id);
        else notify("No directed path connects these objects.");
        return;
      }
      if (columnTrace && id) {
        setCenterRequest((prev) => ({ id, seq: (prev?.seq ?? 0) + 1 }));
        return;
      }
      if (!id && temporary) return;
      setSelectedId(id);
      setInspectorTab("overview");
    },
    [columnTrace, temporary, selectedId, effectiveGraph, notify, showPath],
  );

  const handleExportSvg = useCallback(
    async (layout: LayoutResult, state: CanvasVisualState) => {
      const svg = exportLayoutToSvg(layout, state, isDark);
      const ok = await saveTextOutput("lineage.svg", svg, "image/svg+xml");
      if (ok) notify("Saved vector SVG");
    },
    [isDark, notify, saveTextOutput],
  );

  const handleExportPng = useCallback(
    async (layout: LayoutResult, state: CanvasVisualState) => {
      try {
        const blob = await renderLayoutToPngBlob(layout, state, isDark, 2);
        const filename = "lineage.png";
        if (onSavePng) {
          if (!(await onSavePng(filename, blob))) return;
        } else downloadFile(filename, blob);
        notify("Saved PNG image");
      } catch (e) {
        setErrorMsg(String(e));
      }
    },
    [isDark, notify, onSavePng],
  );

  const latestLayoutRef = useRef<{ layout: LayoutResult; state: CanvasVisualState } | null>(null);

  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
      const meta = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const editing =
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || e.target.matches("input, textarea, select"));
      if ((meta && key === "k") || (!editing && key === "/")) setSearchOpen(true);
      else if (meta && key === "\\") setFilters((f) => ({ ...f, zenMode: !f.zenMode }));
      else if (!editing && !meta && key === "f" && selectedId) handleFocusNode(selectedId);
      else if (!editing && !meta && key === "i" && selectedId)
        setImpact({ id: selectedId, direction: "downstream" });
      else if (!editing && !meta && key === "0") setFitSeq((s) => s + 1);
      else if (key === "escape" && temporary) backToView();
      else if (key === "escape" && selectedId) setSelectedId(null);
      else if (key === "escape" && filters.zenMode) setFilters((f) => ({ ...f, zenMode: false }));
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  }, [temporary, backToView, selectedId, filters.zenMode, handleFocusNode]);

  return (
    <>
      <TopBar
        graphSource={workspace.label || rawGraph.source}
        structureOnly={structureOnly}
        dialect={rawGraph.dialect}
        onDialectChange={onDialectChange}
        isDark={isDark}
        onToggleTheme={onToggleTheme}
        zenMode={filters.zenMode}
        onToggleZenMode={() => setFilters((f) => ({ ...f, zenMode: !f.zenMode }))}
        viewMode={temporary ? "graph" : viewMode}
        onViewModeChange={(mode) => {
          if (temporary) clearTrace();
          setViewMode(mode);
        }}
        presets={presets}
        onApplyPreset={(preset) => {
          if (temporary) clearTrace();
          handleApplyPreset(preset);
        }}
        droppedCount={edits.droppedIds.length}
        canUndo={undoStack.length > 0}
        onUndo={handleUndo}
        onOpenFile={onOpenFile}
        onOpenFolder={onOpenFolder}
        onOpenPaste={onPaste}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenDropModal={() => setDropModalOpen(true)}
        onCompare={() => setCompareOpen(true)}
        onExportHtml={
          onExportHtml &&
          (async (limited) => {
            try {
              const graph = limited ? structureOnlyGraph(effectiveGraph) : effectiveGraph;
              const html = await onExportHtml(graph, {
                title: limited ? graph.source : workspace.label || graph.source || "DataFlow",
                theme: isDark ? "dark" : "light",
                focus: focusIds,
              });
              if (
                await saveTextOutput(
                  limited ? "dataflow_structure.html" : "dataflow_lineage.html",
                  html,
                  "text/html",
                )
              )
                notify("Saved standalone HTML viewer");
            } catch (error) {
              setErrorMsg(String(error));
            }
          })
        }
        onExportSvg={() => {
          const snapshot = latestLayoutRef.current;
          if (snapshot) handleExportSvg(snapshot.layout, snapshot.state);
        }}
        onExportPng={() => {
          const snapshot = latestLayoutRef.current;
          if (snapshot) handleExportPng(snapshot.layout, snapshot.state);
        }}
        onExportMermaid={async () => {
          try {
            const diagram = onExportMermaid
              ? await onExportMermaid(effectiveGraph, filters.layout)
              : renderMermaid(effectiveGraph, filters.layout);
            if (await saveTextOutput("lineage.mmd", diagram, "text/plain")) notify("Saved Mermaid diagram");
          } catch (error) {
            setErrorMsg(String(error));
          }
        }}
        onExportJson={async (limited) => {
          const graph = limited ? structureOnlyGraph(effectiveGraph) : effectiveGraph;
          if (
            await saveTextOutput(
              limited ? "dataflow_structure.json" : "dataflow_graph.json",
              JSON.stringify(graph, null, 2),
              "application/json",
            )
          )
            notify("Saved graph snapshot");
        }}
        onSaveWorkspace={
          onSave &&
          (() => {
            try {
              onSave({
                id: workspaceId(),
                label: workspace.label,
                graph: rawGraph,
                savedAt: Date.now(),
                filters,
                view: viewMode,
                trace: columnTrace?.origin,
                selected: selectedId && visibleIds.has(selectedId) ? selectedId : null,
                collapsed: [...collapsedSchemas],
                expanded: [...expandedNodes],
                autoExpand: autoExpandColumns,
                focus: focusIds,
                depth: focusDepth,
                extra: [...frontierExtraIds],
                drillScope,
              });
              notify("Workspace saved on this device");
            } catch {
              setErrorMsg("Local storage is unavailable or full. Export Graph JSON to keep a copy.");
            }
          })
        }
        onBackHome={onHome}
      />
      {errorMsg && (
        <div role="alert" className="error-bar">
          <span className="truncate">{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="font-semibold hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {toastMsg && (
        <div
          role="status"
          className="fixed bottom-16 right-4 z-50 px-3 py-2 rounded-lg bg-[var(--df-surface)] border border-[var(--df-border-strong)] shadow-xl text-xs font-medium text-[var(--df-text)]"
        >
          {toastMsg}
        </div>
      )}

      {temporary && (
        <ScopeBar
          graph={effectiveGraph}
          trace={columnTrace}
          path={pathTrace}
          revealed={revealed}
          returnTo={impact?.browsing ? "results" : viewMode}
          subset={subset}
          onBack={backToView}
          onSelect={(id) => {
            setSelectedId(id);
            setCenterRequest((prev) => ({ id, seq: (prev?.seq ?? 0) + 1 }));
          }}
        />
      )}

      <div className="work-area flex-1 flex min-h-0 overflow-hidden">
        {!filters.zenMode && !temporary && (
          <Sidebar
            mobileSheet={viewMode === "graph"}
            graph={effectiveGraph}
            visibleNodes={visibleNodes}
            filters={filters}
            onFiltersChange={handleFiltersChange}
            selectedId={selectedId}
            droppedIds={edits.droppedIds}
            onReset={handleResetAllFilters}
            hasActiveFilters={hasActiveFilters}
            selectorResult={selectorResult}
            blastRadiusMap={blastRadiusMap}
            maxBlastRadius={maxBlastRadius}
            onSelectNode={revealAndSelectNode}
          />
        )}

        <main className="graph-main flex-1 flex flex-col min-w-0 min-h-0 relative">
          {!filters.zenMode && !temporary && (
            <FilterRibbon
              graphView={viewMode === "graph"}
              totalNodes={effectiveGraph.nodes.length}
              visibleCount={visibleNodes.length}
              drillScope={drillScope}
              onDrillScopePop={handleDrillScopePop}
              selectorQuery={filters.selectorQuery ?? ""}
              onSelectorChange={(q) => setFilters((f) => ({ ...f, selectorQuery: q }))}
              groupBy={activeGroupBy}
              folderDepth={folderDepth}
              links={visibleEdges.length}
              onGroupByChange={handleGroupByChange}
              onFolderDepthChange={handleFolderDepthChange}
              edgeMode={edgeMode}
              onEdgeModeChange={(m) => setFilters((f) => ({ ...f, edgeMode: m }))}
              bridgedEdgeCount={bridgedEdgeCount}
              boundaryCount={boundaryIds.size}
              colorLens={colorLens}
              onColorLensChange={(lens) => setFilters((f) => ({ ...f, colorLens: lens }))}
              hasActiveFilters={hasActiveFilters}
              onResetAllFilters={handleResetAllFilters}
            />
          )}
          {viewMode !== "graph" && (
            <div className="report-host" hidden={temporary}>
              {viewMode === "matrix" ? (
                <ArchitectureMatrixView
                  graph={effectiveGraph}
                  visibleNodes={visibleNodes}
                  visibleEdges={visibleEdges}
                  blastRadiusMap={blastRadiusMap}
                  selectedId={selectedId}
                  onSelectNode={revealAndSelectNode}
                  onFocusNode={handleFocusNode}
                  onExplore={exploreSubset}
                  onSave={saveCsv}
                />
              ) : (
                <SchemaCouplingView
                  graph={effectiveGraph}
                  visibleNodes={visibleNodes}
                  visibleEdges={visibleEdges}
                  blastRadiusMap={blastRadiusMap}
                  onFocusNode={handleFocusNode}
                  onExplore={exploreSubset}
                  onSave={saveCsv}
                />
              )}
            </div>
          )}
          {(temporary || viewMode === "graph") && (
            <LineageCanvas
              onLayoutSnapshot={(layout, state) => {
                latestLayoutRef.current = { layout, state };
              }}
              nodes={scene.nodes}
              edges={scene.edges}
              direction={temporary ? (temporaryDirection ?? suggested) : filters.layout}
              groupBySchema={!temporary && filters.groupBySchema}
              groupBy={temporary ? "none" : activeGroupBy}
              folderDepth={folderDepth}
              showColumnEdges={Boolean(columnTrace) || filters.showColumnEdges}
              collapsedSchemas={collapsedSchemas}
              expandedNodes={sceneExpanded}
              autoExpandColumns={Boolean(columnTrace) || autoExpandColumns}
              selectedId={selectedId}
              droppedIds={edits.droppedIds}
              cycleIds={cycleNodeIds}
              highlightCycles={filters.highlightCycles}
              mainDb={filters.mainDb}
              isDark={isDark}
              columnTrace={columnTrace}
              pathTrace={pathTrace}
              hiddenNeighbors={temporary ? undefined : hiddenNeighbors}
              clusterKeysCount={allClusterKeys.length}
              focusLabels={temporary ? undefined : focusLabels}
              focusDepth={focusDepth}
              fitSeq={fitSeq}
              centerRequest={centerRequest}
              colorLens={colorLens}
              blastRadiusMap={blastRadiusMap}
              maxBlastRadius={maxBlastRadius}
              boundaryIds={temporary ? emptyIds : boundaryIds}
              semanticZoom={!temporary && Boolean(filters.semanticZoom)}
              onSelectNode={handleSelectCanvasNode}
              onToggleNodeExpand={toggleColumns}
              onToggleSchemaCollapse={(schemaName) =>
                setCollapsedSchemas((prev) => {
                  const next = new Set(prev);
                  if (next.has(schemaName)) next.delete(schemaName);
                  else next.add(schemaName);
                  return next;
                })
              }
              onDrillIntoCluster={handleDrillIntoCluster}
              onCollapseAllClusters={() => {
                setCollapsedSchemas(new Set(allClusterKeys));
                setFitSeq((s) => s + 1);
              }}
              onExpandAllClusters={() => {
                setCollapsedSchemas(new Set());
                setFitSeq((s) => s + 1);
              }}
              onToggleSemanticZoom={() => setFilters((f) => ({ ...f, semanticZoom: !f.semanticZoom }))}
              onFocusDepthChange={(next) => {
                setFocusDepth(next);
                setFrontierExtraIds(new Set());
                setFitSeq((s) => s + 1);
              }}
              onClearFocus={handleClearFocus}
              onExpandFrontier={handleExpandFrontier}
              onTraceColumn={handleTraceColumn}
              onDirectionChange={(dir) => {
                if (temporary) setTemporaryDirection(dir);
                else
                  setFilters((f) => ({
                    ...f,
                    layout: dir,
                    showColumnEdges: dir === "LR" && f.showColumnEdges,
                  }));
              }}
              temporary={temporary}
              onReset={handleResetAllFilters}
              onToggleAutoExpandColumns={() => {
                setExpandedNodes(new Set());
                setAutoExpandColumns((value) => !value);
                if (autoExpandColumns) setFilters((f) => ({ ...f, showColumnEdges: false }));
                setFitSeq((s) => s + 1);
              }}
            />
          )}
        </main>

        {columnTrace ? (
          <TracePanel
            key={JSON.stringify(columnTrace.origin)}
            graph={effectiveGraph}
            trace={columnTrace}
            onBack={clearTrace}
            onSave={saveCsv}
            onSelect={revealAndSelectNode}
            onTrace={handleTraceColumn}
            onCenter={(id) => setCenterRequest((prev) => ({ id, seq: (prev?.seq ?? 0) + 1 }))}
          />
        ) : (
          !filters.zenMode &&
          selectedNode && (
            <InspectorPanel
              graph={effectiveGraph}
              node={selectedNode}
              isDropped={edits.droppedIds.includes(selectedNode.id)}
              isFocused={focusIds.includes(selectedNode.id)}
              blastRadius={blastRadiusMap.get(selectedNode.id) ?? 0}
              isBoundary={boundaryIds.has(selectedNode.id)}
              onIncludeSchema={handleIncludeSchema}
              onSelectTag={(tag) => {
                if (temporary) clearTrace();
                setFilters((f) => ({
                  ...f,
                  tags: f.tags?.includes(tag) ? f.tags : [...(f.tags ?? []), tag],
                }));
              }}
              key={selectedNode.id}
              tab={inspectorTab}
              onTabChange={setInspectorTab}
              onImpact={(direction) => setImpact({ id: selectedNode.id, direction })}
              onSelectNode={revealAndSelectNode}
              onFocusNode={handleFocusNode}
              onToggleDrop={handleToggleDrop}
              onTraceColumn={handleTraceColumn}
              onClose={() => setSelectedId(null)}
            />
          )
        )}
      </div>

      {searchOpen && (
        <SearchPalette
          graph={effectiveGraph}
          onClose={() => setSearchOpen(false)}
          onChoose={(match) => {
            setFilters((f) => ({ ...f, zenMode: false }));
            setViewMode("graph");
            if (match.column) handleTraceColumn(match.node.id, match.column);
            else {
              revealAndSelectNode(match.node.id);
              if (match.kind === "code") setInspectorTab("sql");
            }
          }}
          onApplySelector={(q) => {
            if (temporary) clearTrace();
            setSelectedId(null);
            setFilters((f) => ({ ...f, selectorQuery: q }));
            setViewMode("graph");
            setFitSeq((s) => s + 1);
          }}
        />
      )}

      {impact && (
        <ImpactDialog
          key={impact.id + impact.direction}
          graph={effectiveGraph}
          origin={impact.id}
          initialDirection={impact.direction}
          open={!impact.browsing}
          onSave={saveCsv}
          onClose={() => setImpact(null)}
          onPath={(path, id) => {
            setImpact({ ...impact, browsing: true });
            showPath(path, id);
          }}
        />
      )}
      <CompareDialog
        open={compareOpen}
        current={effectiveGraph}
        name={workspace.label}
        saved={saved}
        onParse={onParse}
        onSave={saveCsv}
        onClose={() => setCompareOpen(false)}
        onSelect={(id) => {
          setViewMode("graph");
          setFilters((f) => ({ ...f, zenMode: false }));
          revealAndSelectNode(id);
        }}
      />
      {dropModalOpen && (
        <DropScriptModal
          graph={effectiveGraph}
          edits={edits}
          onClose={() => setDropModalOpen(false)}
          generateScript={onGenerateScript}
          onDownloadScript={async (filename, content) => {
            if (await saveTextOutput(filename, content, "text/sql")) notify("Saved " + filename);
          }}
        />
      )}
    </>
  );
}
