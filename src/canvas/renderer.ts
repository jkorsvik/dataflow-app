import { edgeMappingLabel } from "../lib/lineageAnalysis";
import { resolveNodeLensColor } from "../lib/architectureMetrics";
import {
  EDGE_KIND_META,
  getNodeDisplayMeta,
  OBJECT_CLASS_META,
  TRANSFORM_COLORS,
} from "../lib/graphUtils";
import type {
  ColorLens,
  ColumnTraceResult,
  GraphEdge,
  PathsBetweenResult,
} from "../types/graph";
import {
  BASE_CARD_HEIGHT,
  type LayoutEdge,
  type LayoutGroup,
  type LayoutNode,
  type LayoutResult,
} from "./layout";

export interface Viewport {
  x: number;
  y: number;
  scale: number;
}

export interface CanvasVisualState {
  selectedId: string | null;
  hoveredId: string | null;
  hoveredCol: { nodeId: string; columnName: string } | null;
  droppedIds: Set<string>;
  cycleIds: Set<string>;
  mainDb: string;
  highlightCycles: boolean;
  showColumnEdges: boolean;
  columnTrace: ColumnTraceResult | null;
  pathTrace: PathsBetweenResult | null;
  upstreamIds?: Set<string>;
  downstreamIds?: Set<string>;
  hiddenNeighbors?: Map<string, { up: number; down: number }>;
  colorLens?: ColorLens;
  blastRadiusMap?: Map<string, number>;
  maxBlastRadius?: number;
  boundaryIds?: Set<string>;
}

export type HitTarget =
  | { kind: "column"; nodeId: string; columnName: string }
  | { kind: "node_expand"; nodeId: string }
  | { kind: "expand_upstream"; nodeId: string }
  | { kind: "expand_downstream"; nodeId: string }
  | { kind: "node"; nodeId: string; isGroupNode: boolean; groupName: string }
  | { kind: "group_toggle"; groupName: string }
  | { kind: "edge"; edge: LayoutEdge }
  | { kind: "none" };

interface ThemePalette {
  bg: string;
  dot: string;
  groupFill: string;
  groupBorder: string;
  groupHeaderBg: string;
  cardBg: string;
  cardElevated: string;
  cardBorder: string;
  divider: string;
  text: string;
  textMuted: string;
  textSubtle: string;
  rowHover: string;
  pillBg: string;
  shadow: string;
}

export function getThemePalette(isDark: boolean): ThemePalette {
  if (isDark) {
    return {
      bg: "#0f1420",
      dot: "#344562",
      groupFill: "rgba(21, 27, 39, 0.55)",
      groupBorder: "#273145",
      groupHeaderBg: "#171d2a",
      cardBg: "#161d2d",
      cardElevated: "#20293d",
      cardBorder: "#495973",
      divider: "#35415b",
      text: "#f1f5f9",
      textMuted: "#94a3b8",
      textSubtle: "#a1b1cb",
      rowHover: "rgba(56, 189, 248, 0.10)",
      pillBg: "#1c2331",
      shadow: "rgba(0, 0, 0, 0.45)",
    };
  }
  return {
    bg: "#f7f9fc",
    dot: "#cbd5e8",
    groupFill: "rgba(255, 255, 255, 0.72)",
    groupBorder: "#d2d9e5",
    groupHeaderBg: "#eef2f7",
    cardBg: "#ffffff",
    cardElevated: "#f8fafc",
    cardBorder: "#bfcce0",
    divider: "#e9edf4",
    text: "#182337",
    textMuted: "#475569",
    textSubtle: "#596881",
    rowHover: "rgba(2, 132, 199, 0.08)",
    pillBg: "#f1f5f9",
    shadow: "rgba(15, 23, 42, 0.08)",
  };
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (maxW <= 8) return "";
  if (ctx.measureText(text).width <= maxW) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= maxW) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo > 0 ? `${text.slice(0, lo)}…` : "…";
}

function traceArrowheadSubpath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  cpx: number,
  cpy: number,
  size = 7,
): void {
  const angle = Math.atan2(y - cpy, x - cpx);
  ctx.moveTo(x, y);
  ctx.lineTo(x - size * Math.cos(angle - Math.PI / 6), y - size * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(x - size * Math.cos(angle + Math.PI / 6), y - size * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
}

function drawArrowhead(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  cpx: number,
  cpy: number,
  size = 7,
): void {
  ctx.beginPath();
  traceArrowheadSubpath(ctx, x, y, cpx, cpy, size);
  ctx.fill();
}

function traceEdgeSubpath(ctx: CanvasRenderingContext2D, le: LayoutEdge): void {
  ctx.moveTo(le.sx, le.sy);
  if (le.curves) {
    for (const c of le.curves) ctx.bezierCurveTo(c.cp1x, c.cp1y, c.cp2x, c.cp2y, c.tx, c.ty);
  } else ctx.bezierCurveTo(le.cp1x, le.cp1y, le.cp2x, le.cp2y, le.tx, le.ty);
}

export function getEdgeMidpoint(le: LayoutEdge): { x: number; y: number } {
  if (le.waypoints && le.waypoints.length > 0 && !le.reversed) {
    return le.waypoints[le.waypoints.length >> 1];
  }
  return {
    x: (le.sx + 3 * le.cp1x + 3 * le.cp2x + le.tx) / 8,
    y: (le.sy + 3 * le.cp1y + 3 * le.cp2y + le.ty) / 8,
  };
}

function getEdgeArrowOrigin(le: LayoutEdge): { x: number; y: number } {
  const last = le.curves ? le.curves[le.curves.length - 1] : le;
  return { x: last.cp2x, y: last.cp2y };
}

/** A collapsed group may contain different owners, schemas or materials.
 * Use neutral gray for mixed values and peak object impact for impact colors. */
export function cardAccent(ln: LayoutNode, state: CanvasVisualState): string {
  const lens = state.colorLens ?? "layer";
  if (lens === "layer") return ln.clusterAccent ?? getNodeDisplayMeta(ln.node).classMeta.accent;
  const members = ln.clusterMembers;
  const color = (node: LayoutNode["node"]) => resolveNodeLensColor(node, lens, state.blastRadiusMap, state.maxBlastRadius);
  if (!members?.length) return color(ln.node);
  if (lens === "blast_radius") {
    const counts = state.blastRadiusMap;
    return color(members.reduce((max, n) => (counts?.get(n.id) ?? 0) > (counts?.get(max.id) ?? 0) ? n : max));
  }
  const first = color(members[0]);
  return members.every(n => color(n) === first) ? first : "#94a3b8";
}

export function columnConnections(le: LayoutEdge) {
  if (!le.sourceNode.expanded || !le.targetNode.expanded) return [];
  const connections = [];
  for (const mapping of le.edge.column_lineage ?? []) {
    if (!le.sourceNode.columnPorts.has(mapping.source_column.toLowerCase()) ||
        !le.targetNode.columnPorts.has(mapping.target_column.toLowerCase())) continue;
    const start = getEdgeEndpoint(le.sourceNode, mapping.source_column, "source", "LR");
    const end = getEdgeEndpoint(le.targetNode, mapping.target_column, "target", "LR");
    const dx = Math.max(22, Math.abs(end.x - start.x) * .48);
    connections.push({ start, end, dx, color: TRANSFORM_COLORS[mapping.transform] ?? "#6681be" });
  }
  return connections;
}

export function getEdgeEndpoint(
  ln: LayoutNode,
  colName: string,
  side: "source" | "target",
  direction: "LR" | "TB",
): { x: number; y: number } {
  const port = ln.columnPorts.get(colName.toLowerCase());
  if (port && ln.expanded && direction === "LR") {
    return {
      x: side === "source" ? ln.x + ln.width : ln.x,
      y: ln.y + port.y,
    };
  }
  if (direction === "LR") {
    return {
      x: side === "source" ? ln.x + ln.width : ln.x,
      y: ln.y + (ln.isCluster ? ln.height / 2 : BASE_CARD_HEIGHT / 2),
    };
  }
  return {
    x: ln.x + ln.width / 2,
    y: side === "source" ? ln.y + ln.height : ln.y,
  };
}

function frontierUpRect(ln: LayoutNode): { x: number; y: number; w: number; h: number } {
  return {
    x: ln.x - 36,
    y: ln.y + BASE_CARD_HEIGHT / 2 - 9,
    w: 32,
    h: 18,
  };
}

function frontierDownRect(ln: LayoutNode): { x: number; y: number; w: number; h: number } {
  return {
    x: ln.x + ln.width + 4,
    y: ln.y + BASE_CARD_HEIGHT / 2 - 9,
    w: 32,
    h: 18,
  };
}

export function renderCanvasScene(
  ctx: CanvasRenderingContext2D,
  cssWidth: number,
  cssHeight: number,
  layout: LayoutResult,
  viewport: Viewport,
  state: CanvasVisualState,
  isDark: boolean,
  clearAndGrid = true,
): void {
  const pal = getThemePalette(isDark);

  if (clearAndGrid) {
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, cssWidth, cssHeight);

    if (viewport.scale >= 0.35) {
      const step = Math.max(17, 26 * viewport.scale);
      const offsetX = ((viewport.x % step) + step) % step;
      const offsetY = ((viewport.y % step) + step) % step;
      ctx.fillStyle = pal.dot;
      const alpha = Math.min(.85, viewport.scale * 1.15);
      ctx.save();
      ctx.globalAlpha = alpha * 0.85;
      for (let gx = offsetX; gx < cssWidth; gx += step) {
        for (let gy = offsetY; gy < cssHeight; gy += step) {
          ctx.fillRect(gx - 0.75, gy - 0.75, 1.5, 1.5);
        }
      }
      ctx.restore();
    }
  }

  ctx.save();
  ctx.translate(viewport.x, viewport.y);
  ctx.scale(viewport.scale, viewport.scale);

  // Viewport AABB frustum culling (world coordinates + 80px margin)
  const margin = 80;
  const vMinX = -viewport.x / viewport.scale - margin;
  const vMinY = -viewport.y / viewport.scale - margin;
  const vMaxX = (cssWidth - viewport.x) / viewport.scale + margin;
  const vMaxY = (cssHeight - viewport.y) / viewport.scale + margin;

  const traceNodeSet = new Set<string>();
  const traceColSet = new Set<string>();
  if (state.columnTrace) {
    for (const [nid, col] of state.columnTrace.nodes) {
      traceNodeSet.add(nid);
      traceColSet.add(`${nid}\0${col.toLowerCase()}`);
    }
  }
  const pathNodeSet = new Set<string>(state.pathTrace?.node_ids ?? []);
  const pathEdgeSet = new Set<string>(
    (state.pathTrace?.edges ?? []).map((e) => `${e.source}\0${e.target}`),
  );
  const traceEdgeNodePairs = new Set<string>(
    (state.columnTrace?.edges ?? []).map((e) => `${e.source}\0${e.target}`),
  );
  const selId = state.selectedId;
  const upIds = state.upstreamIds;
  const downIds = state.downstreamIds;
  const hasSelectionLineage = selId !== null && (upIds !== undefined || downIds !== undefined);
  const anyTraceOrPath = traceNodeSet.size > 0 || pathNodeSet.size > 0;
  const anyHighlightActive = anyTraceOrPath || hasSelectionLineage;

  // 1. Schema / Folder / Layer Swimlane Containers (only when uncollapsed groups exist)
  for (const grp of layout.groups) {
    if (
      grp.collapsed ||
      grp.x + grp.width < vMinX ||
      grp.x > vMaxX ||
      grp.y + grp.height < vMinY ||
      grp.y > vMaxY
    ) {
      continue;
    }
    drawGroup(ctx, grp, pal, viewport.scale);
  }

  // 2. Structural Edges — batched non-highlighted curves + individual highlighted/weighted pipes
  const totalEdges = layout.edges.length;
  const baseAlpha =
    totalEdges > 300 ? 0.22 : totalEdges > 120 ? 0.34 : totalEdges > 50 ? 0.48 : 0.68;

  type BatchBucket = { color: string; dash: number[]; edges: LayoutEdge[] };
  const normalBatches = new Map<string, BatchBucket>();
  const dimmedEdges: LayoutEdge[] = [];
  const highlightEdges: {
    le: LayoutEdge;
    color: string;
    dash: number[];
    width: number;
    alpha: number;
    showWeight: boolean;
    pillLabel?: string;
  }[] = [];

  for (const le of layout.edges) {
    if (le.maxX < vMinX || le.minX > vMaxX || le.maxY < vMinY || le.minY > vMaxY) {
      continue;
    }
    const pairKey = `${le.edge.source}\0${le.edge.target}`;
    const meta = EDGE_KIND_META[le.edge.kind] ?? EDGE_KIND_META.dependency;
    const weight = le.weight ?? 1;
    const isBridged = !!le.edge.bridged;
    const inPath = pathEdgeSet.has(pairKey);
    const inTrace = traceEdgeNodePairs.has(pairKey);
    const isUpEdge =
      hasSelectionLineage &&
      (le.edge.target === selId || !!upIds?.has(le.edge.target)) &&
      !!upIds?.has(le.edge.source);
    const isDownEdge =
      hasSelectionLineage &&
      (le.edge.source === selId || !!downIds?.has(le.edge.source)) &&
      !!downIds?.has(le.edge.target);
    const isDirectSelected = selId !== null && (le.edge.source === selId || le.edge.target === selId);

    if (inPath || inTrace || isUpEdge || isDownEdge || (!anyTraceOrPath && isDirectSelected)) {
      const color = inPath
        ? isDark ? "#99baff" : "#2958da"
        : inTrace
          ? TRANSFORM_COLORS[le.edge.column_lineage?.[0]?.transform ?? ""] ?? "#6681be"
          : isUpEdge
            ? "#06b6d4"
            : isDownEdge
              ? "#f59e0b"
              : isBridged
                ? isDark
                  ? "#a78bfa"
                  : "#7c3aed"
                : isDark
                  ? "#93c5fd"
                  : meta.color;
      highlightEdges.push({
        le,
        color,
        dash: isBridged ? [7, 5] : meta.dash,
        width: weight > 1 ? Math.min(7, 2.2 + Math.log2(weight) * 1.35) : isBridged ? 2.1 : 2.1,
        alpha: 0.95,
        showWeight: inTrace || weight > 1 || isBridged,
        pillLabel: inTrace ? edgeMappingLabel(le.edge) : weight > 1 ? String(weight) : le.edge.bridged ? `⇢ ${le.edge.bridged.hops}h` : undefined,
      });
    } else if (anyHighlightActive) {
      dimmedEdges.push(le);
    } else if (isBridged) {
      highlightEdges.push({
        le,
        color: isDark ? "#a78bfa" : "#7c3aed",
        dash: [7, 5],
        width: 1.85,
        alpha: 0.84,
        showWeight: true,
        pillLabel: `⇢ ${le.edge.bridged!.hops}h`,
      });
    } else if (weight > 1) {
      highlightEdges.push({
        le,
        color: meta.color,
        dash: meta.dash,
        width: Math.min(7, 1.8 + Math.log2(weight) * 1.4),
        alpha: 0.78,
        showWeight: true,
        pillLabel: String(weight),
      });
    } else {
      const bKey = `${meta.color}|${meta.dash.join(",")}`;
      let bucket = normalBatches.get(bKey);
      if (!bucket) {
        bucket = { color: meta.color, dash: meta.dash, edges: [] };
        normalBatches.set(bKey, bucket);
      }
      bucket.edges.push(le);
    }
  }

  // Draw heavily dimmed background edges in a single stroke pass
  if (dimmedEdges.length > 0) {
    ctx.save();
    ctx.globalAlpha = 0.06;
    ctx.strokeStyle = pal.textSubtle;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    for (const le of dimmedEdges) {
      traceEdgeSubpath(ctx, le);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Draw batched normal edges (one stroke call per color/dash style)
  for (const bucket of normalBatches.values()) {
    ctx.save();
    ctx.globalAlpha = baseAlpha;
    ctx.strokeStyle = bucket.color;
    ctx.lineWidth = Math.max(1.35, Math.min(4, 1 / viewport.scale));
    if (bucket.dash.length > 0) ctx.setLineDash(bucket.dash);
    ctx.beginPath();
    for (const le of bucket.edges) {
      traceEdgeSubpath(ctx, le);
    }
    ctx.stroke();

    if (viewport.scale >= 0.28) {
      ctx.setLineDash([]);
      ctx.fillStyle = bucket.color;
      ctx.beginPath();
      for (const le of bucket.edges) {
        const orig = getEdgeArrowOrigin(le);
        traceArrowheadSubpath(ctx, le.tx, le.ty, orig.x, orig.y, 6);
      }
      ctx.fill();
    }
    ctx.restore();
  }

  // Draw highlighted & weighted cluster pipes on top
  const placedPills: { x: number; y: number; w: number; h: number }[] = [];
  for (const item of highlightEdges) {
    const { le, color, dash, width, alpha, showWeight, pillLabel } = item;
    const meta = EDGE_KIND_META[le.edge.kind] ?? EDGE_KIND_META.dependency;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    if (dash.length > 0) ctx.setLineDash(dash);
    ctx.beginPath();
    traceEdgeSubpath(ctx, le);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.fillStyle = color;
    const orig = getEdgeArrowOrigin(le);
    drawArrowhead(ctx, le.tx, le.ty, orig.x, orig.y, showWeight ? 8 : 7.5);

    if (showWeight && (pillLabel || (le.weight ?? 1) > 1) && viewport.scale >= (le.edge.bridged ? 0.24 : 0.32)) {
      const mid = getEdgeMidpoint(le);
      const lbl = pillLabel ?? String(le.weight ?? 1);
      const labelSize = state.columnTrace ? 13 : Math.min(22, Math.max(11, 10 / viewport.scale));
      ctx.font = `570 ${labelSize}px 'Geist Variable', sans-serif`;
      const tw = Math.max(20, ctx.measureText(lbl).width + 14);
      const th = labelSize + 9;
      const px = mid.x - tw / 2;
      const py = mid.y - th / 2;
      const isFocusedEdge = Boolean(selId && (le.edge.source === selId || le.edge.target === selId));
      const collides =
        !isFocusedEdge &&
        placedPills.some(
          (p) => px - 2 < p.x + p.w && px + tw + 2 > p.x && py - 2 < p.y + p.h && py + th > p.y,
        );
      if (!collides) {
        placedPills.push({ x: px - 2, y: py - 2, w: tw + 4, h: th + 4 });
        roundRectPath(ctx, px, py, tw, th, 7);
        ctx.fillStyle = pal.cardElevated;
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = pal.text;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(lbl, mid.x, mid.y + 0.5);
      }
    } else {
      const mapCount = le.edge.column_lineage?.length ?? 0;
      if (
        mapCount > 0 &&
        viewport.scale >= 0.7 &&
        !state.columnTrace &&
        selId &&
        (le.edge.source === selId || le.edge.target === selId)
      ) {
        const mid = getEdgeMidpoint(le);
        const lbl = `${mapCount} col${mapCount > 1 ? "s" : ""}`;
        ctx.font = "600 10px ui-monospace, SFMono-Regular, Menlo, monospace";
        const tw = ctx.measureText(lbl).width + 10;
        roundRectPath(ctx, mid.x - tw / 2, mid.y - 9, tw, 18, 9);
        ctx.fillStyle = pal.cardElevated;
        ctx.fill();
        ctx.strokeStyle = meta.color;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = pal.text;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(lbl, mid.x, mid.y + 0.5);
      }
    }
    ctx.restore();
  }

  // Show recorded mappings underneath the cards, never through their text.
  if (!state.columnTrace && state.showColumnEdges && layout.direction === "LR") {
    ctx.save();
    ctx.globalAlpha = .52;
    ctx.lineWidth = 1.55;
    for (const le of layout.edges) {
      if (le.maxX < vMinX || le.minX > vMaxX) continue;
      for (const { start, end, dx, color } of columnConnections(le)) {
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        ctx.bezierCurveTo(start.x + dx, start.y, end.x - dx, end.y, end.x, end.y);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // 3. Entity & Cluster Cards (Frustum culled + 4-tier LOD)
  for (const ln of layout.nodes) {
    if (
      ln.x + ln.width + 44 < vMinX ||
      ln.x - 44 > vMaxX ||
      ln.y + ln.height < vMinY ||
      ln.y > vMaxY
    ) {
      continue;
    }
    const id = ln.node.id;
    const isUp = !!upIds?.has(id);
    const isDown = !!downIds?.has(id);
    const isSelected = selId === id;
    const isTraceOrPath = traceNodeSet.has(id) || pathNodeSet.has(id);
    const isActive = anyTraceOrPath
      ? isTraceOrPath
      : !hasSelectionLineage || isSelected || isUp || isDown;
    const isDimmed = anyHighlightActive && !isActive;

    drawNodeCard(
      ctx,
      ln,
      pal,
      isDark,
      viewport.scale,
      state,
      isDimmed,
      isUp && !isSelected && !anyTraceOrPath,
      isDown && !isSelected && !anyTraceOrPath,
      traceColSet,
    );
  }


  ctx.restore();
}

function drawGroup(
  ctx: CanvasRenderingContext2D,
  grp: LayoutGroup,
  pal: ThemePalette,
  scale: number,
): void {
  ctx.save();
  roundRectPath(ctx, grp.x, grp.y, grp.width, grp.height, 14);
  ctx.fillStyle = pal.groupFill;
  ctx.fill();
  ctx.setLineDash([5, 4]);
  ctx.strokeStyle = pal.groupBorder;
  ctx.lineWidth = 1.25;
  ctx.stroke();
  ctx.setLineDash([]);

  const gFontSize =
    scale < 0.45 ? Math.round(Math.min(26, Math.max(11, 5.2 / Math.max(scale, 0.16)))) : 11;
  ctx.font = `700 ${gFontSize}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
  const displayName = OBJECT_CLASS_META[grp.name]?.label ?? grp.name;
  const titleText = truncateText(ctx, `${displayName} · ${grp.nodeCount}`, grp.width - 54);
  const labelW = ctx.measureText(titleText).width + 16;
  const headerH = Math.min(32, Math.max(20, gFontSize + 7));
  roundRectPath(ctx, grp.x + 12, grp.y + 4, labelW, headerH, 6);
  ctx.fillStyle = pal.groupHeaderBg;
  ctx.fill();
  ctx.strokeStyle = pal.groupBorder;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = pal.textMuted;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(titleText, grp.x + 20, grp.y + 4 + headerH / 2 + 0.5);

  const tr = grp.toggleRect;
  roundRectPath(ctx, tr.x, tr.y, tr.w, tr.h, 6);
  ctx.fillStyle = pal.groupHeaderBg;
  ctx.fill();
  ctx.strokeStyle = pal.groupBorder;
  ctx.stroke();
  ctx.fillStyle = pal.textMuted;
  ctx.font = "700 11px ui-monospace, monospace";
  ctx.textAlign = "center";
  ctx.fillText(grp.collapsed ? "+" : "−", tr.x + tr.w / 2, tr.y + tr.h / 2 + 0.5);

  ctx.restore();
}

function drawNodeCard(
  ctx: CanvasRenderingContext2D,
  ln: LayoutNode,
  pal: ThemePalette,
  isDark: boolean,
  scale: number,
  state: CanvasVisualState,
  isDimmed: boolean,
  isUpstream: boolean,
  isDownstream: boolean,
  traceColSet: Set<string>,
): void {
  const { node } = ln;
  const { classMeta } = getNodeDisplayMeta(node);
  const accent = cardAccent(ln, state);
  const isSelected = state.selectedId === node.id;
  const isHovered = state.hoveredId === node.id;
  const isDropped = state.droppedIds.has(node.id);
  const isCycle = state.highlightCycles && state.cycleIds.has(node.id);
  const isBoundary = !!state.boundaryIds?.has(node.id);
  const isMainDb =
    Boolean(state.mainDb) && (node.database === state.mainDb || node.schema === state.mainDb);

  ctx.save();
  ctx.globalAlpha = isDimmed ? 0.38 : isBoundary ? 0.78 : 1;

  // Stacked backplate effect for collapsed cluster super-nodes
  if (ln.isCluster && scale >= 0.28) {
    roundRectPath(ctx, ln.x + 5, ln.y + 5, ln.width, ln.height, 11);
    ctx.fillStyle = pal.pillBg;
    ctx.fill();
    ctx.strokeStyle = pal.cardBorder;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // Card Shadow (skipped at macro zoom or dimmed to reduce GPU blur work)
  if (scale >= 0.45 && !isDimmed && !isBoundary) {
    ctx.shadowColor = pal.shadow;
    ctx.shadowBlur = isSelected ? 18 : 10;
    ctx.shadowOffsetY = isSelected ? 4 : 2;
  }

  roundRectPath(ctx, ln.x, ln.y, ln.width, ln.height, 10);
  ctx.fillStyle = isSelected ? pal.cardElevated : pal.cardBg;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;

  if (isDropped) {
    ctx.setLineDash([5, 3]);
    ctx.strokeStyle = "#ef4444";
    ctx.lineWidth = 2;
  } else if (isSelected) {
    ctx.strokeStyle = isDark ? "#99baff" : "#2958da";
    ctx.lineWidth = 2.6;
  } else if (isUpstream) {
    ctx.strokeStyle = "#06b6d4";
    ctx.lineWidth = 1.9;
  } else if (isDownstream) {
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 1.9;
  } else if (isCycle) {
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 2;
  } else if (isBoundary) {
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = accent;
    ctx.lineWidth = isHovered ? 1.8 : 1.4;
  } else if (isHovered) {
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.6;
  } else {
    ctx.strokeStyle = pal.cardBorder;
    ctx.lineWidth = 1.1;
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // Left jewel accent bar
  ctx.save();
  roundRectPath(ctx, ln.x, ln.y, ln.width, ln.height, 10);
  ctx.clip();
  ctx.fillStyle = isDropped ? "#ef4444" : accent;
  ctx.fillRect(ln.x, ln.y, ln.isCluster ? 5 : 4, ln.height);
  ctx.restore();

  ctx.textBaseline = "middle";
  const titleX = ln.x + 14;
  const titleW = ln.width - 28;
  if (ln.traceMode) {
    ctx.font = "610 17px 'Geist Variable', sans-serif";
    ctx.fillStyle = pal.text;
    ctx.textAlign = "left";
    ctx.fillText(truncateText(ctx, node.label, titleW), titleX, ln.y + 22);
    for (const col of ln.visibleColumns) {
      const port = ln.columnPorts.get(col.name.toLowerCase())!;
      const highlighted = state.hoveredCol?.nodeId === node.id && state.hoveredCol.columnName === col.name;
      const color = isDark ? "#99baff" : "#2654cb";
      ctx.fillStyle = color;
      ctx.globalAlpha = highlighted ? .2 : isSelected ? .13 : .075;
      roundRectPath(ctx, ln.x + 8, ln.y + port.topY, ln.width - 15, port.rowHeight - 1, 5);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = color;
      ctx.font = "540 15px 'Geist Mono Variable', monospace";
      ctx.fillText(truncateText(ctx, col.name, titleW - 2), titleX + 2, ln.y + port.y);
    }
    if (ln.hiddenColumnsCount) {
      ctx.font = "500 12px 'Geist Variable', sans-serif";
      ctx.fillStyle = pal.textMuted;
      ctx.fillText("+" + ln.hiddenColumnsCount + " fields in details", titleX, ln.y + ln.height - 12);
    }
    ctx.restore();
    return;
  }

  if (scale < .55 && !ln.expanded) {
    const size = Math.min(32, Math.max(20, 12 / Math.max(.25, scale)));
    const label = node.label;
    ctx.font = `600 ${size}px "Geist Variable", sans-serif`;
    ctx.fillStyle = pal.text;
    ctx.textAlign = "left";
    const count = ln.isCluster ? String(ln.clusterCount ?? ln.memberCount) : "";
    const max = titleW - (count ? ctx.measureText(count).width + 14 : 0);
    let split = 0;
    if (ctx.measureText(label).width > max) {
      for (let i = 1; i < label.length; i++) {
        if (/[._/ -]/.test(label[i - 1]) && (!split || Math.abs(i - label.length / 2) < Math.abs(split - label.length / 2))) split = i;
      }
    }
    const center = ln.y + ln.height / 2;
    if (split) {
      ctx.fillText(truncateText(ctx, label.slice(0, split), max), titleX, center - size * .53);
      ctx.fillText(truncateText(ctx, label.slice(split), max), titleX, center + size * .53);
    } else ctx.fillText(truncateText(ctx, label, max), titleX, center);
    if (count) {
      ctx.textAlign = "right";
      ctx.fillStyle = pal.textMuted;
      ctx.fillText(count, ln.x + ln.width - 12, center);
    }
    ctx.restore();
    return;
  }

  const medium = scale < .75;
  const colCount = node.columns?.length ?? 0;
  const kind = ln.isCluster ? "Group" : classMeta.label;
  const info = isDropped ? "Marked for DROP" : isBoundary ? "Neighbor" : isMainDb ? "Main" :
    ln.isCluster ? (ln.clusterCount ?? ln.memberCount) + " objects" :
    colCount ? colCount + (colCount === 1 ? " col" : " cols") + (ln.expanded ? " ▴" : " ▾") : "";
  ctx.font = `520 ${medium ? 16 : 12}px "Geist Variable", sans-serif`;
  ctx.textAlign = "right";
  ctx.fillStyle = isDropped ? "#dc4455" : pal.textSubtle;
  const infoW = info ? ctx.measureText(info).width + 8 : 0;
  if (colCount > 0 && !ln.isCluster && !isDropped && !isBoundary && !isMainDb) {
    roundRectPath(ctx, ln.x + ln.width - infoW - 10, ln.y + 7, infoW + 3, 21, 6);
    ctx.fillStyle = pal.pillBg;
    ctx.fill();
    ctx.fillStyle = pal.textMuted;
  }
  ctx.fillText(info, ln.x + ln.width - 13, ln.y + (medium ? 20 : 18));
  ctx.textAlign = "left";
  ctx.fillStyle = pal.textMuted;
  ctx.fillText(truncateText(ctx, kind, titleW - infoW - 4), titleX, ln.y + (medium ? 20 : 18));
  ctx.fillStyle = pal.text;
  ctx.font = `620 ${medium ? 19 : 15}px "Geist Variable", sans-serif`;
  ctx.fillText(truncateText(ctx, node.label, titleW), titleX, ln.y + (medium ? 49 : 40));
  if (!medium || ln.isCluster) {
    const sub = ln.isCluster ? ln.clusterSummary || "Expand group" :
      [node.database, node.schema].filter(Boolean).join(".") || node.folder || node.full_name;
    ctx.fillStyle = pal.textSubtle;
    ctx.font = `450 ${medium ? 15 : 12}px "Geist Variable", sans-serif`;
    ctx.fillText(truncateText(ctx, sub, titleW), titleX, ln.y + (ln.isCluster ? 72 : 60));
  }

  // Frontier +N Neighbor Expansion Badges in Focus Mode
  const hidden = state.hiddenNeighbors?.get(node.id);
  if (!ln.isCluster && hidden) {
    if (hidden.up > 0) {
      const r = frontierUpRect(ln);
      roundRectPath(ctx, r.x, r.y, r.w, r.h, 9);
      ctx.fillStyle = pal.cardElevated;
      ctx.fill();
      ctx.strokeStyle = "#06b6d4";
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.font = "700 9.5px ui-monospace, monospace";
      ctx.fillStyle = "#06b6d4";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`+${hidden.up}`, r.x + r.w / 2, r.y + r.h / 2 + 0.5);
    }
    if (hidden.down > 0) {
      const r = frontierDownRect(ln);
      roundRectPath(ctx, r.x, r.y, r.w, r.h, 9);
      ctx.fillStyle = pal.cardElevated;
      ctx.fill();
      ctx.strokeStyle = "#f59e0b";
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.font = "700 9.5px ui-monospace, monospace";
      ctx.fillStyle = "#f59e0b";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`+${hidden.down}`, r.x + r.w / 2, r.y + r.h / 2 + 0.5);
    }
  }

  // Expanded fields stay visible as context when zoomed out.
  if (ln.expanded && ln.visibleColumns.length > 0) {
    ctx.strokeStyle = pal.divider;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(ln.x + 4, ln.y + BASE_CARD_HEIGHT);
    ctx.lineTo(ln.x + ln.width, ln.y + BASE_CARD_HEIGHT);
    ctx.stroke();

    for (const col of ln.visibleColumns) {
      const port = ln.columnPorts.get(col.name.toLowerCase());
      if (!port) continue;
      const ry = ln.y + port.topY;
      const isColTraced = traceColSet.has(`${node.id}\0${col.name.toLowerCase()}`);
      const isColHovered =
        state.hoveredCol?.nodeId === node.id &&
        state.hoveredCol.columnName.toLowerCase() === col.name.toLowerCase();

      if (isColTraced || isColHovered) {
        ctx.fillStyle = isColTraced
          ? isDark
            ? "rgba(56, 189, 248, 0.20)"
            : "rgba(2, 132, 199, 0.14)"
          : pal.rowHover;
        ctx.fillRect(ln.x + 5, ry, ln.width - 6, port.rowHeight);
      }

      let nameStartX = ln.x + 12;
      if (col.is_pk || col.is_fk) {
        const tag = col.is_pk ? "PK" : "FK";
        ctx.font = "700 8.5px ui-monospace, monospace";
        const tw = 19;
        roundRectPath(ctx, nameStartX, ry + 4, tw, 13, 3);
        ctx.fillStyle = col.is_pk ? "rgba(245, 158, 11, 0.22)" : "rgba(129, 140, 248, 0.22)";
        ctx.fill();
        ctx.fillStyle = col.is_pk ? "#f59e0b" : "#818cf8";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(tag, nameStartX + tw / 2, ry + port.rowHeight / 2 + 0.5);
        nameStartX += tw + 5;
      }

      const dtText = !medium && col.data_type ? col.data_type.slice(0, 12) : "";
      let dtWidth = 0;
      if (dtText) {
        ctx.font = "500 9.5px ui-monospace, SFMono-Regular, Menlo, monospace";
        dtWidth = ctx.measureText(dtText).width + 8;
        ctx.fillStyle = pal.textSubtle;
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        ctx.fillText(dtText, ln.x + ln.width - 10, ry + port.rowHeight / 2 + 0.5);
      }

      ctx.font = `${isColTraced ? "600" : "500"} ${medium ? 15 : 12}px "Geist Mono Variable", monospace`;
      ctx.fillStyle = isColTraced ? (isDark ? "#38bdf8" : "#0284c7") : pal.text;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const availW = ln.x + ln.width - 10 - dtWidth - nameStartX;
      ctx.fillText(truncateText(ctx, col.name, availW), nameStartX, ry + port.rowHeight / 2 + 0.5);
    }

    if (ln.hiddenColumnsCount > 0) {
      const moreY = ln.y + ln.height - 13;
      ctx.font = "500 10px -apple-system, Inter, sans-serif";
      ctx.fillStyle = pal.textSubtle;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(
        `+${ln.hiddenColumnsCount} more columns (see Inspector)`,
        ln.x + ln.width / 2,
        moreY,
      );
    }
  }

  ctx.restore();
}

export function hitTest(
  layout: LayoutResult,
  worldX: number,
  worldY: number,
  scale: number,
  hiddenNeighbors?: Map<string, { up: number; down: number }>,
): HitTarget {
  const cell = layout.spatialCellSize || 256;
  const cx = Math.floor(worldX / cell);
  const cy = Math.floor(worldY / cell);

  // Query [cx - 1 .. cx + 1] horizontally to cover +/- 36px frontier pills O(1)
  const seen = new Set<string>();
  const candidates: LayoutNode[] = [];
  if (layout.spatialIndex && layout.spatialIndex.size > 0) {
    for (let dx = -1; dx <= 1; dx++) {
      const bucket = layout.spatialIndex.get(`${cx + dx},${cy}`);
      if (!bucket) continue;
      for (const ln of bucket) {
        if (!seen.has(ln.node.id)) {
          seen.add(ln.node.id);
          candidates.push(ln);
        }
      }
    }
  } else {
    candidates.push(...layout.nodes);
  }

  // Check frontier +N badges first when hiddenNeighbors provided
  if (hiddenNeighbors && hiddenNeighbors.size > 0 && scale >= 0.55) {
    for (let i = candidates.length - 1; i >= 0; i--) {
      const ln = candidates[i];
      if (ln.isCluster) continue;
      const hidden = hiddenNeighbors.get(ln.node.id);
      if (!hidden) continue;
      if (hidden.up > 0) {
        const r = frontierUpRect(ln);
        if (worldX >= r.x - 2 && worldX <= r.x + r.w + 2 && worldY >= r.y - 2 && worldY <= r.y + r.h + 2) {
          return { kind: "expand_upstream", nodeId: ln.node.id };
        }
      }
      if (hidden.down > 0) {
        const r = frontierDownRect(ln);
        if (worldX >= r.x - 2 && worldX <= r.x + r.w + 2 && worldY >= r.y - 2 && worldY <= r.y + r.h + 2) {
          return { kind: "expand_downstream", nodeId: ln.node.id };
        }
      }
    }
  }

  // Check nodes
  for (let i = candidates.length - 1; i >= 0; i--) {
    const ln = candidates[i];
    if (
      worldX >= ln.x &&
      worldX <= ln.x + ln.width &&
      worldY >= ln.y &&
      worldY <= ln.y + ln.height
    ) {
      if (ln.expanded && (ln.traceMode || scale >= 0.55)) {
        for (const col of ln.visibleColumns) {
          const port = ln.columnPorts.get(col.name.toLowerCase());
          if (port && worldY >= ln.y + port.topY && worldY <= ln.y + port.topY + port.rowHeight) {
            return { kind: "column", nodeId: ln.node.id, columnName: col.name };
          }
        }
      }
      const colCount = ln.node.columns?.length ?? 0;
      if (
        !ln.isGroupNode && !ln.traceMode &&
        colCount > 0 &&
        scale >= 0.55 &&
        worldX >= ln.x + ln.width - 78 &&
        worldX <= ln.x + ln.width - 6 &&
        worldY >= ln.y + 6 &&
        worldY <= ln.y + 29
      ) {
        return { kind: "node_expand", nodeId: ln.node.id };
      }
      return {
        kind: "node",
        nodeId: ln.node.id,
        isGroupNode: ln.isGroupNode,
        groupName: ln.schemaGroup,
      };
    }
  }

  // Schema / Folder / Layer swimlane collapse toggle
  for (const grp of layout.groups) {
    if (grp.collapsed) continue;
    const tr = grp.toggleRect;
    if (
      worldX >= tr.x - 4 &&
      worldX <= tr.x + tr.w + 4 &&
      worldY >= tr.y - 4 &&
      worldY <= tr.y + tr.h + 4
    ) {
      return { kind: "group_toggle", groupName: grp.name };
    }
  }

  // Edge proximity check with AABB fast reject
  let bestEdge: LayoutEdge | null = null;
  let bestDist = Math.min(24, 6 / scale);
  for (const le of layout.edges) {
    if (worldX < le.minX || worldX > le.maxX || worldY < le.minY || worldY > le.maxY) continue;
    let sx = le.sx, sy = le.sy;
    for (const c of le.curves ?? [le]) {
      let x = sx, y = sy;
      for (let i = 1; i <= 12; i++) {
        const t = i / 12, u = 1 - t;
        const px = u ** 3 * sx + 3 * u * u * t * c.cp1x + 3 * u * t * t * c.cp2x + t ** 3 * c.tx;
        const py = u ** 3 * sy + 3 * u * u * t * c.cp1y + 3 * u * t * t * c.cp2y + t ** 3 * c.ty;
        const dx = px - x, dy = py - y;
        const ratio = ((worldX - x) * dx + (worldY - y) * dy) / (dx * dx + dy * dy || 1);
        const nearest = Math.max(0, Math.min(1, ratio));
        const distance = Math.hypot(worldX - x - nearest * dx, worldY - y - nearest * dy);
        if (distance < bestDist) { bestDist = distance; bestEdge = le; }
        x = px;
        y = py;
      }
      sx = c.tx;
      sy = c.ty;
    }
  }
  if (bestEdge) {
    return { kind: "edge", edge: bestEdge };
  }

  return { kind: "none" };
}

export function renderMinimap(
  ctx: CanvasRenderingContext2D,
  mapW: number,
  mapH: number,
  layout: LayoutResult,
  viewport: Viewport,
  canvasW: number,
  canvasH: number,
  selectedId: string | null,
  isDark: boolean,
  colorLens?: ColorLens,
  blastRadiusMap?: Map<string, number>,
  maxBlastRadius = 1,
): { scale: number; ox: number; oy: number } {
  const pal = getThemePalette(isDark);
  ctx.fillStyle = pal.cardBg;
  ctx.fillRect(0, 0, mapW, mapH);

  const scale = Math.min((mapW - 12) / layout.width, (mapH - 12) / layout.height);
  const ox = (mapW - layout.width * scale) / 2;
  const oy = (mapH - layout.height * scale) / 2;

  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(scale, scale);

  if (layout.groups.length > 0) {
    ctx.strokeStyle = pal.groupBorder;
    ctx.lineWidth = 1 / scale;
    for (const grp of layout.groups) {
      if (!grp.collapsed) ctx.strokeRect(grp.x, grp.y, grp.width, grp.height);
    }
  }

  if (layout.edges.length > 0 && layout.edges.length <= 250) {
    ctx.strokeStyle = isDark ? "rgba(148, 163, 184, 0.28)" : "rgba(100, 116, 139, 0.28)";
    ctx.lineWidth = 1 / scale;
    ctx.beginPath();
    for (const le of layout.edges) {
      ctx.moveTo(le.sx, le.sy);
      ctx.lineTo(le.tx, le.ty);
    }
    ctx.stroke();
  }

  // Batch minimap node fills by accent color
  const byColor = new Map<string, LayoutNode[]>();
  for (const ln of layout.nodes) {
    const color =
      ln.node.id === selectedId
        ? "#0ea5e9"
        : ln.isCluster && (!colorLens || colorLens === "layer" || colorLens === "materialization")
          ? (ln.clusterAccent ?? getNodeDisplayMeta(ln.node).classMeta.accent)
          : colorLens && colorLens !== "layer"
            ? resolveNodeLensColor(ln.node, colorLens, blastRadiusMap, maxBlastRadius)
            : (ln.clusterAccent ?? getNodeDisplayMeta(ln.node).classMeta.accent);
    let bucket = byColor.get(color);
    if (!bucket) {
      bucket = [];
      byColor.set(color, bucket);
    }
    bucket.push(ln);
  }
  for (const [color, bucket] of byColor.entries()) {
    ctx.fillStyle = color;
    for (const ln of bucket) {
      ctx.fillRect(ln.x, ln.y, ln.width, ln.height);
    }
  }

  const vx = -viewport.x / viewport.scale;
  const vy = -viewport.y / viewport.scale;
  const vw = canvasW / viewport.scale;
  const vh = canvasH / viewport.scale;
  ctx.strokeStyle = isDark ? "#38bdf8" : "#0284c7";
  ctx.fillStyle = isDark ? "rgba(56, 189, 248, 0.12)" : "rgba(2, 132, 199, 0.10)";
  ctx.lineWidth = 1.5 / scale;
  ctx.fillRect(vx, vy, vw, vh);
  ctx.strokeRect(vx, vy, vw, vh);

  ctx.restore();
  return { scale, ox, oy };
}

export function edgeTooltipSummary(edge: GraphEdge): string {
  if (edge.bridged) {
    const via =
      edge.bridged.sampleVia.length > 0 ? ` via ${edge.bridged.sampleVia.join(", ")}` : "";
    return `${edge.source} ⇢ ${edge.target} (Bridged ${edge.bridged.hops} hops${via})`;
  }
  const kind = EDGE_KIND_META[edge.kind]?.label ?? edge.kind;
  const cols = edge.column_lineage?.length ?? 0;
  return cols > 0
    ? `${edge.source} → ${edge.target} (${kind}, ${cols} col${cols > 1 ? "s" : ""})`
    : `${edge.source} → ${edge.target} (${kind})`;
}
