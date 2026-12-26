import {
  getNodeDatabase,
  getNodeDisplayMeta,
  getNodeFolderAtDepth,
  getNodeGroup,
  getNodeMaterialization,
  getNodeObjectClass,
  getNodeOwner,
  MATERIALIZATION_META,
  nodeSchemaKey,
  OBJECT_CLASS_META,
} from "./graphUtils";
import type {
  ColorLens,
  DataFlowGraph,
  GraphEdge,
  GraphNode,
} from "../types/graph";

const FACET_PALETTE = [
  "#0ea5e9",
  "#8b5cf6",
  "#10b981",
  "#f59e0b",
  "#ec4899",
  "#14b8a6",
  "#6366f1",
  "#f97316",
  "#84cc16",
  "#06b6d4",
  "#e11d48",
  "#a855f7",
];

const LAYERED_ARCH_CLASSES = new Set([
  "source",
  "staging",
  "raw_vault",
  "business_vault",
  "intermediate",
  "dimension",
  "fact",
  "mart",
  "semantic",
  "metric",
  "exposure",
]);

const MAT_COLUMN_ORDER: string[] = [
  "stage",
  "external_table",
  "foreign_table",
  "remote_table",
  "seed",
  "stream",
  "table",
  "transient_table",
  "unlogged_table",
  "iceberg_table",
  "temp_table",
  "base_view",
  "view",
  "secure_view",
  "temp_view",
  "interface_view",
  "ephemeral",
  "incremental",
  "microbatch",
  "snapshot",
  "materialized_table",
  "materialized_view",
  "dynamic_table",
  "streaming_table",
  "summary",
  "function",
  "table_function",
  "macro",
  "procedure",
  "task",
  "analysis",
  "saved_query",
  "other",
];

function matSortOrder(key: string): number {
  const idx = MAT_COLUMN_ORDER.indexOf(key);
  return idx === -1 ? 99 : idx;
}

export function getStableFacetColor(key: string): string {
  const cleaned = key.trim();
  if (!cleaned) return "#64748b";
  let hash = 2166136261;
  for (let i = 0; i < cleaned.length; i++) {
    hash ^= cleaned.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return FACET_PALETTE[(hash >>> 0) % FACET_PALETTE.length];
}

export function getBlastRadiusColor(count: number, maxCount: number): string {
  if (count <= 0) return "#64748b";
  const denom = Math.max(1, maxCount);
  const ratio = count / denom;
  if (ratio <= 0.2) return "#0ea5e9";
  if (ratio <= 0.45) return "#eab308";
  if (ratio <= 0.7) return "#f97316";
  return "#ef4444";
}

export function resolveNodeLensColor(
  node: GraphNode,
  lens: ColorLens,
  blastMap?: Map<string, number>,
  maxBlast = 1,
): string {
  switch (lens) {
    case "schema":
      return getStableFacetColor(nodeSchemaKey(node) || node.database || node.schema);
    case "database":
      return getStableFacetColor(getNodeDatabase(node));
    case "materialization":
      return getNodeDisplayMeta(node).matMeta?.accent ?? "#94a3b8";
    case "owner":
      return getStableFacetColor(getNodeOwner(node));
    case "blast_radius":
      return getBlastRadiusColor(blastMap?.get(node.id) ?? 0, maxBlast);
    case "layer":
    default:
      return getNodeDisplayMeta(node).classMeta.accent;
  }
}

export interface LegendEntry {
  label: string;
  color: string;
  count: number;
}

export function getLensLegendEntries(
  nodes: GraphNode[],
  lens: ColorLens,
  blastMap?: Map<string, number>,
  maxBlast = 1,
): LegendEntry[] {
  if (lens === "blast_radius") {
    const buckets: LegendEntry[] = [
      { label: "Critical (>70%)", color: "#ef4444", count: 0 },
      { label: "High (45-70%)", color: "#f97316", count: 0 },
      { label: "Medium (20-45%)", color: "#eab308", count: 0 },
      { label: "Low (1-20%)", color: "#0ea5e9", count: 0 },
      { label: "Leaf (0 down)", color: "#64748b", count: 0 },
    ];
    const denom = Math.max(1, maxBlast);
    for (const n of nodes) {
      const c = blastMap?.get(n.id) ?? 0;
      const r = c / denom;
      if (c <= 0) buckets[4].count++;
      else if (r <= 0.2) buckets[3].count++;
      else if (r <= 0.45) buckets[2].count++;
      else if (r <= 0.7) buckets[1].count++;
      else buckets[0].count++;
    }
    return buckets.filter((b) => b.count > 0);
  }

  const counts = new Map<string, { color: string; count: number }>();
  for (const n of nodes) {
    let key = "";
    if (lens === "schema") key = nodeSchemaKey(n) || n.database || n.schema || "(none)";
    else if (lens === "database") key = getNodeDatabase(n) || "(none)";
    else if (lens === "materialization") {
      const mat = getNodeMaterialization(n);
      key = mat ? (MATERIALIZATION_META[mat]?.label ?? mat) : "(none)";
    } else if (lens === "owner") key = getNodeOwner(n) || "(unowned)";
    else key = OBJECT_CLASS_META[getNodeObjectClass(n)]?.label ?? getNodeObjectClass(n);

    const color = resolveNodeLensColor(n, lens, blastMap, maxBlast);
    const cur = counts.get(key);
    if (cur) cur.count++;
    else counts.set(key, { color, count: 1 });
  }

  return [...counts.entries()]
    .map(([label, v]) => ({ label, color: v.color, count: v.count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, 10);
}

export type MatrixRowAxis = "schema" | "database" | "domain";
export type MatrixColAxis = "layer" | "materialization";

export interface ArchitectureMatrixCell {
  row: string;
  col: string;
  nodes: GraphNode[];
  matBreakdown: Record<string, number>;
  classBreakdown: Record<string, number>;
  totalBlast: number;
}

export interface ArchitectureMatrixResult {
  rowAxis: MatrixRowAxis;
  colAxis: MatrixColAxis;
  rows: string[];
  columns: string[];
  cells: Map<string, ArchitectureMatrixCell>;
  rowTotals: Map<string, number>;
  colTotals: Map<string, number>;
  cellLinks: Map<string, { upstreamCells: Set<string>; downstreamCells: Set<string> }>;
  totalNodes: number;
}

function matrixRowKey(n: GraphNode, axis: MatrixRowAxis): string {
  if (axis === "database") return getNodeDatabase(n) || "unassigned";
  if (axis === "domain") {
    return getNodeGroup(n) || getNodeFolderAtDepth(n, 1) || nodeSchemaKey(n) || "core";
  }
  return nodeSchemaKey(n) || n.database || n.schema || "unassigned";
}

export function computeArchitectureMatrix(
  _fullGraph: DataFlowGraph,
  visibleNodes: GraphNode[],
  visibleEdges: GraphEdge[],
  rowAxis: MatrixRowAxis,
  blastMap?: Map<string, number>,
  colAxis: MatrixColAxis = "layer",
): ArchitectureMatrixResult {
  const rowTotals = new Map<string, number>();
  const colTotals = new Map<string, number>();
  const cells = new Map<string, ArchitectureMatrixCell>();
  const nodeCellKey = new Map<string, string>();
  const rowMinOrder = new Map<string, number>();

  for (const n of visibleNodes) {
    const rKey = matrixRowKey(n, rowAxis);
    const cls = getNodeObjectClass(n);
    const mat = getNodeMaterialization(n) || "other";
    const cKey = colAxis === "materialization" ? mat : cls;
    const ord = colAxis === "materialization" ? matSortOrder(cKey) : (OBJECT_CLASS_META[cKey]?.order ?? 50);
    const ck = `${rKey}\0${cKey}`;
    nodeCellKey.set(n.id, ck);

    rowTotals.set(rKey, (rowTotals.get(rKey) ?? 0) + 1);
    colTotals.set(cKey, (colTotals.get(cKey) ?? 0) + 1);
    rowMinOrder.set(rKey, Math.min(rowMinOrder.get(rKey) ?? 99, ord));

    let cell = cells.get(ck);
    if (!cell) {
      cell = {
        row: rKey,
        col: cKey,
        nodes: [],
        matBreakdown: {},
        classBreakdown: {},
        totalBlast: 0,
      };
      cells.set(ck, cell);
    }
    cell.nodes.push(n);
    cell.matBreakdown[mat] = (cell.matBreakdown[mat] ?? 0) + 1;
    cell.classBreakdown[cls] = (cell.classBreakdown[cls] ?? 0) + 1;
    cell.totalBlast += blastMap?.get(n.id) ?? 0;
  }

  for (const cell of cells.values()) {
    cell.nodes.sort((a, b) => a.label.localeCompare(b.label));
  }

  const rows = [...rowTotals.keys()].sort((a, b) => {
    const oa = rowMinOrder.get(a) ?? 50;
    const ob = rowMinOrder.get(b) ?? 50;
    return oa - ob || a.localeCompare(b);
  });

  const columns = [...colTotals.keys()].sort((a, b) => {
    const oa = colAxis === "materialization" ? matSortOrder(a) : (OBJECT_CLASS_META[a]?.order ?? 50);
    const ob = colAxis === "materialization" ? matSortOrder(b) : (OBJECT_CLASS_META[b]?.order ?? 50);
    return oa - ob || a.localeCompare(b);
  });

  const cellLinks = new Map<string, { upstreamCells: Set<string>; downstreamCells: Set<string> }>();
  const ensureLink = (ck: string) => {
    let entry = cellLinks.get(ck);
    if (!entry) {
      entry = { upstreamCells: new Set(), downstreamCells: new Set() };
      cellLinks.set(ck, entry);
    }
    return entry;
  };

  for (const e of visibleEdges) {
    if (e.source === e.target) continue;
    const sk = nodeCellKey.get(e.source);
    const tk = nodeCellKey.get(e.target);
    if (!sk || !tk || sk === tk) continue;
    ensureLink(sk).downstreamCells.add(tk);
    ensureLink(tk).upstreamCells.add(sk);
  }

  return {
    rowAxis,
    colAxis,
    rows,
    columns,
    cells,
    rowTotals,
    colTotals,
    cellLinks,
    totalNodes: visibleNodes.length,
  };
}

export type CouplingAxis = "schema" | "database" | "layer";

export interface CouplingEdgePair {
  sourceBucket: string;
  targetBucket: string;
  count: number;
  edges: GraphEdge[];
}

export interface ArchitectureViolation {
  id: string;
  kind: "layer_skip" | "backward_flow" | "schema_cycle";
  severity: "high" | "medium";
  title: string;
  detail: string;
  sourceId: string;
  targetId: string;
  sourceBucket: string;
  targetBucket: string;
}

export interface SchemaCouplingResult {
  axis: CouplingAxis;
  buckets: string[];
  bucketCounts: Map<string, number>;
  matrix: Map<string, CouplingEdgePair>;
  maxWeight: number;
  totalCrossEdges: number;
  cycles: { a: string; b: string; abCount: number; baCount: number }[];
  violations: ArchitectureViolation[];
  topHubs: { node: GraphNode; blastCount: number }[];
}

function couplingBucketKey(n: GraphNode, axis: CouplingAxis): string {
  if (axis === "database") return getNodeDatabase(n) || "default";
  if (axis === "layer") return getNodeObjectClass(n);
  return nodeSchemaKey(n) || n.database || n.schema || "default";
}

export function computeSchemaCoupling(
  fullGraph: DataFlowGraph,
  visibleNodes: GraphNode[],
  visibleEdges: GraphEdge[],
  axis: CouplingAxis,
  blastMap?: Map<string, number>,
): SchemaCouplingResult {
  const nodeMap = new Map<string, GraphNode>(visibleNodes.map((n) => [n.id, n]));
  const bucketCounts = new Map<string, number>();
  const bucketMinOrder = new Map<string, number>();
  const hasMidVaultLayers = fullGraph.nodes.some((n) => {
    const cls = getNodeObjectClass(n);
    if (!LAYERED_ARCH_CLASSES.has(cls)) return false;
    const ord = OBJECT_CLASS_META[cls]?.order ?? 50;
    return ord >= 4 && ord <= 6;
  });

  for (const n of visibleNodes) {
    const bk = couplingBucketKey(n, axis);
    const ord = OBJECT_CLASS_META[getNodeObjectClass(n)]?.order ?? 50;
    bucketCounts.set(bk, (bucketCounts.get(bk) ?? 0) + 1);
    bucketMinOrder.set(bk, Math.min(bucketMinOrder.get(bk) ?? 99, ord));
  }

  const buckets = [...bucketCounts.keys()].sort((a, b) => {
    const oa = bucketMinOrder.get(a) ?? 50;
    const ob = bucketMinOrder.get(b) ?? 50;
    return oa - ob || a.localeCompare(b);
  });

  const matrix = new Map<string, CouplingEdgePair>();
  let maxWeight = 0;
  let totalCrossEdges = 0;
  const violations: ArchitectureViolation[] = [];
  const seenViolKeys = new Set<string>();

  for (const e of visibleEdges) {
    if (e.source === e.target || e.bridged) continue;
    const sn = nodeMap.get(e.source);
    const tn = nodeMap.get(e.target);
    if (!sn || !tn) continue;
    const sb = couplingBucketKey(sn, axis);
    const tb = couplingBucketKey(tn, axis);
    const pk = `${sb}\0${tb}`;
    let pair = matrix.get(pk);
    if (!pair) {
      pair = { sourceBucket: sb, targetBucket: tb, count: 0, edges: [] };
      matrix.set(pk, pair);
    }
    pair.count++;
    pair.edges.push(e);
    if (sb !== tb) {
      totalCrossEdges++;
      maxWeight = Math.max(maxWeight, pair.count);
    }

    // Architectural layer check ONLY when both endpoints belong to layered dbt/warehouse classes
    if (
      sn.type !== "dbt_seed" &&
      sn.type !== "dbt_snapshot" &&
      tn.type !== "dbt_seed" &&
      tn.type !== "dbt_snapshot"
    ) {
      const sCls = getNodeObjectClass(sn);
      const tCls = getNodeObjectClass(tn);
      if (LAYERED_ARCH_CLASSES.has(sCls) && LAYERED_ARCH_CLASSES.has(tCls)) {
        const sOrd = OBJECT_CLASS_META[sCls]?.order ?? 50;
        const tOrd = OBJECT_CLASS_META[tCls]?.order ?? 50;

        if (sOrd <= 3 && tOrd >= 8 && (hasMidVaultLayers || sOrd === 0)) {
          const vk = `skip\0${sn.id}\0${tn.id}`;
          if (!seenViolKeys.has(vk)) {
            seenViolKeys.add(vk);
            violations.push({
              id: vk,
              kind: "layer_skip",
              severity: "high",
              title: `${tn.label} skips directly to ${sn.label}`,
              detail: `${OBJECT_CLASS_META[tCls]?.label ?? tCls} reads ${OBJECT_CLASS_META[sCls]?.label ?? sCls} (${sb} -> ${tb})`,
              sourceId: sn.id,
              targetId: tn.id,
              sourceBucket: sb,
              targetBucket: tb,
            });
          }
        } else if (tOrd < sOrd) {
          const vk = `back\0${sn.id}\0${tn.id}`;
          if (!seenViolKeys.has(vk)) {
            seenViolKeys.add(vk);
            violations.push({
              id: vk,
              kind: "backward_flow",
              severity: "medium",
              title: `Backward layer dependency: ${sn.label} → ${tn.label}`,
              detail: `${OBJECT_CLASS_META[sCls]?.label ?? sCls} feeds earlier layer ${OBJECT_CLASS_META[tCls]?.label ?? tCls}`,
              sourceId: sn.id,
              targetId: tn.id,
              sourceBucket: sb,
              targetBucket: tb,
            });
          }
        }
      }
    }
  }

  // Cross-bucket cycles
  const cycles: { a: string; b: string; abCount: number; baCount: number }[] = [];
  for (let i = 0; i < buckets.length; i++) {
    for (let j = i + 1; j < buckets.length; j++) {
      const a = buckets[i];
      const b = buckets[j];
      const ab = matrix.get(`${a}\0${b}`);
      const ba = matrix.get(`${b}\0${a}`);
      if (ab && ba && ab.count > 0 && ba.count > 0) {
        cycles.push({ a, b, abCount: ab.count, baCount: ba.count });
        const sampleEdge = ab.edges[0];
        const vk = `cyc\0${a}\0${b}`;
        if (!seenViolKeys.has(vk)) {
          seenViolKeys.add(vk);
          violations.push({
            id: vk,
            kind: "schema_cycle",
            severity: "high",
            title: `Bidirectional coupling: ${a} ↔ ${b}`,
            detail: `${ab.count} edge(s) ${a}→${b} and ${ba.count} edge(s) ${b}→${a}`,
            sourceId: sampleEdge.source,
            targetId: sampleEdge.target,
            sourceBucket: a,
            targetBucket: b,
          });
        }
      }
    }
  }

  violations.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === "high" ? -1 : 1;
    return a.title.localeCompare(b.title);
  });

  const topHubs = visibleNodes
    .map((node) => ({ node, blastCount: blastMap?.get(node.id) ?? 0 }))
    .filter((x) => x.blastCount > 0)
    .sort((a, b) => b.blastCount - a.blastCount || a.node.label.localeCompare(b.node.label))
    .slice(0, 15);

  return {
    axis,
    buckets,
    bucketCounts,
    matrix,
    maxWeight,
    totalCrossEdges,
    cycles,
    violations,
    topHubs,
  };
}
