import {
  getNodeDatabase,
  getNodeDisplayMeta,
  getNodeFolderAtDepth,
  getNodeGroup,
  getNodeMaterialization,
  getNodeObjectClass,
  getNodeOwner,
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
    else if (lens === "materialization") key = getNodeMaterialization(n) || "(none)";
    else if (lens === "owner") key = getNodeOwner(n) || "(unowned)";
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

export interface DiagramSubset {
  title: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export type MatrixRowAxis = "schema" | "database" | "domain";

export interface ArchitectureMatrixCell {
  row: string;
  col: string;
  nodes: GraphNode[];
  matBreakdown: Record<string, number>;
  totalBlast: number;
}

export interface ArchitectureMatrixResult {
  rowAxis: MatrixRowAxis;
  rows: string[];
  columns: string[];
  cells: Map<string, ArchitectureMatrixCell>;
  rowTotals: Map<string, number>;
  colTotals: Map<string, number>;
  cellLinks: Map<string, { upstreamCells: Set<string>; downstreamCells: Set<string> }>;
  totalNodes: number;
}

function matrixRowKey(n: GraphNode, axis: MatrixRowAxis): string {
  if (axis === "database") return n.database || "Unassigned";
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
): ArchitectureMatrixResult {
  const rowTotals = new Map<string, number>();
  const colTotals = new Map<string, number>();
  const cells = new Map<string, ArchitectureMatrixCell>();
  const nodeCellKey = new Map<string, string>();
  const rowMinOrder = new Map<string, number>();

  for (const n of visibleNodes) {
    const rKey = matrixRowKey(n, rowAxis);
    const cKey = getNodeObjectClass(n);
    const ord = OBJECT_CLASS_META[cKey]?.order ?? 50;
    const ck = `${rKey}\0${cKey}`;
    nodeCellKey.set(n.id, ck);

    rowTotals.set(rKey, (rowTotals.get(rKey) ?? 0) + 1);
    colTotals.set(cKey, (colTotals.get(cKey) ?? 0) + 1);
    rowMinOrder.set(rKey, Math.min(rowMinOrder.get(rKey) ?? 99, ord));

    let cell = cells.get(ck);
    if (!cell) {
      cell = { row: rKey, col: cKey, nodes: [], matBreakdown: Object.create(null), totalBlast: 0 };
      cells.set(ck, cell);
    }
    cell.nodes.push(n);
    const mat = getNodeMaterialization(n) || "other";
    cell.matBreakdown[mat] = (cell.matBreakdown[mat] ?? 0) + 1;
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
    const oa = OBJECT_CLASS_META[a]?.order ?? 50;
    const ob = OBJECT_CLASS_META[b]?.order ?? 50;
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
  if (axis === "database") return n.database || "Unassigned";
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
  // Storage types like TABLE and VIEW have a display order, not an architectural
  // contract. Only compare inferred dbt layers or explicitly assigned layers.
  const layers = new Set(["source", "staging", "raw_vault", "business_vault", "intermediate",
    "dimension", "fact", "mart", "semantic", "metric", "exposure"]);
  const hasMidVaultLayers = fullGraph.nodes.some(n => ["raw_vault", "business_vault", "intermediate"].includes(getNodeObjectClass(n)));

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
    maxWeight = Math.max(maxWeight, pair.count);
    if (sb !== tb) totalCrossEdges++;

    // Architectural layer check (dbt / layered warehouses)
    if (sn.type !== "dbt_seed" && sn.type !== "dbt_snapshot") {
      const sCls = getNodeObjectClass(sn);
      const tCls = getNodeObjectClass(tn);
      const sOrd = OBJECT_CLASS_META[sCls]?.order ?? 50;
      const tOrd = OBJECT_CLASS_META[tCls]?.order ?? 50;

      if (layers.has(sCls) && layers.has(tCls)) {
        if (sOrd <= 3 && tOrd >= 8 && (hasMidVaultLayers || sOrd === 0)) {
          const vk = `skip\0${sn.id}\0${tn.id}`;
          if (!seenViolKeys.has(vk)) {
            seenViolKeys.add(vk);
            violations.push({
              id: vk,
              kind: "layer_skip",
              severity: "high",
              title: `${sn.label} → ${tn.label}`,
              detail: `${OBJECT_CLASS_META[tCls]?.label ?? tCls} reads ${OBJECT_CLASS_META[sCls]?.label ?? sCls} (${sb} → ${tb})`,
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
              title: `${sn.label} → ${tn.label}`,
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

  // Reciprocal links between groups do not imply a cycle between objects.
  // Scan only populated cells, even for an extremely sparse warehouse.
  const cycles: SchemaCouplingResult["cycles"] = [];
  const bucketOrder = new Map(buckets.map((bucket, index) => [bucket, index]));
  for (const ab of matrix.values()) {
    const {sourceBucket:a, targetBucket:b} = ab;
    if (bucketOrder.get(a)! >= bucketOrder.get(b)!) continue;
    const ba = matrix.get(b + "\0" + a);
    if (!ba) continue;
    cycles.push({ a, b, abCount: ab.count, baCount: ba.count });
    const edge = ab.edges[0];
    violations.push({
      id: "cyc\0" + a + "\0" + b,
      kind: "schema_cycle",
      severity: "high",
      title: a + " ↔ " + b,
      detail: ab.count + " from " + a + " to " + b + " and " + ba.count + " in reverse",
      sourceId: edge.source,
      targetId: edge.target,
      sourceBucket: a,
      targetBucket: b,
    });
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
