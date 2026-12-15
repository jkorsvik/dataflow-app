import { quantity } from "../lib/format";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownUp,
  ArrowRightLeft,
  Columns3,
  Crosshair,
  Layers,
  Map as MapIcon,
  Maximize2,
  Minus,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import { computeLayout, type LayoutEdge, type LayoutResult } from "../canvas/layout";
import {
  edgeTooltipSummary,
  hitTest,
  renderCanvasScene,
  renderMinimap,
  type CanvasVisualState,
  type Viewport,
} from "../canvas/renderer";
import { getLensLegendEntries } from "../lib/architectureMetrics";
import type {
  ColorLens,
  ColumnTraceResult,
  FocusDepth,
  FolderDepth,
  GraphEdge,
  GraphNode,
  GroupByMode,
  LayoutDirection,
  PathsBetweenResult,
} from "../types/graph";

interface LineageCanvasProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  direction: LayoutDirection;
  groupBySchema: boolean;
  groupBy?: GroupByMode;
  folderDepth?: FolderDepth;
  showColumnEdges: boolean;
  collapsedSchemas: Set<string>;
  expandedNodes: Set<string>;
  autoExpandColumns: boolean;
  selectedId: string | null;
  droppedIds: string[];
  cycleIds: string[];
  highlightCycles: boolean;
  mainDb: string;
  isDark: boolean;
  columnTrace: ColumnTraceResult | null;
  pathTrace: PathsBetweenResult | null;
  hiddenNeighbors?: Map<string, { up: number; down: number }>;
  clusterKeysCount?: number;
  focusLabels?: string[];
  focusDepth?: FocusDepth;
  fitSeq?: number;
  centerRequest?: { id: string; seq: number } | null;
  colorLens?: ColorLens;
  blastRadiusMap?: Map<string, number>;
  maxBlastRadius?: number;
  boundaryIds?: Set<string>;
  semanticZoom?: boolean;
  onSelectNode: (nodeId: string | null, opts?: { shiftKey?: boolean }) => void;
  onToggleNodeExpand: (nodeId: string) => void;
  onToggleSchemaCollapse: (schemaName: string) => void;
  onDrillIntoCluster?: (groupName: string) => void;
  onCollapseAllClusters?: () => void;
  onExpandAllClusters?: () => void;
  onToggleSemanticZoom?: () => void;
  onFocusDepthChange?: (next: FocusDepth) => void;
  onClearFocus?: () => void;
  onExpandFrontier?: (nodeId: string, side: "up" | "down") => void;
  onTraceColumn: (nodeId: string, columnName: string) => void;
  onDirectionChange: (dir: LayoutDirection) => void;
  temporary: boolean;
  onReset: () => void;
  onToggleAutoExpandColumns: () => void;
  onLayoutSnapshot?: (layout: LayoutResult, state: CanvasVisualState) => void;
}

const MAX_SCALE = 2.8;
const DEPTH_OPTIONS: { label: string; value: number | null }[] = [
  { label: "0", value: 0 },
  { label: "1", value: 1 },
  { label: "2", value: 2 },
  { label: "3", value: 3 },
  { label: "All", value: null },
];

function collectDirectedReachable(edges: LayoutEdge[], startId: string, dir: "up" | "down"): Set<string> {
  const adj = new Map<string, string[]>();
  for (const le of edges) {
    const from = dir === "down" ? le.edge.source : le.edge.target;
    const to = dir === "down" ? le.edge.target : le.edge.source;
    let list = adj.get(from);
    if (!list) {
      list = [];
      adj.set(from, list);
    }
    list.push(to);
  }
  const visited = new Set<string>();
  const queue = [startId];
  let qh = 0;
  while (qh < queue.length) {
    const cur = queue[qh++];
    for (const nxt of adj.get(cur) ?? []) {
      if (nxt !== startId && !visited.has(nxt)) {
        visited.add(nxt);
        queue.push(nxt);
      }
    }
  }
  return visited;
}

export const LineageCanvas: React.FC<LineageCanvasProps> = ({
  nodes,
  edges,
  direction,
  groupBySchema,
  groupBy,
  folderDepth = 0,
  showColumnEdges,
  collapsedSchemas,
  expandedNodes,
  autoExpandColumns,
  selectedId,
  droppedIds,
  cycleIds,
  highlightCycles,
  mainDb,
  isDark,
  columnTrace,
  pathTrace,
  hiddenNeighbors,
  clusterKeysCount = 0,
  focusLabels,
  focusDepth,
  fitSeq = 0,
  centerRequest,
  colorLens = "layer",
  blastRadiusMap,
  maxBlastRadius = 1,
  boundaryIds,
  semanticZoom = false,
  onSelectNode,
  onToggleNodeExpand,
  onToggleSchemaCollapse,
  onDrillIntoCluster,
  onCollapseAllClusters,
  onExpandAllClusters,
  onToggleSemanticZoom,
  onFocusDepthChange,
  onClearFocus,
  onExpandFrontier,
  onTraceColumn,
  onDirectionChange,
  temporary,
  onReset,
  onToggleAutoExpandColumns,
  onLayoutSnapshot,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const minimapRef = useRef<HTMLCanvasElement>(null);

  const [size, setSize] = useState<{ w: number; h: number }>({ w: 800, h: 600 });
  const [viewport, setViewport] = useState<Viewport>({ x: 40, y: 40, scale: 1 });
  const [showMinimap, setShowMinimap] = useState(() => nodes.length > 60);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [hoveredCol, setHoveredCol] = useState<{ nodeId: string; columnName: string } | null>(null);
  const [hoveredTip, setHoveredTip] = useState<string | null>(null);
  const [cursorMode, setCursorMode] = useState<"default" | "pointer" | "grab" | "grabbing">("default");

  const [keyboardId, setKeyboardId] = useState<string | null>(null);
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origVx: number;
    origVy: number;
    moved: boolean;
  } | null>(null);
  const animRef = useRef<number | null>(null);
  const clusterClickTimerRef = useRef<number | null>(null);
  const lastCenterSeqRef = useRef<number | null>(null);
  const zoomGesture = useRef<{ start: number; x: number; y: number } | null>(null);
  const groupToCenter = useRef<string | null>(null);
  const viewportRef = useRef<Viewport>(viewport);
  viewportRef.current = viewport;

  useEffect(() => {
    return () => {
      if (animRef.current !== null) cancelAnimationFrame(animRef.current);
      if (clusterClickTimerRef.current !== null) {
        window.clearTimeout(clusterClickTimerRef.current);
      }
    };
  }, []);

  const effectiveGroupBy: GroupByMode = groupBy ?? (groupBySchema ? "schema" : "none");

  const layout = useMemo(
    () =>
      computeLayout(nodes, edges, {
        direction,
        traceMode: Boolean(columnTrace),
        groupBySchema,
        groupBy: effectiveGroupBy,
        folderDepth,
        collapsedSchemas,
        expandedNodes,
        autoExpandColumns,
      }),
    [
      nodes,
      edges,
      columnTrace,
      direction,
      groupBySchema,
      effectiveGroupBy,
      folderDepth,
      collapsedSchemas,
      expandedNodes,
      autoExpandColumns,
    ],
  );

  const collapsedInView = useMemo(() => layout.groups.filter((g) => g.collapsed).length, [layout.groups]);

  // Dynamic minimum zoom so 100% of any large warehouse always fits inside viewport
  const minScale = useMemo(() => {
    if (layout.width <= 0 || layout.height <= 0 || size.w <= 0 || size.h <= 0) return 0.16;
    const fitScale = Math.min((size.w - 88) / layout.width, (size.h - 88) / layout.height);
    return Math.min(0.16, Math.max(0.03, fitScale * 0.7));
  }, [layout.width, layout.height, size.w, size.h]);

  const { upstreamIds, downstreamIds } = useMemo(() => {
    if (!selectedId || !layout.nodeMap.has(selectedId)) {
      return { upstreamIds: undefined, downstreamIds: undefined };
    }
    return {
      upstreamIds: collectDirectedReachable(layout.edges, selectedId, "up"),
      downstreamIds: collectDirectedReachable(layout.edges, selectedId, "down"),
    };
  }, [selectedId, layout]);

  const droppedSet = useMemo(() => new Set(droppedIds), [droppedIds]);
  const cycleSet = useMemo(() => new Set(cycleIds), [cycleIds]);

  const visualState: CanvasVisualState = useMemo(
    () => ({
      selectedId,
      hoveredId: keyboardId ?? hoveredId,
      hoveredCol,
      droppedIds: droppedSet,
      cycleIds: cycleSet,
      mainDb,
      highlightCycles,
      showColumnEdges,
      columnTrace,
      pathTrace,
      upstreamIds,
      downstreamIds,
      hiddenNeighbors,
      colorLens,
      blastRadiusMap,
      maxBlastRadius,
      boundaryIds,
    }),
    [
      selectedId,
      keyboardId,
      hoveredId,
      hoveredCol,
      droppedSet,
      cycleSet,
      mainDb,
      highlightCycles,
      showColumnEdges,
      columnTrace,
      pathTrace,
      upstreamIds,
      downstreamIds,
      hiddenNeighbors,
      colorLens,
      blastRadiusMap,
      maxBlastRadius,
      boundaryIds,
    ],
  );

  const legendEntries = useMemo(() => {
    if (!colorLens || colorLens === "layer") return [];
    return getLensLegendEntries(nodes, colorLens, blastRadiusMap, maxBlastRadius);
  }, [nodes, colorLens, blastRadiusMap, maxBlastRadius]);

  const onLayoutSnapshotRef = useRef(onLayoutSnapshot);
  onLayoutSnapshotRef.current = onLayoutSnapshot;

  useEffect(() => {
    onLayoutSnapshotRef.current?.(layout, visualState);
  }, [layout, visualState]);

  const animateViewportTo = useCallback((target: Viewport, durationMs = 220) => {
    if (animRef.current !== null) cancelAnimationFrame(animRef.current);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      animRef.current = null;
      setViewport(target);
      return;
    }
    const start = { ...viewportRef.current };
    const t0 = performance.now();
    const step = (now: number) => {
      const elapsed = now - t0;
      const t = Math.min(1, elapsed / durationMs);
      const ease = 1 - Math.pow(1 - t, 3);
      setViewport({
        x: start.x + (target.x - start.x) * ease,
        y: start.y + (target.y - start.y) * ease,
        scale: start.scale + (target.scale - start.scale) * ease,
      });
      if (t < 1) {
        animRef.current = requestAnimationFrame(step);
      } else {
        animRef.current = null;
      }
    };
    animRef.current = requestAnimationFrame(step);
  }, []);

  const fitView = useCallback(
    (immediate = false) => {
      if (layout.nodes.length === 0 || size.w <= 0 || size.h <= 0) return;
      zoomGesture.current = null;
      const pad = size.w < 500 ? 12 : 24;
      const toolbarHeight = layout.groups.length || focusLabels?.length ? 52 : 0;
      const fitRatio = Math.min(
        (size.w - pad * 2) / layout.width,
        (size.h - pad * 2 - 48 - toolbarHeight) / layout.height,
      );
      const scale = Math.max(minScale, Math.min(1.15, fitRatio));
      const tx = (size.w - layout.width * scale) / 2;
      const ty = (size.h - 48 + toolbarHeight - layout.height * scale) / 2;
      const target = { x: tx, y: ty, scale };
      if (immediate) {
        if (animRef.current !== null) cancelAnimationFrame(animRef.current);
        animRef.current = null;
        setViewport(target);
      } else animateViewportTo(target, 220);
    },
    [layout, size, minScale, animateViewportTo, focusLabels],
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setSize({ w: rect.width, h: rect.height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const structureSig = useMemo(
    () => JSON.stringify([nodes.map((n) => n.id), direction, effectiveGroupBy, folderDepth]),
    [nodes, direction, effectiveGroupBy, folderDepth],
  );
  const prevSigRef = useRef<string>("");
  const previousFit = useRef(fitSeq);
  const previousSize = useRef("");
  const lastSelected = useRef<string | null>(null);
  const lastTrace = useRef<ColumnTraceResult | null>(null);
  useEffect(() => {
    if (!size.w || !size.h) return;
    const dimensions = `${size.w}x${size.h}`;
    const resized = previousSize.current !== dimensions;
    const first = !previousSize.current;
    const requested = previousFit.current !== fitSeq;
    const changed = prevSigRef.current !== structureSig;
    const selected = selectedId && layout.nodeMap.get(selectedId);
    const selectionChanged = lastSelected.current !== selectedId;
    const newTrace = columnTrace !== lastTrace.current;
    lastTrace.current = columnTrace;
    previousFit.current = fitSeq;
    previousSize.current = dimensions;
    prevSigRef.current = structureSig;
    lastSelected.current = selectedId;
    // On a narrow screen, open a trace at the field being reviewed. Fit and
    // the 0 key still show the entire path on demand.
    if (columnTrace && selected && size.w < 600 && (newTrace || resized)) {
      const cy = selected.y + selected.height / 2;
      let radius = selected.height / 2;
      for (const { sourceNode, targetNode } of layout.edges) {
        const other = sourceNode === selected ? targetNode : targetNode === selected ? sourceNode : null;
        if (other) radius = Math.max(radius, cy - other.y, other.y + other.height - cy);
      }
      // Leave space for the zoom controls below the immediate neighbors.
      const scale = Math.min(
        0.92,
        (size.w - 24) / selected.width,
        Math.max(0.75, (size.h - 72) / (2 * radius)),
      );
      animateViewportTo({
        x: size.w / 2 - (selected.x + selected.width / 2) * scale,
        y: (size.h - 48) / 2 - cy * scale,
        scale,
      });
    } else if (!temporary && selected && !requested && (selectionChanged || resized)) {
      const scale = Math.max(0.9, viewportRef.current.scale);
      animateViewportTo({
        x: size.w / 2 - (selected.x + selected.width / 2) * scale,
        y: (size.h - 48) / 2 - (selected.y + selected.height / 2) * scale,
        scale,
      });
    } else if (requested || changed || resized) {
      fitView(first);
    }
  }, [
    structureSig,
    size,
    temporary,
    columnTrace,
    fitView,
    fitSeq,
    layout.nodeMap,
    layout.edges,
    selectedId,
    animateViewportTo,
  ]);

  useEffect(() => {
    const gesture = zoomGesture.current;
    if (!gesture) return;
    if (!semanticZoom || effectiveGroupBy === "none" || (focusLabels && focusLabels.length > 0)) {
      zoomGesture.current = null;
      return;
    }
    // Compare with the start of the gesture, after wheel inertia settles.
    const timer = setTimeout(() => {
      zoomGesture.current = null;
      const s = viewportRef.current.scale;
      const prevScale = gesture.start;
      if (s >= 0.8 && s > prevScale * 1.1 && collapsedSchemas.size > 0) {
        const wcx = (gesture.x - viewportRef.current.x) / s;
        const wcy = (gesture.y - viewportRef.current.y) / s;
        let bestKey: string | null = null;
        let bestDist = 185 / s;
        for (const ln of layout.nodes) {
          if (!ln.isCluster || !ln.clusterKey) continue;
          const cx = ln.x + ln.width / 2;
          const cy = ln.y + ln.height / 2;
          const d = Math.hypot(cx - wcx, cy - wcy);
          if (d < bestDist) {
            bestDist = d;
            bestKey = ln.clusterKey;
          }
        }
        if (bestKey) {
          groupToCenter.current = bestKey;
          onToggleSchemaCollapse(bestKey);
        }
      } else if (
        s <= 0.24 &&
        prevScale > 0.24 &&
        nodes.length > 60 &&
        collapsedSchemas.size < clusterKeysCount &&
        onCollapseAllClusters
      ) {
        onCollapseAllClusters();
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [
    viewport.scale,
    semanticZoom,
    effectiveGroupBy,
    focusLabels,
    collapsedSchemas.size,
    clusterKeysCount,
    size.w,
    size.h,
    layout.nodes,
    nodes.length,
    onToggleSchemaCollapse,
    onCollapseAllClusters,
  ]);

  useEffect(() => {
    if (groupToCenter.current) {
      const group = layout.groups.find((g) => g.name === groupToCenter.current);
      groupToCenter.current = null;
      if (group) {
        const scale = group.collapsed
          ? Math.min(1, viewportRef.current.scale)
          : Math.max(0.5, Math.min(1, (size.w - 45) / group.width, (size.h - 140) / group.height));
        animateViewportTo({
          x: size.w / 2 - (group.x + group.width / 2) * scale,
          y: size.h / 2 - (group.y + group.height / 2) * scale,
          scale,
        });
      }
    }
    if (!centerRequest) {
      lastCenterSeqRef.current = null;
      return;
    }
    if (centerRequest.seq === lastCenterSeqRef.current) return;
    const ln = layout.nodeMap.get(centerRequest.id);
    if (!ln || size.w <= 0 || size.h <= 0) return;
    lastCenterSeqRef.current = centerRequest.seq;
    const { x, y, scale } = viewportRef.current;
    // Expanding SQL for an already readable step should leave the rest of
    // the trace in place. The explicit Center action always targets the origin.
    if (
      columnTrace &&
      centerRequest.id !== columnTrace.origin[0] &&
      scale >= 0.72 &&
      x + ln.x * scale >= 8 &&
      x + (ln.x + ln.width) * scale <= size.w - 8 &&
      y + ln.y * scale >= 8 &&
      y + (ln.y + ln.height) * scale <= size.h - 48
    )
      return;
    const targetScale = Math.max(0.9, scale);
    const cx = ln.x + ln.width / 2;
    const cy = ln.y + ln.height / 2;
    animateViewportTo({
      x: size.w / 2 - cx * targetScale,
      y: (size.h - 48) / 2 - cy * targetScale,
      scale: targetScale,
    });
  }, [centerRequest, columnTrace, layout, size.w, size.h, animateViewportTo]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.w <= 0 || size.h <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const pw = Math.round(size.w * dpr);
    const ph = Math.round(size.h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderCanvasScene(ctx, size.w, size.h, layout, viewport, visualState, isDark, true);
  }, [layout, viewport, visualState, size, isDark]);

  useEffect(() => {
    if (!showMinimap) return;
    const mini = minimapRef.current;
    if (!mini) return;
    const dpr = window.devicePixelRatio || 1;
    const mw = 168;
    const mh = 104;
    if (mini.width !== mw * dpr || mini.height !== mh * dpr) {
      mini.width = mw * dpr;
      mini.height = mh * dpr;
    }
    const ctx = mini.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderMinimap(
      ctx,
      mw,
      mh,
      layout,
      viewport,
      size.w,
      size.h,
      selectedId,
      isDark,
      colorLens,
      blastRadiusMap,
      maxBlastRadius,
    );
  }, [showMinimap, layout, viewport, size, selectedId, isDark, colorLens, blastRadiusMap, maxBlastRadius]);

  const toWorld = useCallback((clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { wx: 0, wy: 0 };
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const vp = viewportRef.current;
    return {
      wx: (sx - vp.x) / vp.scale,
      wy: (sy - vp.y) / vp.scale,
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      if (animRef.current !== null) cancelAnimationFrame(animRef.current);
      animRef.current = null;
      const start = zoomGesture.current?.start ?? viewportRef.current.scale;
      zoomGesture.current = { start, x: mx, y: my };
      const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.02 : 0.0014));
      setViewport((prev) => {
        const nextScale = Math.max(minScale, Math.min(MAX_SCALE, prev.scale * factor));
        const ratio = nextScale / prev.scale;
        return {
          scale: nextScale,
          x: mx - (mx - prev.x) * ratio,
          y: my - (my - prev.y) * ratio,
        };
      });
    };
    canvas.addEventListener("wheel", handleWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", handleWheel);
  }, [minScale]);

  const toggleGroup = useCallback(
    (key: string) => {
      groupToCenter.current = key;
      setKeyboardId(null);
      onToggleSchemaCollapse(key);
    },
    [onToggleSchemaCollapse],
  );

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    setKeyboardId(null);
    if (e.pointerType === "touch") {
      fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      e.currentTarget.setPointerCapture(e.pointerId);
      if (fingers.current.size > 1) {
        dragRef.current = null;
        return;
      }
    }
    if (!e.isPrimary) return;
    zoomGesture.current = null;
    if (animRef.current !== null) cancelAnimationFrame(animRef.current);
    animRef.current = null;
    e.currentTarget.setPointerCapture(e.pointerId);
    const vp = viewportRef.current;
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origVx: vp.x,
      origVy: vp.y,
      moved: false,
    };
  }, []);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (e.pointerType === "touch" && fingers.current.has(e.pointerId)) {
        const previous = fingers.current.get(e.pointerId)!;
        fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (fingers.current.size === 2) {
          const other = [...fingers.current.entries()].find(([id]) => id !== e.pointerId)![1];
          const before = Math.hypot(previous.x - other.x, previous.y - other.y);
          const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
          if (before < 1 || after < 1) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const mx = (e.clientX + other.x) / 2 - rect.left;
          const my = (e.clientY + other.y) / 2 - rect.top;
          const dx = (e.clientX - previous.x) / 2;
          const dy = (e.clientY - previous.y) / 2;
          zoomGesture.current = {
            start: zoomGesture.current?.start ?? viewportRef.current.scale,
            x: mx,
            y: my,
          };
          setViewport((prev) => {
            const scale = Math.max(minScale, Math.min(MAX_SCALE, (prev.scale * after) / before));
            return {
              scale,
              x: mx - ((mx - dx - prev.x) * scale) / prev.scale,
              y: my - ((my - dy - prev.y) * scale) / prev.scale,
            };
          });
          return;
        }
        if (!dragRef.current) return;
      }
      const drag = dragRef.current;
      if (drag?.active) {
        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;
        if (Math.hypot(dx, dy) > 4) {
          drag.moved = true;
          setCursorMode("grabbing");
        }
        if (drag.moved) {
          setViewport((prev) => ({ ...prev, x: drag.origVx + dx, y: drag.origVy + dy }));
        }
        return;
      }

      const { wx, wy } = toWorld(e.clientX, e.clientY);
      const hit = hitTest(layout, wx, wy, viewportRef.current.scale, hiddenNeighbors);
      if (hit.kind === "column") {
        setHoveredId(hit.nodeId);
        setHoveredCol({ nodeId: hit.nodeId, columnName: hit.columnName });
        setHoveredTip(`Click column ${hit.columnName} to trace column lineage`);
        setCursorMode("pointer");
      } else if (hit.kind === "expand_upstream" || hit.kind === "expand_downstream") {
        setHoveredId(hit.nodeId);
        setHoveredCol(null);
        setHoveredTip(
          hit.kind === "expand_upstream"
            ? "Reveal direct upstream neighbors"
            : "Reveal direct downstream consumers",
        );
        setCursorMode("pointer");
      } else if (hit.kind === "node_expand" || hit.kind === "group_toggle") {
        setHoveredId(hit.kind === "node_expand" ? hit.nodeId : null);
        setHoveredCol(null);
        setHoveredTip(
          hit.kind === "node_expand" ? "Toggle inline columns" : `Collapse/expand ${hit.groupName}`,
        );
        setCursorMode("pointer");
      } else if (hit.kind === "node") {
        setHoveredId(hit.nodeId);
        setHoveredCol(null);
        setHoveredTip(
          hit.isGroupNode
            ? `Expand ${hit.groupName} · double-click to isolate`
            : (layout.nodeMap.get(hit.nodeId)?.node.full_name ?? hit.nodeId),
        );
        setCursorMode("pointer");
      } else if (hit.kind === "edge") {
        setHoveredId(null);
        setHoveredCol(null);
        setHoveredTip(
          (hit.edge.weight ?? 1) > 1
            ? hit.edge.weight + " connections between groups. Expand both groups for details."
            : edgeTooltipSummary(hit.edge.edge),
        );
        setCursorMode("default");
      } else {
        setHoveredId(null);
        setHoveredCol(null);
        setHoveredTip(null);
        setCursorMode("grab");
      }
    },
    [layout, toWorld, hiddenNeighbors, minScale],
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      fingers.current.delete(e.pointerId);
      const drag = dragRef.current;
      dragRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (!drag || drag.moved) {
        setCursorMode("grab");
        return;
      }
      const { wx, wy } = toWorld(e.clientX, e.clientY);
      const hit = hitTest(layout, wx, wy, viewportRef.current.scale, hiddenNeighbors);
      if (hit.kind === "expand_upstream") {
        onExpandFrontier?.(hit.nodeId, "up");
      } else if (hit.kind === "expand_downstream") {
        onExpandFrontier?.(hit.nodeId, "down");
      } else if (hit.kind === "group_toggle") {
        toggleGroup(hit.groupName);
      } else if (hit.kind === "node_expand") {
        if (!columnTrace) onToggleNodeExpand(hit.nodeId);
      } else if (hit.kind === "column") {
        onTraceColumn(hit.nodeId, hit.columnName);
      } else if (hit.kind === "node") {
        if (hit.isGroupNode) {
          if (onDrillIntoCluster) {
            if (clusterClickTimerRef.current !== null) {
              window.clearTimeout(clusterClickTimerRef.current);
              clusterClickTimerRef.current = null;
            }
            const gName = hit.groupName;
            clusterClickTimerRef.current = window.setTimeout(() => {
              clusterClickTimerRef.current = null;
              toggleGroup(gName);
            }, 180);
          } else {
            toggleGroup(hit.groupName);
          }
        } else {
          onSelectNode(hit.nodeId, { shiftKey: e.shiftKey });
        }
      } else if (hit.kind === "none") {
        onSelectNode(null);
      }
    },
    [
      layout,
      toWorld,
      hiddenNeighbors,
      onExpandFrontier,
      toggleGroup,
      onDrillIntoCluster,
      onToggleNodeExpand,
      columnTrace,
      onTraceColumn,
      onSelectNode,
    ],
  );

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (clusterClickTimerRef.current !== null) {
        window.clearTimeout(clusterClickTimerRef.current);
        clusterClickTimerRef.current = null;
      }
      const { wx, wy } = toWorld(e.clientX, e.clientY);
      const hit = hitTest(layout, wx, wy, viewportRef.current.scale, hiddenNeighbors);
      if (hit.kind === "node") {
        if (hit.isGroupNode && onDrillIntoCluster) {
          onDrillIntoCluster(hit.groupName);
        } else if (!hit.isGroupNode) {
          if (!columnTrace) onToggleNodeExpand(hit.nodeId);
        }
        return;
      }
      if (hit.kind === "none" && onDrillIntoCluster) {
        for (const grp of layout.groups) {
          if (!grp.collapsed && wx >= grp.x && wx <= grp.x + grp.width && wy >= grp.y && wy <= grp.y + 38) {
            onDrillIntoCluster(grp.name);
            return;
          }
        }
      }
    },
    [layout, toWorld, hiddenNeighbors, onToggleNodeExpand, onDrillIntoCluster, columnTrace],
  );

  const handleMinimapClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const mw = 168;
      const mh = 104;
      const mScale = Math.min((mw - 12) / layout.width, (mh - 12) / layout.height);
      const ox = (mw - layout.width * mScale) / 2;
      const oy = (mh - layout.height * mScale) / 2;
      const wx = (mx - ox) / mScale;
      const wy = (my - oy) / mScale;
      const curScale = viewportRef.current.scale;
      animateViewportTo({
        x: size.w / 2 - wx * curScale,
        y: size.h / 2 - wy * curScale,
        scale: curScale,
      });
    },
    [layout, size, animateViewportTo],
  );

  const zoomBy = useCallback(
    (factor: number) => {
      const vp = viewportRef.current;
      const nextScale = Math.max(minScale, Math.min(MAX_SCALE, vp.scale * factor));
      const ratio = nextScale / vp.scale;
      const cx = size.w / 2;
      const cy = size.h / 2;
      zoomGesture.current = { start: vp.scale, x: cx, y: cy };
      animateViewportTo({
        scale: nextScale,
        x: cx - (cx - vp.x) * ratio,
        y: cy - (cy - vp.y) * ratio,
      });
    },
    [minScale, size, animateViewportTo],
  );

  const keyboardNode = keyboardId ? layout.nodeMap.get(keyboardId) : undefined;
  const scalePct = Math.round(viewport.scale * 100);
  const hasFocusBar = Boolean(focusLabels && focusLabels.length > 0 && focusDepth && onFocusDepthChange);

  return (
    <div ref={containerRef} className="canvas-frame relative flex-1 min-h-0 overflow-hidden select-none">
      <canvas
        ref={canvasRef}
        tabIndex={0}
        aria-label="Lineage graph. Arrow keys select objects and groups. Enter toggles a group. Shift Enter isolates a group. Plus and minus zoom, zero fits the graph."
        onBlur={() => setKeyboardId(null)}
        onKeyDown={(event) => {
          if (event.ctrlKey || event.metaKey || event.altKey) return;
          if (event.key === "+" || event.key === "=") zoomBy(1.25);
          else if (event.key === "-") zoomBy(0.8);
          else if (event.key === "Enter" && keyboardNode?.clusterKey) {
            if (event.shiftKey && onDrillIntoCluster) onDrillIntoCluster(keyboardNode.clusterKey);
            else toggleGroup(keyboardNode.clusterKey);
          } else if (["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(event.key)) {
            const ordered = layout.nodes;
            if (!ordered.length) return;
            const index = ordered.findIndex((n) => n.node.id === (keyboardNode?.node.id ?? selectedId));
            const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
            const next =
              index < 0
                ? forward
                  ? 0
                  : ordered.length - 1
                : (index + (forward ? 1 : -1) + ordered.length) % ordered.length;
            const item = ordered[next];
            setKeyboardId(item.node.id);
            if (item.isCluster) {
              const scale = Math.max(0.85, viewport.scale);
              animateViewportTo({
                x: size.w / 2 - (item.x + item.width / 2) * scale,
                y: size.h / 2 - (item.y + item.height / 2) * scale,
                scale,
              });
            } else onSelectNode(item.node.id, { shiftKey: event.shiftKey });
          } else return;
          event.preventDefault();
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={(e) => {
          fingers.current.delete(e.pointerId);
          dragRef.current = null;
          setCursorMode("default");
        }}
        onDoubleClick={handleDoubleClick}
        onPointerLeave={() => {
          setHoveredId(null);
          setHoveredCol(null);
          setHoveredTip(null);
          if (!dragRef.current?.active) setCursorMode("default");
        }}
        style={{
          width: "100%",
          height: "100%",
          display: "block",
          cursor: cursorMode,
          touchAction: "none",
        }}
      />

      {nodes.length === 0 && (
        <div className="canvas-empty">
          <strong>No objects to display</strong>
          <button className="btn" onClick={onReset}>
            Reset filters
          </button>
        </div>
      )}
      {effectiveGroupBy !== "none" && clusterKeysCount > 0 && !hasFocusBar && (
        <div className="canvas-bar group-bar">
          <Layers />
          <span>
            {collapsedInView} of {quantity(clusterKeysCount, "group")} collapsed
          </span>
          {onExpandAllClusters && collapsedInView > 0 && (
            <button onClick={onExpandAllClusters}>Expand all</button>
          )}
          {onCollapseAllClusters && collapsedInView < clusterKeysCount && (
            <button onClick={onCollapseAllClusters}>Collapse all</button>
          )}
          {onToggleSemanticZoom && (
            <button
              aria-pressed={semanticZoom}
              onClick={onToggleSemanticZoom}
              title="Expand the nearest group after zooming in, and collapse groups after zooming out"
            >
              <Sparkles /> Auto
            </button>
          )}
        </div>
      )}
      {hasFocusBar && focusDepth && onFocusDepthChange && (
        <div className="canvas-bar focus-bar">
          <Crosshair />
          <b>{focusLabels?.join(", ")}</b>
          {(["upDepth", "downDepth"] as const).map((key) => (
            <label key={key}>
              {key === "upDepth" ? "Upstream" : "Downstream"}
              <select
                value={focusDepth[key] ?? "all"}
                onChange={(e) =>
                  onFocusDepthChange({
                    ...focusDepth,
                    [key]: e.target.value === "all" ? null : Number(e.target.value),
                  })
                }
              >
                {DEPTH_OPTIONS.map((opt) => (
                  <option key={opt.label} value={opt.value ?? "all"}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <button onClick={onClearFocus} title="Clear focus">
            <X />
          </button>
        </div>
      )}
      {hoveredTip && <div className="graph-tip">{hoveredTip}</div>}
      {!hoveredTip && colorLens && colorLens !== "layer" && legendEntries.length > 0 && (
        <details className="canvas-legend">
          <summary>Color by {colorLens === "blast_radius" ? "impact" : colorLens}</summary>
          {colorLens === "blast_radius" && (
            <p>Relative to the largest downstream count. Groups use their highest count.</p>
          )}
          {collapsedInView > 0 && colorLens !== "blast_radius" && <p>Gray groups contain mixed values.</p>}
          {legendEntries.map((item) => (
            <div key={item.label}>
              <i style={{ background: item.color }} />
              <span>{item.label}</span>
              <b>{item.count}</b>
            </div>
          ))}
        </details>
      )}

      <span className="sr-only" role="status">
        {keyboardNode?.isCluster
          ? keyboardNode.node.label +
            ", " +
            quantity(keyboardNode.memberCount ?? 0, "object") +
            ". Enter to expand."
          : (keyboardNode?.node.full_name ??
            (selectedId ? layout.nodeMap.get(selectedId)?.node.full_name : nodes.length + " objects"))}
      </span>
      {/* Bottom-left Minimap */}
      {showMinimap && size.w >= 650 && layout.nodes.length > 0 && (
        <div className="graph-minimap">
          <canvas
            ref={minimapRef}
            role="img"
            aria-label="Graph overview"
            onClick={handleMinimapClick}
            style={{ width: 168, height: 104, display: "block", cursor: "crosshair" }}
          />
        </div>
      )}

      <div className="canvas-dock" role="group" aria-label="Diagram controls">
        <button onClick={() => zoomBy(0.8)} title="Zoom out" aria-label="Zoom out">
          <Minus />
        </button>
        <button onClick={() => zoomBy(1 / viewport.scale)} title="Actual size" className="scale">
          {scalePct}%
        </button>
        <button onClick={() => zoomBy(1.25)} title="Zoom in" aria-label="Zoom in">
          <Plus />
        </button>
        <button onClick={() => fitView(false)} title="Fit graph to view (0)" aria-label="Fit graph">
          <Maximize2 />
        </button>
        <i />
        <button
          onClick={() => onDirectionChange(direction === "LR" ? "TB" : "LR")}
          title={direction === "LR" ? "Switch to vertical layout" : "Switch to horizontal layout"}
        >
          {direction === "LR" ? <ArrowRightLeft /> : <ArrowDownUp />}
        </button>
        {!temporary && (
          <button
            aria-pressed={autoExpandColumns}
            onClick={onToggleAutoExpandColumns}
            disabled={nodes.length > 45 || collapsedInView > 0}
            title={
              collapsedInView > 0
                ? "Expand groups first"
                : nodes.length > 45
                  ? "Focus on 45 or fewer objects to expand all columns"
                  : "Expand columns"
            }
          >
            <Columns3 />
          </button>
        )}
        {size.w >= 650 && (
          <button
            title="Toggle minimap"
            aria-pressed={showMinimap}
            onClick={() => setShowMinimap((m) => !m)}
          >
            <MapIcon />
          </button>
        )}
      </div>
    </div>
  );
};
