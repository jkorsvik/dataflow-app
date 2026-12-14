import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownUp,
  ArrowRightLeft,
  Columns3,
  Download,
  Image as ImageIcon,
  Layers,
  Map as MapIcon,
  Maximize2,
  Minus,
  Plus,
  X,
} from "lucide-react";
import { computeLayout, type LayoutResult } from "../canvas/layout";
import {
  edgeTooltipSummary,
  hitTest,
  renderCanvasScene,
  renderMinimap,
  type CanvasVisualState,
  type Viewport,
} from "../canvas/renderer";
import type {
  ColumnTraceResult,
  GraphEdge,
  GraphNode,
  LayoutDirection,
  PathsBetweenResult,
} from "../types/graph";

interface LineageCanvasProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  direction: LayoutDirection;
  groupBySchema: boolean;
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
  fitSeq?: number;
  centerRequest?: { id: string; seq: number } | null;
  onSelectNode: (nodeId: string | null, opts?: { shiftKey?: boolean }) => void;
  onToggleNodeExpand: (nodeId: string) => void;
  onToggleSchemaCollapse: (schemaName: string) => void;
  onTraceColumn: (nodeId: string, columnName: string) => void;
  onClearTrace: () => void;
  onDirectionChange: (dir: LayoutDirection) => void;
  onToggleGroupBySchema: () => void;
  onToggleAutoExpandColumns: () => void;
  onExportSvg: (layout: LayoutResult, state: CanvasVisualState) => void;
  onExportPng: (layout: LayoutResult, state: CanvasVisualState) => void;
  onLayoutSnapshot?: (layout: LayoutResult, state: CanvasVisualState) => void;
}

const MIN_SCALE = 0.16;
const MAX_SCALE = 2.8;

export const LineageCanvas: React.FC<LineageCanvasProps> = ({
  nodes,
  edges,
  direction,
  groupBySchema,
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
  fitSeq = 0,
  centerRequest,
  onSelectNode,
  onToggleNodeExpand,
  onToggleSchemaCollapse,
  onTraceColumn,
  onClearTrace,
  onDirectionChange,
  onToggleGroupBySchema,
  onToggleAutoExpandColumns,
  onExportSvg,
  onExportPng,
  onLayoutSnapshot,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const minimapRef = useRef<HTMLCanvasElement>(null);

  const [size, setSize] = useState<{ w: number; h: number }>({ w: 800, h: 600 });
  const [viewport, setViewport] = useState<Viewport>({ x: 40, y: 40, scale: 1 });
  const [showMinimap, setShowMinimap] = useState(true);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [hoveredCol, setHoveredCol] = useState<{ nodeId: string; columnName: string } | null>(null);
  const [hoveredTip, setHoveredTip] = useState<string | null>(null);
  const [cursorMode, setCursorMode] = useState<"default" | "pointer" | "grab" | "grabbing">("default");

  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origVx: number;
    origVy: number;
    moved: boolean;
  } | null>(null);
  const animRef = useRef<number | null>(null);
  const viewportRef = useRef<Viewport>(viewport);
  viewportRef.current = viewport;

  const layout = useMemo(
    () =>
      computeLayout(nodes, edges, {
        direction,
        groupBySchema,
        collapsedSchemas,
        expandedNodes,
        autoExpandColumns,
      }),
    [nodes, edges, direction, groupBySchema, collapsedSchemas, expandedNodes, autoExpandColumns],
  );

  const droppedSet = useMemo(() => new Set(droppedIds), [droppedIds]);
  const cycleSet = useMemo(() => new Set(cycleIds), [cycleIds]);

  const visualState: CanvasVisualState = useMemo(
    () => ({
      selectedId,
      hoveredId,
      hoveredCol,
      droppedIds: droppedSet,
      cycleIds: cycleSet,
      mainDb,
      highlightCycles,
      showColumnEdges,
      columnTrace,
      pathTrace,
    }),
    [
      selectedId,
      hoveredId,
      hoveredCol,
      droppedSet,
      cycleSet,
      mainDb,
      highlightCycles,
      showColumnEdges,
      columnTrace,
      pathTrace,
    ],
  );

  const onLayoutSnapshotRef = useRef(onLayoutSnapshot);
  onLayoutSnapshotRef.current = onLayoutSnapshot;

  useEffect(() => {
    onLayoutSnapshotRef.current?.(layout, visualState);
  }, [layout, visualState]);

  const animateViewportTo = useCallback((target: Viewport, durationMs = 220) => {
    if (animRef.current !== null) cancelAnimationFrame(animRef.current);
    const start = { ...viewportRef.current };
    const t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / durationMs);
      const ease = 1 - Math.pow(1 - p, 3);
      setViewport({
        x: start.x + (target.x - start.x) * ease,
        y: start.y + (target.y - start.y) * ease,
        scale: start.scale + (target.scale - start.scale) * ease,
      });
      if (p < 1) {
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
      const pad = 44;
      const scale = Math.max(
        MIN_SCALE,
        Math.min(1.15, Math.min((size.w - pad * 2) / layout.width, (size.h - pad * 2) / layout.height)),
      );
      const tx = (size.w - layout.width * scale) / 2;
      const ty = (size.h - layout.height * scale) / 2;
      const target = { x: tx, y: ty, scale };
      if (immediate) setViewport(target);
      else animateViewportTo(target, 220);
    },
    [layout, size, animateViewportTo],
  );

  // Measure container size via ResizeObserver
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

  // Auto-fit cleanly whenever graph structure or layout direction changes significantly
  const structureSig = useMemo(
    () => `${nodes.map((n) => n.id).join(",")}::${direction}::${groupBySchema}`,
    [nodes, direction, groupBySchema],
  );
  const prevSigRef = useRef<string>("");
  useEffect(() => {
    if (size.w > 0 && size.h > 0 && structureSig !== prevSigRef.current) {
      prevSigRef.current = structureSig;
      fitView(prevSigRef.current === "");
    }
  }, [structureSig, size.w, size.h, fitView]);

  useEffect(() => {
    if (fitSeq > 0) fitView(false);
  }, [fitSeq, fitView]);

  useEffect(() => {
    if (!centerRequest) return;
    const ln = layout.nodeMap.get(centerRequest.id);
    if (!ln || size.w <= 0 || size.h <= 0) return;
    const targetScale = Math.max(0.85, Math.min(1.15, viewportRef.current.scale));
    const cx = ln.x + ln.width / 2;
    const cy = ln.y + ln.height / 2;
    animateViewportTo({
      x: size.w / 2 - cx * targetScale,
      y: size.h / 2 - cy * targetScale,
      scale: targetScale,
    });
  }, [centerRequest, layout.nodeMap, size.w, size.h, animateViewportTo]);

  // Draw HiDPI main canvas & minimap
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
    renderMinimap(ctx, mw, mh, layout, viewport, size.w, size.h, selectedId, isDark);
  }, [showMinimap, layout, viewport, size, selectedId, isDark]);

  // Screen <-> World conversion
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

  const handleWheel = useCallback((e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = Math.exp(-e.deltaY * 0.0014);
    setViewport((prev) => {
      const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, prev.scale * factor));
      const ratio = nextScale / prev.scale;
      return {
        scale: nextScale,
        x: mx - (mx - prev.x) * ratio,
        y: my - (my - prev.y) * ratio,
      };
    });
  }, []);

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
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
      const hit = hitTest(layout, wx, wy, viewportRef.current.scale);
      if (hit.kind === "column") {
        setHoveredId(hit.nodeId);
        setHoveredCol({ nodeId: hit.nodeId, columnName: hit.columnName });
        setHoveredTip(`Click column ${hit.columnName} to trace column lineage`);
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
        setHoveredTip(null);
        setCursorMode("pointer");
      } else if (hit.kind === "edge") {
        setHoveredId(null);
        setHoveredCol(null);
        setHoveredTip(edgeTooltipSummary(hit.edge.edge));
        setCursorMode("default");
      } else {
        setHoveredId(null);
        setHoveredCol(null);
        setHoveredTip(null);
        setCursorMode("grab");
      }
    },
    [layout, toWorld],
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const drag = dragRef.current;
      dragRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (drag?.moved) {
        setCursorMode("grab");
        return;
      }
      const { wx, wy } = toWorld(e.clientX, e.clientY);
      const hit = hitTest(layout, wx, wy, viewportRef.current.scale);
      if (hit.kind === "group_toggle") {
        onToggleSchemaCollapse(hit.groupName);
      } else if (hit.kind === "node_expand") {
        onToggleNodeExpand(hit.nodeId);
      } else if (hit.kind === "column") {
        onTraceColumn(hit.nodeId, hit.columnName);
      } else if (hit.kind === "node") {
        if (hit.isGroupNode) {
          onToggleSchemaCollapse(hit.groupName);
        } else {
          onSelectNode(hit.nodeId, { shiftKey: e.shiftKey });
        }
      } else if (hit.kind === "none") {
        onSelectNode(null);
      }
    },
    [layout, toWorld, onToggleSchemaCollapse, onToggleNodeExpand, onTraceColumn, onSelectNode],
  );

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const { wx, wy } = toWorld(e.clientX, e.clientY);
      const hit = hitTest(layout, wx, wy, viewportRef.current.scale);
      if (hit.kind === "node" && !hit.isGroupNode) {
        onToggleNodeExpand(hit.nodeId);
      }
    },
    [layout, toWorld, onToggleNodeExpand],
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
      const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, vp.scale * factor));
      const ratio = nextScale / vp.scale;
      const cx = size.w / 2;
      const cy = size.h / 2;
      animateViewportTo({
        scale: nextScale,
        x: cx - (cx - vp.x) * ratio,
        y: cy - (cy - vp.y) * ratio,
      });
    },
    [size, animateViewportTo],
  );

  const scalePct = Math.round(viewport.scale * 100);

  return (
    <div ref={containerRef} className="relative flex-1 h-full overflow-hidden select-none">
      <canvas
        ref={canvasRef}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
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
        }}
      />

      {/* Active Column / Path Trace Banner */}
      {(columnTrace || (pathTrace && pathTrace.node_ids.length > 0)) && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 max-w-[92%] flex items-center gap-2.5 px-3.5 py-1.5 rounded-full border border-[var(--df-accent)]/50 bg-[var(--df-surface)]/95 backdrop-blur shadow-lg text-xs whitespace-nowrap">
          {columnTrace ? (
            <>
              <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse shrink-0" />
              <span className="font-semibold text-[var(--df-text)] truncate max-w-[340px]">
                Column Lineage:{" "}
                <code className="font-mono text-[var(--df-accent)]">
                  {columnTrace.origin[0]}.{columnTrace.origin[1]}
                </code>
              </span>
              <span className="text-[var(--df-text-subtle)] tabular-nums shrink-0">
                {columnTrace.nodes.length} cols · {columnTrace.edges.length} hops
              </span>
            </>
          ) : (
            <>
              <span className="w-2 h-2 rounded-full bg-sky-400 shrink-0" />
              <span className="font-semibold text-[var(--df-text)] shrink-0">
                Directed Path Trace
              </span>
              <span className="text-[var(--df-text-subtle)] tabular-nums shrink-0">
                {pathTrace?.node_ids.length ?? 0} nodes · {pathTrace?.edges.length ?? 0} edges
              </span>
            </>
          )}
          <button
            type="button"
            onClick={onClearTrace}
            className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--df-surface-2)] hover:bg-[var(--df-border)] text-[var(--df-text-muted)] text-[11px] font-medium whitespace-nowrap"
          >
            <X className="w-3 h-3" />
            <span>Esc</span>
          </button>
        </div>
      )}

      {/* Subtle hover hint pill */}
      {hoveredTip && (
        <div className="pointer-events-none absolute top-3 right-3 z-10 px-2.5 py-1 rounded-md border border-[var(--df-border-strong)] bg-[var(--df-surface)]/90 backdrop-blur text-[11px] font-mono text-[var(--df-text-muted)] shadow-sm">
          {hoveredTip}
        </div>
      )}

      {/* Bottom-left Minimap */}
      {showMinimap && layout.nodes.length > 0 && (
        <div className="absolute bottom-3 left-3 z-20 rounded-xl border border-[var(--df-border-strong)] bg-[var(--df-surface)]/95 shadow-lg overflow-hidden">
          <canvas
            ref={minimapRef}
            onClick={handleMinimapClick}
            style={{ width: 168, height: 104, display: "block", cursor: "crosshair" }}
          />
        </div>
      )}

      {/* Bottom-right Tactile Floating Control Dock */}
      <div className="absolute bottom-3 right-3 z-20 flex items-center gap-1 p-1 rounded-xl border border-[var(--df-border-strong)] bg-[var(--df-surface)]/95 backdrop-blur shadow-lg">
        <button
          type="button"
          onClick={() => zoomBy(0.8)}
          title="Zoom out"
          className="h-7 w-7 flex items-center justify-center rounded-lg hover:bg-[var(--df-surface-2)] text-[var(--df-text-muted)]"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <span className="w-11 text-center text-[11px] font-mono tabular-nums text-[var(--df-text-muted)]">
          {scalePct}%
        </span>
        <button
          type="button"
          onClick={() => zoomBy(1.25)}
          title="Zoom in"
          className="h-7 w-7 flex items-center justify-center rounded-lg hover:bg-[var(--df-surface-2)] text-[var(--df-text-muted)]"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => fitView(false)}
          title="Fit graph to view (0)"
          className="h-7 w-7 flex items-center justify-center rounded-lg hover:bg-[var(--df-surface-2)] text-[var(--df-text-muted)]"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>

        <div className="w-px h-4 bg-[var(--df-border)] mx-0.5" />

        <button
          type="button"
          onClick={() => onDirectionChange(direction === "LR" ? "TB" : "LR")}
          title={`Layout direction: ${direction} (click to switch)`}
          className="h-7 px-2 inline-flex items-center gap-1 rounded-lg hover:bg-[var(--df-surface-2)] text-[11px] font-medium text-[var(--df-text)]"
        >
          {direction === "LR" ? (
            <ArrowRightLeft className="w-3.5 h-3.5 text-[var(--df-accent)]" />
          ) : (
            <ArrowDownUp className="w-3.5 h-3.5 text-[var(--df-accent)]" />
          )}
          <span>{direction}</span>
        </button>

        <button
          type="button"
          onClick={onToggleGroupBySchema}
          title="Toggle schema swimlane containers"
          className={`h-7 px-2 inline-flex items-center gap-1 rounded-lg text-[11px] font-medium transition-colors ${
            groupBySchema
              ? "bg-[var(--df-accent-soft)] text-[var(--df-accent)]"
              : "hover:bg-[var(--df-surface-2)] text-[var(--df-text-muted)]"
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Schemas</span>
        </button>

        <button
          type="button"
          onClick={onToggleAutoExpandColumns}
          title="Expand / collapse inline columns on cards"
          className={`h-7 px-2 inline-flex items-center gap-1 rounded-lg text-[11px] font-medium transition-colors ${
            autoExpandColumns
              ? "bg-[var(--df-accent-soft)] text-[var(--df-accent)]"
              : "hover:bg-[var(--df-surface-2)] text-[var(--df-text-muted)]"
          }`}
        >
          <Columns3 className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Cols</span>
        </button>

        <button
          type="button"
          onClick={() => setShowMinimap((m) => !m)}
          title="Toggle minimap"
          className={`h-7 w-7 flex items-center justify-center rounded-lg transition-colors ${
            showMinimap
              ? "bg-[var(--df-accent-soft)] text-[var(--df-accent)]"
              : "hover:bg-[var(--df-surface-2)] text-[var(--df-text-muted)]"
          }`}
        >
          <MapIcon className="w-3.5 h-3.5" />
        </button>

        <div className="w-px h-4 bg-[var(--df-border)] mx-0.5" />

        <button
          type="button"
          onClick={() => onExportSvg(layout, visualState)}
          title="Export SVG"
          className="h-7 px-2 inline-flex items-center gap-1 rounded-lg hover:bg-[var(--df-surface-2)] text-[11px] font-medium text-[var(--df-text-muted)]"
        >
          <Download className="w-3.5 h-3.5" />
          <span>SVG</span>
        </button>
        <button
          type="button"
          onClick={() => onExportPng(layout, visualState)}
          title="Export 2x HiDPI PNG"
          className="h-7 px-2 inline-flex items-center gap-1 rounded-lg hover:bg-[var(--df-surface-2)] text-[11px] font-medium text-[var(--df-text-muted)]"
        >
          <ImageIcon className="w-3.5 h-3.5" />
          <span>PNG</span>
        </button>
      </div>
    </div>
  );
};
