import { EDGE_KIND_META, NODE_TYPE_META, TRANSFORM_COLORS } from "../lib/graphUtils";
import { BASE_CARD_HEIGHT, type LayoutResult } from "./layout";
import {
  getEdgeEndpoint,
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
  const anyActive = traceNodes.size > 0 || pathNodes.size > 0;

  const out: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="background:${pal.bg};font-family:-apple-system,BlinkMacSystemFont,Inter,Segoe UI,sans-serif">`,
    `<defs>`,
  ];

  const allColors = new Set<string>([
    "#0ea5e9",
    "#93c5fd",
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
    out.push(
      `<rect x="${grp.x}" y="${grp.y}" width="${grp.width}" height="${grp.height}" rx="14" fill="${pal.groupFill}" stroke="${pal.groupBorder}" stroke-dasharray="5 4"/>`,
    );
    out.push(
      `<text x="${grp.x + 16}" y="${grp.y + 21}" font-size="11" font-weight="700" fill="${pal.textMuted}">${escXml(`${grp.name} · ${grp.nodeCount}`)}</text>`,
    );
  }

  // Edges
  for (const le of layout.edges) {
    const meta = EDGE_KIND_META[le.edge.kind] ?? EDGE_KIND_META.dependency;
    const pk = `${le.edge.source}\0${le.edge.target}`;
    const dimmed = anyActive && !(pathEdges.has(pk) || traceEdgePairs.has(pk));
    const col = pathEdges.has(pk) ? "#0ea5e9" : meta.color;
    const marker = `url(#arr_${col.replace(/[^a-zA-Z0-9]/g, "")})`;
    const dash = meta.dash.length ? ` stroke-dasharray="${meta.dash.join(" ")}"` : "";
    out.push(
      `<path d="M${le.sx},${le.sy} C${le.cp1x},${le.cp1y} ${le.cp2x},${le.cp2y} ${le.tx},${le.ty}" fill="none" stroke="${col}" stroke-width="${pathEdges.has(pk) ? 2.1 : 1.35}" opacity="${dimmed ? 0.16 : 0.78}"${dash} marker-end="${marker}"/>`,
    );
  }

  // Nodes
  for (const ln of layout.nodes) {
    const { node } = ln;
    const meta = NODE_TYPE_META[node.type] ?? NODE_TYPE_META.unknown;
    const dimmed = anyActive && !(traceNodes.has(node.id) || pathNodes.has(node.id));
    const stroke = state.selectedId === node.id ? "#0ea5e9" : pal.cardBorder;
    out.push(`<g opacity="${dimmed ? 0.24 : 1}">`);
    out.push(
      `<rect x="${ln.x}" y="${ln.y}" width="${ln.width}" height="${ln.height}" rx="10" fill="${pal.cardBg}" stroke="${stroke}" stroke-width="${state.selectedId === node.id ? 2 : 1.1}"/>`,
    );
    out.push(
      `<rect x="${ln.x}" y="${ln.y}" width="4" height="${ln.height}" rx="2" fill="${meta.accent}"/>`,
    );
    out.push(
      `<text x="${ln.x + 12}" y="${ln.y + 21}" font-size="9.5" font-weight="700" font-family="ui-monospace,monospace" fill="${meta.accent}">${escXml(ln.isGroupNode ? "SCHEMA" : meta.short)}</text>`,
    );
    out.push(
      `<text x="${ln.x + 12}" y="${ln.y + 42}" font-size="13" font-weight="600" fill="${pal.text}">${escXml(node.label)}</text>`,
    );
    out.push(
      `<text x="${ln.x + 12}" y="${ln.y + 61}" font-size="10.5" fill="${pal.textSubtle}">${escXml(ln.schemaGroup || node.folder || node.full_name)}</text>`,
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
      else reject(new Error("Canvas PNG encoding failed"));
    }, "image/png");
  });
}
