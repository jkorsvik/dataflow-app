import { EDGE_KIND_META, NODE_TYPE_META, TRANSFORM_COLORS } from "../lib/graphUtils";
import type {
  ColumnTraceResult,
  GraphEdge,
  PathsBetweenResult,
} from "../types/graph";
import { BASE_CARD_HEIGHT, type LayoutEdge, type LayoutGroup, type LayoutNode, type LayoutResult } from "./layout";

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
}

export type HitTarget =
  | { kind: "column"; nodeId: string; columnName: string }
  | { kind: "node_expand"; nodeId: string }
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
      bg: "#0a0c10",
      dot: "#1e2433",
      groupFill: "rgba(21, 27, 39, 0.55)",
      groupBorder: "#273145",
      groupHeaderBg: "#171d2a",
      cardBg: "#11151d",
      cardElevated: "#171c26",
      cardBorder: "#252e40",
      divider: "#1f2636",
      text: "#f1f5f9",
      textMuted: "#94a3b8",
      textSubtle: "#64748b",
      rowHover: "rgba(56, 189, 248, 0.10)",
      pillBg: "#1c2331",
      shadow: "rgba(0, 0, 0, 0.45)",
    };
  }
  return {
    bg: "#f6f7f9",
    dot: "#d8dee9",
    groupFill: "rgba(255, 255, 255, 0.72)",
    groupBorder: "#d2d9e5",
    groupHeaderBg: "#eef2f7",
    cardBg: "#ffffff",
    cardElevated: "#f8fafc",
    cardBorder: "#dbe1ec",
    divider: "#e9edf4",
    text: "#0f172a",
    textMuted: "#475569",
    textSubtle: "#64748b",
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

function drawArrowhead(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  cpx: number,
  cpy: number,
  size = 7,
): void {
  const angle = Math.atan2(y - cpy, x - cpx);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - size * Math.cos(angle - Math.PI / 6), y - size * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(x - size * Math.cos(angle + Math.PI / 6), y - size * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
}

export function getEdgeEndpoint(
  ln: LayoutNode,
  colName: string,
  side: "source" | "target",
  direction: "LR" | "TB",
): { x: number; y: number } {
  const port = ln.columnPorts.get(colName.toLowerCase());
  if (port && ln.expanded) {
    return {
      x: side === "source" ? ln.x + ln.width : ln.x,
      y: ln.y + port.y,
    };
  }
  if (direction === "LR") {
    return {
      x: side === "source" ? ln.x + ln.width : ln.x,
      y: ln.y + BASE_CARD_HEIGHT / 2,
    };
  }
  return {
    x: ln.x + ln.width / 2,
    y: side === "source" ? ln.y + ln.height : ln.y,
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

    // Zoom-adaptive architectural dot grid
    if (viewport.scale >= 0.35) {
      const step = 28 * viewport.scale;
      const offsetX = ((viewport.x % step) + step) % step;
      const offsetY = ((viewport.y % step) + step) % step;
      ctx.fillStyle = pal.dot;
      const alpha = Math.min(1, (viewport.scale - 0.35) * 1.8);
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
  const anyHighlightActive = traceNodeSet.size > 0 || pathNodeSet.size > 0;

  // 1. Schema Swimlane Containers
  for (const grp of layout.groups) {
    drawGroup(ctx, grp, pal, viewport.scale);
  }

  // 2. Table / Model Structural Edges
  for (const le of layout.edges) {
    const pairKey = `${le.edge.source}\0${le.edge.target}`;
    const isHighlighted =
      (pathEdgeSet.size > 0 && pathEdgeSet.has(pairKey)) ||
      (traceEdgeNodePairs.size > 0 && traceEdgeNodePairs.has(pairKey)) ||
      (state.selectedId !== null &&
        (le.edge.source === state.selectedId || le.edge.target === state.selectedId));
    const isDimmed =
      anyHighlightActive &&
      !(pathEdgeSet.has(pairKey) || traceEdgeNodePairs.has(pairKey));
    const meta = EDGE_KIND_META[le.edge.kind] ?? EDGE_KIND_META.dependency;

    ctx.save();
    ctx.globalAlpha = isDimmed ? 0.16 : isHighlighted ? 0.96 : 0.72;
    ctx.strokeStyle = isHighlighted
      ? pathEdgeSet.has(pairKey)
        ? "#0ea5e9"
        : isDark
          ? "#93c5fd"
          : meta.color
      : meta.color;
    ctx.lineWidth = isHighlighted ? 2.1 : 1.35;
    if (meta.dash.length > 0) ctx.setLineDash(meta.dash);

    ctx.beginPath();
    ctx.moveTo(le.sx, le.sy);
    ctx.bezierCurveTo(le.cp1x, le.cp1y, le.cp2x, le.cp2y, le.tx, le.ty);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.fillStyle = ctx.strokeStyle;
    drawArrowhead(ctx, le.tx, le.ty, le.cp2x, le.cp2y, isHighlighted ? 7.5 : 6.5);

    // Optional column mapping count badge on hovered/selected edge when no active column trace
    const mapCount = le.edge.column_lineage?.length ?? 0;
    if (
      mapCount > 0 &&
      viewport.scale >= 0.7 &&
      !state.columnTrace &&
      state.selectedId &&
      (le.edge.source === state.selectedId || le.edge.target === state.selectedId)
    ) {
      const mx = (le.sx + 3 * le.cp1x + 3 * le.cp2x + le.tx) / 8;
      const my = (le.sy + 3 * le.cp1y + 3 * le.cp2y + le.ty) / 8;
      const lbl = `${mapCount} col${mapCount > 1 ? "s" : ""}`;
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      const tw = ctx.measureText(lbl).width + 10;
      roundRectPath(ctx, mx - tw / 2, my - 9, tw, 18, 9);
      ctx.fillStyle = pal.cardElevated;
      ctx.fill();
      ctx.strokeStyle = meta.color;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = pal.text;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(lbl, mx, my + 0.5);
    }

    ctx.restore();
  }

  // 3. Entity Cards (with 3-tier Semantic Zoom)
  for (const ln of layout.nodes) {
    const id = ln.node.id;
    const isDimmed =
      anyHighlightActive &&
      !(traceNodeSet.has(id) || pathNodeSet.has(id));
    drawNodeCard(
      ctx,
      ln,
      pal,
      isDark,
      viewport.scale,
      state,
      isDimmed,
      traceColSet,
    );
  }

  // 4. Column-Level Bezier Curves (Active Trace OR Expanded ShowColumnEdges)
  if (state.columnTrace && state.columnTrace.edges.length > 0) {
    for (const ce of state.columnTrace.edges) {
      const sNode = layout.nodeMap.get(ce.source);
      const tNode = layout.nodeMap.get(ce.target);
      if (!sNode || !tNode) continue;
      const sp = getEdgeEndpoint(sNode, ce.source_column, "source", layout.direction);
      const tp = getEdgeEndpoint(tNode, ce.target_column, "target", layout.direction);
      drawColumnCurve(ctx, sp.x, sp.y, tp.x, tp.y, ce.transform, pal, true, layout.direction);
    }
  } else if (state.showColumnEdges && viewport.scale >= 0.65) {
    for (const le of layout.edges) {
      if (!le.sourceNode.expanded || !le.targetNode.expanded) continue;
      for (const m of (le.edge.column_lineage ?? []).slice(0, 10)) {
        const sp = getEdgeEndpoint(le.sourceNode, m.source_column, "source", layout.direction);
        const tp = getEdgeEndpoint(le.targetNode, m.target_column, "target", layout.direction);
        drawColumnCurve(ctx, sp.x, sp.y, tp.x, tp.y, m.transform, pal, false, layout.direction);
      }
    }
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

  // Schema Swimlane Title Pill
  const fontSize = scale < 0.32 ? 15 : 11;
  ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
  const titleText = truncateText(ctx, `${grp.name} · ${grp.nodeCount}`, grp.width - 54);
  const labelW = ctx.measureText(titleText).width + 16;
  roundRectPath(ctx, grp.x + 12, grp.y + 7, labelW, 20, 6);
  ctx.fillStyle = pal.groupHeaderBg;
  ctx.fill();
  ctx.strokeStyle = pal.groupBorder;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = pal.textMuted;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(titleText, grp.x + 20, grp.y + 17.5);

  // Collapse / Expand Toggle Button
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
  traceColSet: Set<string>,
): void {
  const { node } = ln;
  const meta = NODE_TYPE_META[node.type] ?? NODE_TYPE_META.unknown;
  const isSelected = state.selectedId === node.id;
  const isHovered = state.hoveredId === node.id;
  const isDropped = state.droppedIds.has(node.id);
  const isCycle = state.highlightCycles && state.cycleIds.has(node.id);
  const isMainDb =
    Boolean(state.mainDb) && (node.database === state.mainDb || node.schema === state.mainDb);

  ctx.save();
  ctx.globalAlpha = isDimmed ? 0.24 : 1;

  // Card Shadow
  if (scale >= 0.45 && !isDimmed) {
    ctx.shadowColor = pal.shadow;
    ctx.shadowBlur = isSelected ? 18 : 10;
    ctx.shadowOffsetY = isSelected ? 4 : 2;
  }

  roundRectPath(ctx, ln.x, ln.y, ln.width, ln.height, 10);
  ctx.fillStyle = isSelected ? pal.cardElevated : pal.cardBg;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;

  // Card Border
  if (isDropped) {
    ctx.setLineDash([5, 3]);
    ctx.strokeStyle = "#ef4444";
    ctx.lineWidth = 2;
  } else if (isSelected) {
    ctx.strokeStyle = "#0ea5e9";
    ctx.lineWidth = 2.2;
  } else if (isCycle) {
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 2;
  } else if (isHovered) {
    ctx.strokeStyle = meta.accent;
    ctx.lineWidth = 1.6;
  } else {
    ctx.strokeStyle = pal.cardBorder;
    ctx.lineWidth = 1.1;
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // Left 3.5px jewel accent bar (clipped cleanly inside card)
  ctx.save();
  roundRectPath(ctx, ln.x, ln.y, ln.width, ln.height, 10);
  ctx.clip();
  ctx.fillStyle = isDropped ? "#ef4444" : meta.accent;
  ctx.fillRect(ln.x, ln.y, 4, ln.height);
  ctx.restore();

  // Tier 1: Macro Architectural Block (< 0.32)
  if (scale < 0.32) {
    ctx.fillStyle = meta.accent;
    ctx.globalAlpha = (isDimmed ? 0.24 : 1) * 0.14;
    roundRectPath(ctx, ln.x + 4, ln.y, ln.width - 4, ln.height, 8);
    ctx.fill();
    ctx.globalAlpha = isDimmed ? 0.24 : 1;

    ctx.font = "700 17px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
    ctx.fillStyle = pal.text;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(truncateText(ctx, node.label, ln.width - 28), ln.x + 14, ln.y + ln.height / 2);
    ctx.restore();
    return;
  }

  // Tier 2 & 3 Header
  // Type badge pill
  const badgeText = ln.isGroupNode ? "SCHEMA" : meta.short;
  ctx.font = "700 9.5px ui-monospace, SFMono-Regular, Menlo, monospace";
  const badgeW = ctx.measureText(badgeText).width + 12;
  roundRectPath(ctx, ln.x + 12, ln.y + 9, badgeW, 17, 5);
  ctx.fillStyle = isDark ? meta.tintDark : meta.tintLight;
  ctx.fill();
  ctx.fillStyle = isDark ? meta.accent : "#0f172a";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(badgeText, ln.x + 18, ln.y + 18);

  // Top-right badge (member count for super-node, or columns count + chevron, or Main/Drop flag)
  const colCount = node.columns?.length ?? 0;
  if (ln.isGroupNode) {
    const lbl = `${ln.memberCount} objs +`;
    ctx.font = "600 10px ui-monospace, monospace";
    const w = ctx.measureText(lbl).width + 12;
    roundRectPath(ctx, ln.x + ln.width - w - 10, ln.y + 9, w, 17, 5);
    ctx.fillStyle = pal.pillBg;
    ctx.fill();
    ctx.fillStyle = pal.textMuted;
    ctx.textAlign = "right";
    ctx.fillText(lbl, ln.x + ln.width - 16, ln.y + 18);
  } else if (colCount > 0) {
    const chev = ln.expanded ? "▴" : "▾";
    const lbl = `${colCount} col${colCount > 1 ? "s" : ""} ${chev}`;
    ctx.font = "600 9.5px ui-monospace, monospace";
    const w = ctx.measureText(lbl).width + 12;
    roundRectPath(ctx, ln.x + ln.width - w - 10, ln.y + 9, w, 17, 5);
    ctx.fillStyle = ln.expanded ? (isDark ? meta.tintDark : meta.tintLight) : pal.pillBg;
    ctx.fill();
    ctx.fillStyle = ln.expanded ? (isDark ? meta.accent : "#0f172a") : pal.textMuted;
    ctx.textAlign = "right";
    ctx.fillText(lbl, ln.x + ln.width - 16, ln.y + 18);
  } else if (isDropped || isMainDb) {
    const tag = isDropped ? "DROP" : "MAIN";
    ctx.font = "700 9px ui-monospace, monospace";
    const w = ctx.measureText(tag).width + 10;
    roundRectPath(ctx, ln.x + ln.width - w - 10, ln.y + 9, w, 17, 5);
    ctx.fillStyle = isDropped ? "rgba(239, 68, 68, 0.16)" : "rgba(16, 185, 129, 0.16)";
    ctx.fill();
    ctx.fillStyle = isDropped ? "#ef4444" : "#10b981";
    ctx.textAlign = "right";
    ctx.fillText(tag, ln.x + ln.width - 15, ln.y + 18);
  }

  // Node Title
  ctx.font = "600 13px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
  ctx.fillStyle = pal.text;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(truncateText(ctx, node.label, ln.width - 24), ln.x + 12, ln.y + 40);

  // Subtitle + Degrees Footer
  const sub =
    ln.isGroupNode
      ? "Click to expand swimlane"
      : ln.schemaGroup || node.folder || (node.type === "cte" ? "Inline CTE" : node.full_name);
  ctx.font = "500 10.5px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
  ctx.fillStyle = pal.textSubtle;
  const degStr = `${ln.inDegree}→${ln.outDegree}`;
  ctx.fillText(truncateText(ctx, sub, ln.width - 62), ln.x + 12, ln.y + 59);
  ctx.textAlign = "right";
  ctx.font = "600 10px ui-monospace, SFMono-Regular, monospace";
  ctx.fillText(degStr, ln.x + ln.width - 11, ln.y + 59);

  // Expanded Columns List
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

      // Data type right side
      const dtText = col.data_type ? col.data_type.slice(0, 12) : "";
      let dtWidth = 0;
      if (dtText) {
        ctx.font = "500 9.5px ui-monospace, SFMono-Regular, monospace";
        dtWidth = ctx.measureText(dtText).width + 8;
        ctx.fillStyle = pal.textSubtle;
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        ctx.fillText(dtText, ln.x + ln.width - 10, ry + port.rowHeight / 2 + 0.5);
      }

      ctx.font = `${isColTraced ? "600" : "500"} 11px ui-monospace, SFMono-Regular, Menlo, monospace`;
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

function drawColumnCurve(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  transform: string,
  pal: ThemePalette,
  strong: boolean,
  direction: "LR" | "TB",
): void {
  const color = TRANSFORM_COLORS[transform] ?? TRANSFORM_COLORS.direct;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.globalAlpha = strong ? 0.96 : 0.45;
  ctx.lineWidth = strong ? 2.4 : 1.15;

  let cp1x: number;
  let cp1y: number;
  let cp2x: number;
  let cp2y: number;
  if (direction === "LR") {
    const dx = Math.max(40, Math.abs(tx - sx) * 0.48);
    cp1x = sx + dx;
    cp1y = sy;
    cp2x = tx - dx;
    cp2y = ty;
  } else {
    const dx = Math.max(36, Math.abs(tx - sx) * 0.4);
    cp1x = sx + (tx >= sx ? dx : -dx);
    cp1y = sy;
    cp2x = tx - (tx >= sx ? dx : -dx);
    cp2y = ty;
  }

  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, tx, ty);
  ctx.stroke();

  if (strong) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(sx, sy, 3.2, 0, Math.PI * 2);
    ctx.fill();
    drawArrowhead(ctx, tx, ty, cp2x, cp2y, 7);

    const mx = (sx + 3 * cp1x + 3 * cp2x + tx) / 8;
    const my = (sy + 3 * cp1y + 3 * cp2y + ty) / 8;
    const shortTx =
      transform === "aggregation"
        ? "AGG"
        : transform === "expression"
          ? "EXPR"
          : transform === "join_key"
            ? "KEY"
            : "DIRECT";
    ctx.font = "700 8.5px ui-monospace, monospace";
    const tw = ctx.measureText(shortTx).width + 10;
    roundRectPath(ctx, mx - tw / 2, my - 8, tw, 16, 4);
    ctx.fillStyle = pal.cardElevated;
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(shortTx, mx, my + 0.5);
  }
  ctx.restore();
}

export function hitTest(layout: LayoutResult, worldX: number, worldY: number, scale: number): HitTarget {
  // Check nodes top-most last
  for (let i = layout.nodes.length - 1; i >= 0; i--) {
    const ln = layout.nodes[i];
    if (
      worldX >= ln.x &&
      worldX <= ln.x + ln.width &&
      worldY >= ln.y &&
      worldY <= ln.y + ln.height
    ) {
      // Check expanded column rows
      if (ln.expanded && worldY >= ln.y + BASE_CARD_HEIGHT) {
        for (const col of ln.visibleColumns) {
          const port = ln.columnPorts.get(col.name.toLowerCase());
          if (port && worldY >= ln.y + port.topY && worldY <= ln.y + port.topY + port.rowHeight) {
            return { kind: "column", nodeId: ln.node.id, columnName: col.name };
          }
        }
      }
      // Check header expand/collapse pill
      const colCount = ln.node.columns?.length ?? 0;
      if (
        !ln.isGroupNode &&
        colCount > 0 &&
        scale >= 0.32 &&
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

  // Check schema swimlane header collapse/expand toggle
  for (const grp of layout.groups) {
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

  // Edge midpoint proximity check
  let bestEdge: LayoutEdge | null = null;
  let bestDist = 10;
  for (const le of layout.edges) {
    for (const t of [0.25, 0.5, 0.75]) {
      const omt = 1 - t;
      const px =
        omt * omt * omt * le.sx +
        3 * omt * omt * t * le.cp1x +
        3 * omt * t * t * le.cp2x +
        t * t * t * le.tx;
      const py =
        omt * omt * omt * le.sy +
        3 * omt * omt * t * le.cp1y +
        3 * omt * t * t * le.cp2y +
        t * t * t * le.ty;
      const d = Math.hypot(worldX - px, worldY - py);
      if (d < bestDist) {
        bestDist = d;
        bestEdge = le;
      }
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

  for (const grp of layout.groups) {
    ctx.strokeStyle = pal.groupBorder;
    ctx.lineWidth = 1 / scale;
    ctx.strokeRect(grp.x, grp.y, grp.width, grp.height);
  }
  for (const le of layout.edges) {
    ctx.strokeStyle = isDark ? "rgba(148, 163, 184, 0.3)" : "rgba(100, 116, 139, 0.3)";
    ctx.lineWidth = 1 / scale;
    ctx.beginPath();
    ctx.moveTo(le.sx, le.sy);
    ctx.lineTo(le.tx, le.ty);
    ctx.stroke();
  }
  for (const ln of layout.nodes) {
    const meta = NODE_TYPE_META[ln.node.type] ?? NODE_TYPE_META.unknown;
    ctx.fillStyle = ln.node.id === selectedId ? "#0ea5e9" : meta.accent;
    ctx.fillRect(ln.x, ln.y, ln.width, ln.height);
  }

  // Viewport rectangle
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
  const kind = EDGE_KIND_META[edge.kind]?.label ?? edge.kind;
  const cols = edge.column_lineage?.length ?? 0;
  return cols > 0
    ? `${edge.source} → ${edge.target} (${kind}, ${cols} col${cols > 1 ? "s" : ""})`
    : `${edge.source} → ${edge.target} (${kind})`;
}
