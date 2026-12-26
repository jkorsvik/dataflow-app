import { resolveNodeLensColor } from "../lib/architectureMetrics";
import {
  EDGE_KIND_META,
  getNodeDisplayMeta,
  getNodeLanguage,
  isPersistentAutoMaterialization,
  isVirtualMaterialization,
  OBJECT_CLASS_META,
  TRANSFORM_COLORS,
} from "../lib/graphUtils";
import { BASE_CARD_HEIGHT, type LayoutEdge, type LayoutResult } from "./layout";
import {
  getEdgeEndpoint,
  getEdgeMidpoint,
  getThemePalette,
  renderCanvasScene,
  type CanvasVisualState,
} from "./renderer";

function escXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function edgeToSvgPath(le: LayoutEdge): string {
  if (le.waypoints && le.waypoints.length > 0 && !le.reversed) {
    const pts = le.waypoints;
    const parts: string[] = [`M${le.sx},${le.sy}`];
    const m0x = (le.sx + pts[0].x) / 2;
    const m0y = (le.sy + pts[0].y) / 2;
    parts.push(`Q${(le.sx + m0x) / 2},${le.sy} ${m0x},${m0y}`);
    for (let i = 0; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) / 2;
      const my = (pts[i].y + pts[i + 1].y) / 2;
      parts.push(`Q${pts[i].x},${pts[i].y} ${mx},${my}`);
    }
    const last = pts[pts.length - 1];
    parts.push(`Q${last.x},${last.y} ${le.tx},${le.ty}`);
    return parts.join(" ");
  }
  return `M${le.sx},${le.sy} C${le.cp1x},${le.cp1y} ${le.cp2x},${le.cp2y} ${le.tx},${le.ty}`;
}

export function exportLayoutToSvg(
  layout: LayoutResult,
  state: CanvasVisualState,
  isDark: boolean,
): string {
  const pal = getThemePalette(isDark);
  const w = Math.ceil(layout.width);
  const h = Math.ceil(layout.height);

  const traceNodes = new Set<string>(state.columnTrace?.nodes.map(([nid]) => nid) ?? []);
  const traceCols = new Set<string>(
    state.columnTrace?.nodes.map(([nid, c]) => `${nid}\0${c.toLowerCase()}`) ?? [],
  );
  const pathNodes = new Set<string>(state.pathTrace?.node_ids ?? []);
  const pathEdges = new Set<string>(
    (state.pathTrace?.edges ?? []).map((e) => `${e.source}\0${e.target}`),
  );
  const traceEdgePairs = new Set<string>(
    (state.columnTrace?.edges ?? []).map((e) => `${e.source}\0${e.target}`),
  );
  const selId = state.selectedId;
  const upIds = state.upstreamIds;
  const downIds = state.downstreamIds;
  const hasSelectionLineage = selId !== null && (upIds !== undefined || downIds !== undefined);
  const anyTraceOrPath = traceNodes.size > 0 || pathNodes.size > 0;
  const anyActive = anyTraceOrPath || hasSelectionLineage;

  const out: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="background:${pal.bg};font-family:-apple-system,BlinkMacSystemFont,Inter,Segoe UI,sans-serif">`,
    `<defs>`,
  ];

  const allColors = new Set<string>([
    "#0ea5e9",
    "#06b6d4",
    "#f59e0b",
    "#93c5fd",
    "#38bdf8",
    "#7c3aed",
    "#a78bfa",
    ...Object.values(EDGE_KIND_META).map((m) => m.color),
    ...Object.values(TRANSFORM_COLORS),
  ]);
  for (const col of allColors) {
    const id = `arr_${col.replace(/[^a-zA-Z0-9]/g, "")}`;
    out.push(
      `<marker id="${id}" markerWidth="8" markerHeight="8" refX="7" refY="3.5" orient="auto"><path d="M0,0 L7,3.5 L0,7 Z" fill="${col}"/></marker>`,
    );
  }
  out.push(`</defs>`);
  out.push(`<rect width="${w}" height="${h}" fill="${pal.bg}"/>`);

  // Groups
  for (const grp of layout.groups) {
    if (grp.collapsed) continue;
    const label = OBJECT_CLASS_META[grp.name]?.label ?? grp.name;
    out.push(
      `<rect x="${grp.x}" y="${grp.y}" width="${grp.width}" height="${grp.height}" rx="14" fill="${pal.groupFill}" stroke="${pal.groupBorder}" stroke-dasharray="5 4"/>`,
    );
    out.push(
      `<text x="${grp.x + 16}" y="${grp.y + 21}" font-size="11" font-weight="700" fill="${pal.textMuted}">${escXml(`${label} · ${grp.nodeCount}`)}</text>`,
    );
  }

  // Edges
  const totalE = layout.edges.length;
  const baseOpacity = totalE > 300 ? 0.28 : totalE > 120 ? 0.42 : 0.72;
  for (const le of layout.edges) {
    const meta = EDGE_KIND_META[le.edge.kind] ?? EDGE_KIND_META.dependency;
    const pk = `${le.edge.source}\0${le.edge.target}`;
    const weight = le.weight ?? 1;
    const isBridged = !!le.edge.bridged;
    const inPath = pathEdges.has(pk);
    const inTrace = traceEdgePairs.has(pk);
    const isUpEdge =
      hasSelectionLineage &&
      (le.edge.target === selId || !!upIds?.has(le.edge.target)) &&
      !!upIds?.has(le.edge.source);
    const isDownEdge =
      hasSelectionLineage &&
      (le.edge.source === selId || !!downIds?.has(le.edge.source)) &&
      !!downIds?.has(le.edge.target);
    const highlighted = inPath || inTrace || isUpEdge || isDownEdge;
    const dimmed = anyActive && !highlighted;
    const col = inPath
      ? "#0ea5e9"
      : inTrace
        ? "#38bdf8"
        : isUpEdge
          ? "#06b6d4"
          : isDownEdge
            ? "#f59e0b"
            : isBridged
              ? isDark
                ? "#a78bfa"
                : "#7c3aed"
              : meta.color;
    const sw =
      weight > 1
        ? Math.min(7, 1.8 + Math.log2(weight) * 1.4)
        : highlighted || isBridged
          ? 2
          : 1.35;
    const marker = `url(#arr_${col.replace(/[^a-zA-Z0-9]/g, "")})`;
    const dash = isBridged
      ? ` stroke-dasharray="7 5"`
      : meta.dash.length
        ? ` stroke-dasharray="${meta.dash.join(" ")}"`
        : "";
    const dAttr = edgeToSvgPath(le);
    out.push(
      `<path d="${dAttr}" fill="none" stroke="${col}" stroke-width="${sw}" opacity="${dimmed ? 0.08 : highlighted ? 0.94 : isBridged ? 0.84 : baseOpacity}"${dash} marker-end="${marker}"/>`,
    );
    if ((weight > 1 || isBridged) && !dimmed) {
      const mid = getEdgeMidpoint(le);
      const pillTxt = weight > 1 ? String(weight) : `⇢ ${le.edge.bridged!.hops}h`;
      const pw = Math.max(24, pillTxt.length * 7 + 10);
      out.push(
        `<rect x="${mid.x - pw / 2}" y="${mid.y - 9}" width="${pw}" height="18" rx="9" fill="${pal.cardElevated}" stroke="${col}" stroke-width="1.1"/>`,
      );
      out.push(
        `<text x="${mid.x}" y="${mid.y + 3.5}" text-anchor="middle" font-size="10" font-weight="700" font-family="ui-monospace,monospace" fill="${pal.text}">${escXml(pillTxt)}</text>`,
      );
    }
  }

  // Nodes
  for (const ln of layout.nodes) {
    const { node } = ln;
    const { classMeta, materialization, matMeta } = getNodeDisplayMeta(node);
    const isVirtual = !ln.isCluster && isVirtualMaterialization(materialization);
    const isPersistentAuto = !ln.isCluster && isPersistentAutoMaterialization(materialization);
    const isPython = !ln.isCluster && getNodeLanguage(node) === "python";
    const lens = state.colorLens;
    const accent =
      ln.isCluster && (!lens || lens === "layer" || lens === "materialization")
        ? (ln.clusterAccent ?? classMeta.accent)
        : lens && lens !== "layer"
          ? resolveNodeLensColor(node, lens, state.blastRadiusMap, state.maxBlastRadius)
          : (ln.clusterAccent ?? classMeta.accent);
    const isSel = selId === node.id;
    const isUp = !isSel && !!upIds?.has(node.id);
    const isDown = !isSel && !!downIds?.has(node.id);
    const isBoundary = !!state.boundaryIds?.has(node.id);
    const active = anyTraceOrPath
      ? traceNodes.has(node.id) || pathNodes.has(node.id)
      : !hasSelectionLineage || isSel || isUp || isDown;
    const dimmed = anyActive && !active;
    const stroke = isSel
      ? "#0ea5e9"
      : isUp
        ? "#06b6d4"
        : isDown
          ? "#f59e0b"
          : isBoundary
            ? accent
            : isVirtual
              ? (matMeta?.accent ?? pal.cardBorder)
              : pal.cardBorder;
    out.push(`<g opacity="${dimmed ? 0.2 : isBoundary ? 0.68 : 1}">`);
    if (ln.isCluster) {
      out.push(
        `<rect x="${ln.x + 5}" y="${ln.y + 5}" width="${ln.width}" height="${ln.height}" rx="11" fill="${pal.pillBg}" stroke="${pal.cardBorder}" stroke-width="1"/>`,
      );
    }
    const stubDash = (isBoundary || isVirtual) && !isSel ? ` stroke-dasharray="4 3"` : "";
    out.push(
      `<rect x="${ln.x}" y="${ln.y}" width="${ln.width}" height="${ln.height}" rx="10" fill="${pal.cardBg}" stroke="${stroke}" stroke-width="${isSel ? 2.2 : isBoundary ? 1.4 : isVirtual ? 1.25 : 1.1}"${stubDash}/>`,
    );
    out.push(
      `<rect x="${ln.x}" y="${ln.y}" width="${ln.isCluster ? 5 : 4}" height="${ln.height}" rx="2" fill="${accent}"/>`,
    );
    if (isPersistentAuto) {
      out.push(
        `<rect x="${ln.x + 6}" y="${ln.y}" width="1.5" height="${ln.height}" fill="${matMeta?.accent ?? accent}" opacity="0.72"/>`,
      );
    }
    const pySuffix = isPython ? " · PY" : "";
    const badgeLbl = ln.isCluster
      ? `CLUSTER · ${ln.clusterCount ?? ln.memberCount}`
      : isBoundary
        ? `${classMeta.short} · STUB`
        : matMeta && matMeta.short !== classMeta.short
          ? `${classMeta.short} · ${matMeta.short}${pySuffix}`
          : `${classMeta.short}${pySuffix}`;
    out.push(
      `<text x="${ln.x + 12}" y="${ln.y + 21}" font-size="9.5" font-weight="700" font-family="ui-monospace,monospace" fill="${accent}">${escXml(badgeLbl)}</text>`,
    );
    out.push(
      `<text x="${ln.x + 12}" y="${ln.y + 42}" font-size="13" font-weight="600" fill="${pal.text}">${escXml(node.label)}</text>`,
    );
    const sub = ln.isCluster
      ? ln.clusterSummary || ln.schemaGroup
      : ln.schemaGroup || node.folder || node.full_name;
    out.push(
      `<text x="${ln.x + 12}" y="${ln.y + 62}" font-size="10.5" fill="${pal.textSubtle}">${escXml(sub)}</text>`,
    );
    if (ln.expanded && ln.visibleColumns.length > 0) {
      out.push(
        `<line x1="${ln.x + 4}" y1="${ln.y + BASE_CARD_HEIGHT}" x2="${ln.x + ln.width}" y2="${ln.y + BASE_CARD_HEIGHT}" stroke="${pal.divider}"/>`,
      );
      for (const col of ln.visibleColumns) {
        const port = ln.columnPorts.get(col.name.toLowerCase());
        if (!port) continue;
        const traced = traceCols.has(`${node.id}\0${col.name.toLowerCase()}`);
        out.push(
          `<text x="${ln.x + 14}" y="${ln.y + port.y + 3}" font-size="11" font-family="ui-monospace,monospace" fill="${traced ? "#38bdf8" : pal.text}">${escXml(col.name)}</text>`,
        );
        if (col.data_type) {
          out.push(
            `<text x="${ln.x + ln.width - 10}" y="${ln.y + port.y + 3}" text-anchor="end" font-size="9.5" font-family="ui-monospace,monospace" fill="${pal.textSubtle}">${escXml(col.data_type.slice(0, 14))}</text>`,
          );
        }
      }
    }
    out.push(`</g>`);
  }

  // Active column trace curves
  if (state.columnTrace) {
    for (const ce of state.columnTrace.edges) {
      const sn = layout.nodeMap.get(ce.source);
      const tn = layout.nodeMap.get(ce.target);
      if (!sn || !tn) continue;
      const sp = getEdgeEndpoint(sn, ce.source_column, "source", layout.direction);
      const tp = getEdgeEndpoint(tn, ce.target_column, "target", layout.direction);
      const col = TRANSFORM_COLORS[ce.transform] ?? TRANSFORM_COLORS.direct;
      const dx = Math.max(40, Math.abs(tp.x - sp.x) * 0.48);
      const marker = `url(#arr_${col.replace(/[^a-zA-Z0-9]/g, "")})`;
      out.push(
        `<path d="M${sp.x},${sp.y} C${sp.x + dx},${sp.y} ${tp.x - dx},${tp.y} ${tp.x},${tp.y}" fill="none" stroke="${col}" stroke-width="2.2" marker-end="${marker}"/>`,
      );
    }
  }

  out.push(`</svg>`);
  return out.join("\n");
}

export async function renderLayoutToPngBlob(
  layout: LayoutResult,
  state: CanvasVisualState,
  isDark: boolean,
  scale = 2,
): Promise<Blob> {
  const w = Math.ceil(layout.width);
  const h = Math.ceil(layout.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, w * scale);
  canvas.height = Math.max(1, h * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Unable to acquire 2D canvas context for PNG export");

  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  const pal = getThemePalette(isDark);
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, w, h);

  renderCanvasScene(
    ctx,
    w,
    h,
    layout,
    { x: 0, y: 0, scale: 1 },
    state,
    isDark,
    false,
  );

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Canvas toBlob returned null"));
    }, "image/png");
  });
}
