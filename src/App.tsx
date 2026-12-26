import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./App.css";
import { ArchitectureMatrixView } from "./components/ArchitectureMatrixView";
import { DropScriptModal } from "./components/DropScriptModal";
import { FilterRibbon } from "./components/FilterRibbon";
import { InspectorPanel } from "./components/InspectorPanel";
import { LineageCanvas } from "./components/LineageCanvas";
import { PasteSqlModal } from "./components/PasteSqlModal";
import { SchemaCouplingView } from "./components/SchemaCouplingView";
import { SearchPalette } from "./components/SearchPalette";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { WelcomeView } from "./components/WelcomeView";
import type { LayoutResult } from "./canvas/layout";
import type { CanvasVisualState } from "./canvas/renderer";
import { exportLayoutToSvg, renderLayoutToPngBlob } from "./canvas/svgExport";
import type { CouplingAxis, MatrixColAxis, MatrixRowAxis } from "./lib/architectureMetrics";
import {
  exportHtml,
  exportMermaid,
  generateDropScript,
  getSampleDatasets,
  isTauriRuntime,
  parsePath,
  parseSqlText,
  pathsBetweenRpc,
  pickAndParseSource,
  saveBlobOutput,
  saveTextOutput,
  traceColumnLineageRpc,
} from "./lib/backend";
import {
  applyEditsToGraph,
  computeBlastRadiusMap,
  computeDropScript,
  computeHiddenNeighborCounts,
  filterAndFocusGraph,
  getAdaptiveGraphDefaults,
  getNodeFolderAtDepth,
  getNodeGroup,
  nodeClusterKey,
  OBJECT_CLASS_META,
  pathsBetween,
  renderMermaid,
} from "./lib/graphUtils";
import { getSavedViewPresets, type ViewPreset } from "./lib/presets";
import type {
  ColumnTraceResult,
  DataFlowGraph,
  Dialect,
  DrillScopeItem,
  EditState,
  FilterState,
  FocusDepth,
  FolderDepth,
  GroupByMode,
  PathsBetweenResult,
  SampleDataset,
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

export function App() {
  const [samples, setSamples] = useState<SampleDataset[]>([]);
  const [rawGraph, setRawGraph] = useState<DataFlowGraph | null>(null);
  const [sourceInput, setSourceInput] = useState<{
    kind: "path" | "text";
    value: string;
    label: string;
  } | null>(null);
  const [selectedDialect, setSelectedDialect] = useState<Dialect>("auto");
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [viewMode, setViewMode] = useState<ViewMode>("graph");
  const [drillScope, setDrillScope] = useState<DrillScopeItem[]>([]);
  const [focusIds, setFocusIds] = useState<string[]>([]);
  const [focusDepth, setFocusDepth] = useState<FocusDepth>({ upDepth: 2, downDepth: 2 });
  const [frontierExtraIds, setFrontierExtraIds] = useState<Set<string>>(new Set());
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
  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-color-scheme: dark)").matches,
  );

  const [searchOpen, setSearchOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [dropModalOpen, setDropModalOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const notify = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((cur) => (cur === msg ? null : cur)), 2600);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
  }, [isDark]);

  useEffect(() => {
    getSampleDatasets()
      .then(setSamples)
      .catch((e) => setErrorMsg(`Engine initialization error: ${String(e)}`));
  }, []);

  const loadGraph = useCallback(
    (g: DataFlowGraph, input: { kind: "path" | "text"; value: string; label: string }) => {
      const adaptive = getAdaptiveGraphDefaults(g);
      setRawGraph(g);
      setSourceInput(input);
      setSelectedDialect(g.dialect);
      setFilters({
        ...DEFAULT_FILTERS,
        showCtes: adaptive.showCtes,
        groupBy: adaptive.groupBy,
        groupBySchema: adaptive.groupBy === "schema",
      });
      setViewMode("graph");
      setDrillScope([]);
      setEdits(EMPTY_EDITS);
      setUndoStack([]);
      setFocusIds([]);
      setFocusDepth({ upDepth: 2, downDepth: 2 });
      setFrontierExtraIds(new Set());
      setSelectedId(null);
      setColumnTrace(null);
      setPathTrace(null);
      setExpandedNodes(new Set());
      setCollapsedSchemas(adaptive.collapsedGroups);
      setAutoExpandColumns(false);
      setErrorMsg(null);
      setFitSeq((s) => s + 1);
    },
    [],
  );

  const effectiveGraph = useMemo(() => {
    if (!rawGraph) return null;
    return applyEditsToGraph(rawGraph, edits);
  }, [rawGraph, edits]);

  const activeGroupBy: GroupByMode =
    filters.groupBy ?? (filters.groupBySchema ? "schema" : "none");
  const folderDepth: FolderDepth = filters.folderDepth ?? 0;
  const colorLens = filters.colorLens ?? "layer";
  const edgeMode = filters.edgeMode ?? "strict";

  const blastRadiusMap = useMemo(
    () => (effectiveGraph ? computeBlastRadiusMap(effectiveGraph) : new Map<string, number>()),
    [effectiveGraph],
  );

  const maxBlastRadius = useMemo(() => {
    let m = 1;
    for (const v of blastRadiusMap.values()) {
      if (v > m) m = v;
    }
    return m;
  }, [blastRadiusMap]);

  const presets = useMemo(
    () => (effectiveGraph ? getSavedViewPresets(effectiveGraph) : []),
    [effectiveGraph],
  );

  const { nodes: filteredBaseNodes } = useMemo(() => {
    if (!effectiveGraph) return { nodes: [], edges: [] };
    return filterAndFocusGraph(effectiveGraph, filters, [], null, undefined, drillScope);
  }, [effectiveGraph, filters, drillScope]);

  const allowedNodeIds = useMemo(
    () => new Set(filteredBaseNodes.map((n) => n.id)),
    [filteredBaseNodes],
  );

  const {
    nodes: visibleNodes,
    edges: visibleEdges,
    boundaryIds,
    bridgedEdgeCount,
    selectorResult,
  } = useMemo(() => {
    if (!effectiveGraph) {
      return {
        nodes: [],
        edges: [],
        boundaryIds: new Set<string>(),
        bridgedEdgeCount: 0,
        selectorResult: undefined,
      };
    }
    return filterAndFocusGraph(
      effectiveGraph,
      filters,
      focusIds,
      focusDepth,
      frontierExtraIds,
      drillScope,
    );
  }, [effectiveGraph, filters, focusIds, focusDepth, frontierExtraIds, drillScope]);

  const hiddenNeighbors = useMemo(() => {
    if (!effectiveGraph || focusIds.length === 0) return undefined;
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
      filters.hideOrphans ||
      filters.highlightCycles ||
      filters.types.length > 0 ||
      (filters.classes?.length ?? 0) > 0 ||
      (filters.excludedClasses?.length ?? 0) > 0 ||
      (filters.materializations?.length ?? 0) > 0 ||
      (filters.excludedMaterializations?.length ?? 0) > 0 ||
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
    [drillScope.length, focusIds.length, filters, edgeMode, colorLens],
  );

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
    (mode: GroupByMode, currentFocusLen: number, depthOverride?: FolderDepth) => {
      const effectiveDepth = depthOverride ?? folderDepth;
      if (
        mode !== "none" &&
        (effectiveGraph?.nodes.length ?? 0) > 60 &&
        currentFocusLen === 0
      ) {
        const nextCollapsed = new Set<string>();
        for (const n of effectiveGraph?.nodes ?? []) {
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
      setFilters(next);
      if (nextMode !== prevMode || (nextMode === "folder" && nextDepth !== prevDepth)) {
        collapseLargeGraphIfNeeded(nextMode, focusIds.length, nextDepth);
      }
    },
    [filters, focusIds.length, collapseLargeGraphIfNeeded],
  );

  const handleResetAllFilters = useCallback(() => {
    if (!effectiveGraph) return;
    const adaptive = getAdaptiveGraphDefaults(effectiveGraph);
    setFilters({
      ...DEFAULT_FILTERS,
      showCtes: adaptive.showCtes,
      groupBy: adaptive.groupBy,
      groupBySchema: adaptive.groupBy === "schema",
      layout: filters.layout,
      zenMode: filters.zenMode,
    });
    setDrillScope([]);
    setFocusIds([]);
    setFrontierExtraIds(new Set());
    setCollapsedSchemas(adaptive.collapsedGroups);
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
      if (!effectiveGraph) return;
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

  const handleOpenCellInGraph = useCallback(
    (rowAxis: MatrixRowAxis, row: string, colKey: string, colAxis: MatrixColAxis = "layer") => {
      if (!effectiveGraph) return;
      const adaptive = getAdaptiveGraphDefaults(effectiveGraph);
      const colPatch: Partial<FilterState> =
        colAxis === "materialization"
          ? {
              materializations: colKey === "other" ? [] : [colKey],
              classes: [],
              colorLens: "materialization",
            }
          : {
              classes: [colKey],
              materializations: [],
            };
      let patch: Partial<FilterState>;
      if (rowAxis === "database") {
        patch = {
          databases: [row],
          ...colPatch,
          groupBy: "schema",
          groupBySchema: true,
        };
      } else if (rowAxis === "schema") {
        patch = {
          schemas: [row],
          ...colPatch,
          groupBy: "none",
          groupBySchema: false,
        };
      } else {
        const hasGroup = effectiveGraph.nodes.some((n) => getNodeGroup(n) === row);
        const hasFolder = effectiveGraph.nodes.some((n) => getNodeFolderAtDepth(n, 1) === row);
        if (hasGroup) {
          const quoted = /[\s]/.test(row) ? `group:"${row}"` : `group:${row}`;
          patch = {
            selectorQuery: quoted,
            ...colPatch,
            groupBy: "schema",
            groupBySchema: true,
          };
        } else if (hasFolder) {
          patch = {
            folders: [row],
            ...colPatch,
            groupBy: "folder",
            folderDepth: 1,
            groupBySchema: false,
          };
        } else {
          patch = {
            schemas: [row],
            ...colPatch,
            groupBy: "schema",
            groupBySchema: true,
          };
        }
      }
      setFilters((f) => ({
        ...DEFAULT_FILTERS,
        showCtes: adaptive.showCtes,
        layout: f.layout,
        zenMode: f.zenMode,
        ...patch,
      }));
      setDrillScope([]);
      setFocusIds([]);
      setFrontierExtraIds(new Set());
      setCollapsedSchemas(new Set());
      setViewMode("graph");
      setFitSeq((s) => s + 1);
    },
    [effectiveGraph],
  );

  const handleOpenBucketPairInGraph = useCallback(
    (axis: CouplingAxis, sourceBucket: string, targetBucket: string) => {
      const buckets = sourceBucket === targetBucket ? [sourceBucket] : [sourceBucket, targetBucket];
      const adaptive = effectiveGraph ? getAdaptiveGraphDefaults(effectiveGraph) : null;
      setFilters((f) => ({
        ...DEFAULT_FILTERS,
        showCtes: adaptive ? adaptive.showCtes : f.showCtes,
        layout: f.layout,
        zenMode: f.zenMode,
        ...(axis === "schema"
          ? {
              schemas: buckets,
              groupBy: "schema" as GroupByMode,
              groupBySchema: true,
              colorLens: "schema" as const,
            }
          : axis === "database"
            ? {
                databases: buckets,
                groupBy: "database" as GroupByMode,
                groupBySchema: false,
                colorLens: "database" as const,
              }
            : {
                classes: buckets,
                groupBy: "layer" as GroupByMode,
                groupBySchema: false,
                colorLens: "layer" as const,
              }),
      }));
      setDrillScope([]);
      setFocusIds([]);
      setFrontierExtraIds(new Set());
      setCollapsedSchemas(new Set());
      setViewMode("graph");
      setFitSeq((s) => s + 1);
    },
    [effectiveGraph],
  );

  const handleInspectViolation = useCallback(
    (sourceId: string, targetId: string) => {
      if (!effectiveGraph) return;
      setViewMode("graph");
      const visibleSet = new Set(visibleNodes.map((n) => n.id));
      let clusterGroup = activeGroupBy;
      let clusterDepth = folderDepth;
      if (!visibleSet.has(sourceId) || !visibleSet.has(targetId)) {
        const adaptive = getAdaptiveGraphDefaults(effectiveGraph);
        clusterGroup = adaptive.groupBy;
        clusterDepth = 0;
        setFilters((f) => ({
          ...DEFAULT_FILTERS,
          showCtes: true,
          groupBy: adaptive.groupBy,
          groupBySchema: adaptive.groupBy === "schema",
          layout: f.layout,
          zenMode: f.zenMode,
        }));
        setDrillScope([]);
        setFocusIds([]);
        setFrontierExtraIds(new Set());
      }
      const traceRaw = pathsBetween(effectiveGraph, sourceId, targetId);
      const trace =
        traceRaw.node_ids.length > 0
          ? traceRaw
          : {
              node_ids: [sourceId, targetId],
              edges: effectiveGraph.edges.filter(
                (e) => e.source === sourceId && e.target === targetId,
              ),
            };
      setColumnTrace(null);
      setPathTrace(trace);
      setCollapsedSchemas((prev) => {
        if (prev.size === 0) return prev;
        const next = new Set(prev);
        for (const nid of [sourceId, targetId]) {
          const nd = effectiveGraph.nodes.find((n) => n.id === nid);
          if (nd) {
            const ck = nodeClusterKey(nd, clusterGroup, clusterDepth);
            if (ck) next.delete(ck);
          }
        }
        return next;
      });
      setSelectedId(targetId);
      setCenterRequest((prev) => ({ id: targetId, seq: (prev?.seq ?? 0) + 1 }));
      notify("Highlighting architectural violation");
    },
    [effectiveGraph, visibleNodes, activeGroupBy, folderDepth, notify],
  );

  const handleIncludeSchema = useCallback(
    (schemaKey: string) => {
      if (drillScope.some((s) => s.kind === "schema")) {
        const drilledSchemas = drillScope
          .filter((s) => s.kind === "schema")
          .map((s) => s.value);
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
      if (effectiveGraph && activeGroupBy !== "none") {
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
    [effectiveGraph, activeGroupBy, folderDepth],
  );

  const handleOpenFile = useCallback(async () => {
    if (isTauriRuntime()) {
      try {
        const g = await pickAndParseSource(selectedDialect, false);
        if (g) loadGraph(g, { kind: "path", value: g.source, label: g.source });
      } catch (e) {
        setErrorMsg(String(e));
      }
      return;
    }
    fileInputRef.current?.click();
  }, [selectedDialect, loadGraph]);

  const handleBrowserFileSelected = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      try {
        const content = await file.text();
        const g = await parseSqlText(content, selectedDialect, file.name);
        loadGraph(g, { kind: "text", value: content, label: file.name });
      } catch (e) {
        setErrorMsg(String(e));
      }
    },
    [selectedDialect, loadGraph],
  );

  const handleOpenFolder = useCallback(async () => {
    if (!isTauriRuntime()) {
      notify(
        "Directory scanning requires desktop Tauri runtime; select individual files or paste SQL/manifest in web mode.",
      );
      return;
    }
    try {
      const g = await pickAndParseSource(selectedDialect, true);
      if (g) loadGraph(g, { kind: "path", value: g.source, label: g.source });
    } catch (e) {
      setErrorMsg(String(e));
    }
  }, [selectedDialect, loadGraph, notify]);

  const handleLoadSample = useCallback(
    async (sample: SampleDataset) => {
      try {
        const g = await parseSqlText(
          sample.content,
          sample.dialect as Dialect,
          `${sample.id}.${sample.dialect === "dbt" ? "json" : sample.dialect === "denodo" ? "vql" : "sql"}`,
        );
        loadGraph(g, { kind: "text", value: sample.content, label: sample.name });
      } catch (e) {
        setErrorMsg(String(e));
      }
    },
    [loadGraph],
  );

  const handleDialectChange = useCallback(
    async (nextDialect: Dialect) => {
      setSelectedDialect(nextDialect);
      if (!sourceInput) return;
      try {
        const g =
          sourceInput.kind === "path" && isTauriRuntime()
            ? await parsePath(sourceInput.value, nextDialect)
            : await parseSqlText(sourceInput.value, nextDialect, sourceInput.label);
        loadGraph(g, sourceInput);
      } catch (e) {
        setErrorMsg(String(e));
      }
    },
    [sourceInput, loadGraph],
  );

  const handleToggleDrop = useCallback(
    (nodeId: string) => {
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
    },
    [edits],
  );

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setEdits(last);
      return prev.slice(0, -1);
    });
  }, []);

  const handleFocusNode = useCallback(
    (nodeId: string) => {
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
    async (nodeId: string, columnName: string) => {
      if (!effectiveGraph) return;
      try {
        const res = await traceColumnLineageRpc(effectiveGraph, nodeId, columnName);
        setPathTrace(null);
        setColumnTrace(res);
        setSelectedId(nodeId);
        setExpandedNodes((prev) => {
          const next = new Set(prev);
          next.add(nodeId);
          for (const [nid] of res.nodes) next.add(nid);
          return next;
        });
      } catch (e) {
        setErrorMsg(String(e));
      }
    },
    [effectiveGraph],
  );

  const handleSelectCanvasNode = useCallback(
    async (nodeId: string | null, opts?: { shiftKey?: boolean }) => {
      if (!nodeId) {
        setSelectedId(null);
        return;
      }
      if (opts?.shiftKey && selectedId && selectedId !== nodeId && effectiveGraph) {
        try {
          let trace = await pathsBetweenRpc(effectiveGraph, selectedId, nodeId);
          if (trace.node_ids.length === 0) {
            trace = await pathsBetweenRpc(effectiveGraph, nodeId, selectedId);
          }
          if (trace.node_ids.length > 0) {
            setColumnTrace(null);
            setPathTrace(trace);
            notify(`Path highlighted: ${trace.node_ids.length} nodes`);
          } else {
            notify(`No directed path between ${selectedId} and ${nodeId}`);
          }
        } catch (e) {
          setErrorMsg(String(e));
        }
        return;
      }
      setPathTrace(null);
      setSelectedId(nodeId);
    },
    [selectedId, effectiveGraph, notify],
  );

  const handleExportSvg = useCallback(
    async (layout: LayoutResult, state: CanvasVisualState) => {
      const svg = exportLayoutToSvg(layout, state, isDark);
      const ok = await saveTextOutput("lineage.svg", svg, "image/svg+xml");
      if (ok) notify("Saved vector SVG");
    },
    [isDark, notify],
  );

  const handleExportPng = useCallback(
    async (layout: LayoutResult, state: CanvasVisualState) => {
      try {
        const blob = await renderLayoutToPngBlob(layout, state, isDark, 2);
        saveBlobOutput("lineage_2x.png", blob);
        notify("Saved 2x HiDPI PNG");
      } catch (e) {
        setErrorMsg(String(e));
      }
    },
    [isDark, notify],
  );

  const latestLayoutRef = useRef<{ layout: LayoutResult; state: CanvasVisualState } | null>(null);

  // Global keyboard shortcuts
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
      } else if (meta && e.key.toLowerCase() === "o") {
        e.preventDefault();
        handleOpenFile();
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
        else if (pasteOpen) setPasteOpen(false);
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
  }, [
    effectiveGraph,
    selectedId,
    searchOpen,
    pasteOpen,
    dropModalOpen,
    columnTrace,
    pathTrace,
    handleOpenFile,
    handleFocusNode,
  ]);

  return (
    <div
      className="h-screen w-screen flex flex-col bg-[var(--df-bg)] text-[var(--df-text)] overflow-hidden"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={() => setIsDraggingFile(false)}
      onDrop={async (e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const files = [...e.dataTransfer.files];
        if (files.length === 0) return;
        const first = files[0];
        const tauriPath = (first as File & { path?: string }).path;
        if (isTauriRuntime() && tauriPath) {
          try {
            const g = await parsePath(tauriPath, selectedDialect);
            loadGraph(g, { kind: "path", value: g.source, label: g.source });
          } catch (err) {
            setErrorMsg(String(err));
          }
        } else {
          await handleBrowserFileSelected(first);
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".sql,.vql,.ddl,.psql,.pgdump,.tsql,.ora,.sqlite,.bq,.duckdb,.hql,.ch,.json,.yml,.yaml"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          handleBrowserFileSelected(f);
        }}
      />

      <TopBar
        hasGraph={Boolean(effectiveGraph)}
        graphSource={effectiveGraph?.source}
        dialect={selectedDialect}
        onDialectChange={handleDialectChange}
        isDark={isDark}
        onToggleTheme={() => setIsDark((d) => !d)}
        zenMode={filters.zenMode}
        onToggleZenMode={() => setFilters((f) => ({ ...f, zenMode: !f.zenMode }))}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        presets={presets}
        onApplyPreset={handleApplyPreset}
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
        onUndo={handleUndo}
        onOpenFile={handleOpenFile}
        onOpenFolder={handleOpenFolder}
        onOpenPaste={() => setPasteOpen(true)}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenDropModal={() => setDropModalOpen(true)}
        onExportHtml={async () => {
          if (!effectiveGraph) return;
          try {
            const html = await exportHtml(effectiveGraph, {
              title: sourceInput?.label || effectiveGraph.source || "DataFlow",
              theme: isDark ? "dark" : "light",
              focus: focusIds,
            });
            if (await saveTextOutput("dataflow_lineage.html", html, "text/html")) {
              notify("Saved standalone HTML viewer");
            }
          } catch (e) {
            setErrorMsg(String(e));
          }
        }}
        onExportSvg={() => {
          if (latestLayoutRef.current) {
            handleExportSvg(latestLayoutRef.current.layout, latestLayoutRef.current.state);
          } else {
            notify("Click SVG in canvas dock to export view");
          }
        }}
        onExportPng={() => {
          if (latestLayoutRef.current) {
            handleExportPng(latestLayoutRef.current.layout, latestLayoutRef.current.state);
          } else {
            notify("Click PNG in canvas dock to export view");
          }
        }}
        onExportMermaid={async () => {
          if (!effectiveGraph) return;
          const mmd = isTauriRuntime()
            ? await exportMermaid(effectiveGraph, filters.layout)
            : renderMermaid(effectiveGraph, filters.layout);
          if (await saveTextOutput("lineage.mmd", mmd, "text/plain")) {
            notify("Saved Mermaid diagram");
          }
        }}
        onExportJson={async () => {
          if (!effectiveGraph) return;
          const json = JSON.stringify(effectiveGraph, null, 2);
          if (await saveTextOutput("dataflow_graph.json", json, "application/json")) {
            notify("Saved v2.1 JSON graph");
          }
        }}
        onBackHome={() => {
          setRawGraph(null);
          setSelectedId(null);
          setColumnTrace(null);
          setPathTrace(null);
          setDrillScope([]);
          setViewMode("graph");
        }}
      />

      {errorMsg && (
        <div className="px-4 py-2 bg-rose-500/12 border-b border-rose-500/30 text-xs text-rose-500 flex items-center justify-between gap-3">
          <span className="truncate">{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="font-semibold hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {toastMsg && (
        <div className="fixed bottom-16 right-4 z-50 px-3 py-2 rounded-lg bg-[var(--df-surface)] border border-[var(--df-border-strong)] shadow-xl text-xs font-medium text-[var(--df-text)]">
          {toastMsg}
        </div>
      )}

      {!effectiveGraph ? (
        <WelcomeView
          samples={samples}
          onOpenFile={handleOpenFile}
          onOpenFolder={handleOpenFolder}
          onOpenPaste={() => setPasteOpen(true)}
          onLoadSample={handleLoadSample}
        />
      ) : (
        <>
          {!filters.zenMode && (
            <FilterRibbon
              totalNodes={effectiveGraph.nodes.length}
              visibleCount={visibleNodes.length}
              drillScope={drillScope}
              onDrillScopePop={handleDrillScopePop}
              selectorQuery={filters.selectorQuery ?? ""}
              onSelectorChange={(q) => setFilters((f) => ({ ...f, selectorQuery: q }))}
              selectorResult={selectorResult}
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
                blastRadiusMap={blastRadiusMap}
                maxBlastRadius={maxBlastRadius}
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

            {viewMode === "matrix" ? (
              <ArchitectureMatrixView
                graph={effectiveGraph}
                visibleNodes={visibleNodes}
                visibleEdges={visibleEdges}
                blastRadiusMap={blastRadiusMap}
                selectedId={selectedId}
                onSelectNode={revealAndSelectNode}
                onFocusNode={handleFocusNode}
                onOpenCellInGraph={handleOpenCellInGraph}
              />
            ) : viewMode === "coupling" ? (
              <SchemaCouplingView
                graph={effectiveGraph}
                visibleNodes={visibleNodes}
                visibleEdges={visibleEdges}
                blastRadiusMap={blastRadiusMap}
                onInspectViolation={handleInspectViolation}
                onFocusNode={handleFocusNode}
                onOpenBucketPairInGraph={handleOpenBucketPairInGraph}
              />
            ) : (
              <LineageCanvas
                onLayoutSnapshot={(layout, state) => {
                  latestLayoutRef.current = { layout, state };
                }}
                nodes={visibleNodes}
                edges={visibleEdges}
                direction={filters.layout}
                groupBySchema={filters.groupBySchema}
                groupBy={activeGroupBy}
                folderDepth={folderDepth}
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
                colorLens={colorLens}
                blastRadiusMap={blastRadiusMap}
                maxBlastRadius={maxBlastRadius}
                boundaryIds={boundaryIds}
                semanticZoom={Boolean(filters.semanticZoom)}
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
                onDrillIntoCluster={handleDrillIntoCluster}
                onCollapseAllClusters={() => {
                  setCollapsedSchemas(new Set(allClusterKeys));
                  setFitSeq((s) => s + 1);
                }}
                onExpandAllClusters={() => {
                  setCollapsedSchemas(new Set());
                  setFitSeq((s) => s + 1);
                }}
                onGroupByChange={handleGroupByChange}
                onFolderDepthChange={handleFolderDepthChange}
                onToggleSemanticZoom={() =>
                  setFilters((f) => ({ ...f, semanticZoom: !f.semanticZoom }))
                }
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
                onExportSvg={handleExportSvg}
                onExportPng={handleExportPng}
              />
            )}

            {!filters.zenMode && selectedNode && (
              <InspectorPanel
                graph={effectiveGraph}
                node={selectedNode}
                isDropped={edits.droppedIds.includes(selectedNode.id)}
                isFocused={focusIds.includes(selectedNode.id)}
                blastRadius={blastRadiusMap.get(selectedNode.id) ?? 0}
                isBoundary={boundaryIds.has(selectedNode.id)}
                onIncludeSchema={handleIncludeSchema}
                onSelectTag={(tag) =>
                  setFilters((f) => ({
                    ...f,
                    tags: f.tags?.includes(tag) ? f.tags : [...(f.tags ?? []), tag],
                  }))
                }
                columnTrace={columnTrace}
                onSelectNode={revealAndSelectNode}
                onFocusNode={handleFocusNode}
                onToggleDrop={handleToggleDrop}
                onTraceColumn={handleTraceColumn}
                onClearTrace={() => {
                  setColumnTrace(null);
                  setPathTrace(null);
                }}
                onClose={() => setSelectedId(null)}
              />
            )}
          </div>
        </>
      )}

      {effectiveGraph && (
        <SearchPalette
          open={searchOpen}
          nodes={effectiveGraph.nodes}
          graph={effectiveGraph}
          onClose={() => setSearchOpen(false)}
          onSelectNode={revealAndSelectNode}
          onApplySelector={(q) => {
            setFilters((f) => ({ ...f, selectorQuery: q }));
            setViewMode("graph");
            setFitSeq((s) => s + 1);
          }}
        />
      )}

      <PasteSqlModal
        open={pasteOpen}
        defaultDialect={selectedDialect}
        onClose={() => setPasteOpen(false)}
        onSubmit={async (sql, dialect) => {
          try {
            const g = await parseSqlText(sql, dialect, "pasted_sql");
            loadGraph(g, { kind: "text", value: sql, label: "Pasted SQL" });
          } catch (e) {
            setErrorMsg(String(e));
          }
        }}
      />

      {effectiveGraph && (
        <DropScriptModal
          open={dropModalOpen}
          graph={effectiveGraph}
          edits={edits}
          onClose={() => setDropModalOpen(false)}
          generateScript={(g, targets, opts) =>
            isTauriRuntime()
              ? generateDropScript(g, targets, opts)
              : Promise.resolve(computeDropScript(g, targets, opts))
          }
          onDownloadScript={(filename, content) => {
            saveTextOutput(filename, content, "text/sql").then((ok) => {
              if (ok) notify(`Saved ${filename}`);
            });
          }}
        />
      )}

      {isDraggingFile && (
        <div className="fixed inset-0 z-50 bg-sky-500/15 border-2 border-dashed border-[var(--df-accent)] flex items-center justify-center pointer-events-none">
          <div className="px-5 py-3 rounded-2xl bg-[var(--df-surface)] shadow-xl text-sm font-semibold text-[var(--df-accent)]">
            Drop SQL, VQL, or dbt manifest.json to parse
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
