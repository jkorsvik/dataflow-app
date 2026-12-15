import { evaluateSelector, type SelectorResult } from "./selectors";
import type {
  ColumnLineageEdge,
  ColumnTraceResult,
  DataFlowGraph,
  Dialect,
  DrillScopeItem,
  EdgeKind,
  EditState,
  FilterState,
  FocusDepth,
  FolderDepth,
  GraphEdge,
  GraphNode,
  GraphStats,
  GroupByMode,
  LayoutDirection,
  NodeType,
  PathsBetweenResult,
} from "../types/graph";

export interface NodeTypeMeta {
  label: string;
  short: string;
  accent: string;
  tintDark: string;
  tintLight: string;
}

export const NODE_TYPE_META: Record<NodeType, NodeTypeMeta> = {
  table: {
    label: "Table",
    short: "TBL",
    accent: "#38bdf8",
    tintDark: "rgba(56, 189, 248, 0.14)",
    tintLight: "#e0f2fe",
  },
  view: {
    label: "View",
    short: "VW",
    accent: "#34d399",
    tintDark: "rgba(52, 211, 153, 0.14)",
    tintLight: "#d1fae5",
  },
  materialized_view: {
    label: "Mat View",
    short: "MV",
    accent: "#a78bfa",
    tintDark: "rgba(167, 139, 250, 0.15)",
    tintLight: "#ede9fe",
  },
  cte: {
    label: "CTE",
    short: "CTE",
    accent: "#fbbf24",
    tintDark: "rgba(251, 191, 36, 0.14)",
    tintLight: "#fef3c7",
  },
  datasource: {
    label: "DataSource",
    short: "DS",
    accent: "#2dd4bf",
    tintDark: "rgba(45, 212, 191, 0.14)",
    tintLight: "#ccfbf1",
  },
  wrapper: {
    label: "Wrapper",
    short: "WRP",
    accent: "#22d3ee",
    tintDark: "rgba(34, 211, 238, 0.14)",
    tintLight: "#cffafe",
  },
  base_view: {
    label: "Base View",
    short: "BV",
    accent: "#60a5fa",
    tintDark: "rgba(96, 165, 250, 0.15)",
    tintLight: "#dbeafe",
  },
  dbt_model: {
    label: "dbt Model",
    short: "MDL",
    accent: "#fb923c",
    tintDark: "rgba(251, 146, 60, 0.15)",
    tintLight: "#ffedd5",
  },
  dbt_source: {
    label: "dbt Source",
    short: "SRC",
    accent: "#10b981",
    tintDark: "rgba(16, 185, 129, 0.14)",
    tintLight: "#d1fae5",
  },
  dbt_seed: {
    label: "dbt Seed",
    short: "SED",
    accent: "#a3e635",
    tintDark: "rgba(163, 230, 53, 0.14)",
    tintLight: "#ecfccb",
  },
  dbt_snapshot: {
    label: "dbt Snapshot",
    short: "SNP",
    accent: "#c084fc",
    tintDark: "rgba(192, 132, 252, 0.15)",
    tintLight: "#f3e8ff",
  },
  dbt_exposure: {
    label: "dbt Exposure",
    short: "EXP",
    accent: "#f472b6",
    tintDark: "rgba(244, 114, 182, 0.15)",
    tintLight: "#fce7f3",
  },
  dbt_metric: {
    label: "dbt Metric",
    short: "MET",
    accent: "#facc15",
    tintDark: "rgba(250, 204, 21, 0.14)",
    tintLight: "#fef9c3",
  },
  dbt_semantic_model: {
    label: "Semantic Model",
    short: "SEM",
    accent: "#818cf8",
    tintDark: "rgba(129, 140, 248, 0.15)",
    tintLight: "#e0e7ff",
  },
  external: {
    label: "External",
    short: "EXT",
    accent: "#94a3b8",
    tintDark: "rgba(148, 163, 184, 0.14)",
    tintLight: "#f1f5f9",
  },
  unknown: {
    label: "Unknown",
    short: "?",
    accent: "#64748b",
    tintDark: "rgba(100, 116, 139, 0.14)",
    tintLight: "#f1f5f9",
  },
};

export interface ObjectClassMeta extends NodeTypeMeta {
  key: string;
  order: number;
}

export const OBJECT_CLASS_META: Record<string, ObjectClassMeta> = {
  source: {
    key: "source",
    label: "Source",
    short: "SRC",
    order: 0,
    accent: "#10b981",
    tintDark: "rgba(16, 185, 129, 0.14)",
    tintLight: "#d1fae5",
  },
  seed: {
    key: "seed",
    label: "Seed",
    short: "SED",
    order: 1,
    accent: "#a3e635",
    tintDark: "rgba(163, 230, 53, 0.14)",
    tintLight: "#ecfccb",
  },
  snapshot: {
    key: "snapshot",
    label: "Snapshot",
    short: "SNP",
    order: 2,
    accent: "#c084fc",
    tintDark: "rgba(192, 132, 252, 0.15)",
    tintLight: "#f3e8ff",
  },
  staging: {
    key: "staging",
    label: "Staging",
    short: "STG",
    order: 3,
    accent: "#38bdf8",
    tintDark: "rgba(56, 189, 248, 0.15)",
    tintLight: "#e0f2fe",
  },
  raw_vault: {
    key: "raw_vault",
    label: "Raw Vault",
    short: "RV",
    order: 4,
    accent: "#f59e0b",
    tintDark: "rgba(245, 158, 11, 0.16)",
    tintLight: "#fef3c7",
  },
  business_vault: {
    key: "business_vault",
    label: "Biz Vault",
    short: "BV",
    order: 5,
    accent: "#fb923c",
    tintDark: "rgba(251, 146, 60, 0.16)",
    tintLight: "#ffedd5",
  },
  intermediate: {
    key: "intermediate",
    label: "Intermediate",
    short: "INT",
    order: 6,
    accent: "#22d3ee",
    tintDark: "rgba(34, 211, 238, 0.14)",
    tintLight: "#cffafe",
  },
  dimension: {
    key: "dimension",
    label: "Dimension",
    short: "DIM",
    order: 7,
    accent: "#60a5fa",
    tintDark: "rgba(96, 165, 250, 0.16)",
    tintLight: "#dbeafe",
  },
  fact: {
    key: "fact",
    label: "Fact",
    short: "FCT",
    order: 8,
    accent: "#818cf8",
    tintDark: "rgba(129, 140, 248, 0.16)",
    tintLight: "#e0e7ff",
  },
  mart: {
    key: "mart",
    label: "Data Mart",
    short: "MRT",
    order: 9,
    accent: "#a78bfa",
    tintDark: "rgba(167, 139, 250, 0.16)",
    tintLight: "#ede9fe",
  },
  semantic: {
    key: "semantic",
    label: "Semantic",
    short: "SEM",
    order: 10,
    accent: "#6366f1",
    tintDark: "rgba(99, 102, 241, 0.16)",
    tintLight: "#e0e7ff",
  },
  metric: {
    key: "metric",
    label: "Metric",
    short: "MET",
    order: 11,
    accent: "#facc15",
    tintDark: "rgba(250, 204, 21, 0.15)",
    tintLight: "#fef9c3",
  },
  exposure: {
    key: "exposure",
    label: "Exposure",
    short: "EXP",
    order: 12,
    accent: "#f472b6",
    tintDark: "rgba(244, 114, 182, 0.16)",
    tintLight: "#fce7f3",
  },
  model: {
    key: "model",
    label: "dbt Model",
    short: "MDL",
    order: 13,
    accent: "#fb923c",
    tintDark: "rgba(251, 146, 60, 0.15)",
    tintLight: "#ffedd5",
  },
  datasource: { ...NODE_TYPE_META.datasource, key: "datasource", order: 0 },
  wrapper: { ...NODE_TYPE_META.wrapper, key: "wrapper", order: 1 },
  base_view: { ...NODE_TYPE_META.base_view, key: "base_view", order: 2 },
  table: { ...NODE_TYPE_META.table, key: "table", order: 3 },
  view: { ...NODE_TYPE_META.view, key: "view", order: 5 },
  materialized_view: { ...NODE_TYPE_META.materialized_view, key: "materialized_view", order: 8 },
  cte: { ...NODE_TYPE_META.cte, key: "cte", order: 14 },
  external: { ...NODE_TYPE_META.external, key: "external", order: 15 },
  unknown: { ...NODE_TYPE_META.unknown, key: "unknown", order: 16 },
};

export interface MaterializationMeta {
  key: string;
  label: string;
  short: string;
  accent: string;
}

export const MATERIALIZATION_META: Record<string, MaterializationMeta> = {
  table: { key: "table", label: "Table", short: "TABLE", accent: "#38bdf8" },
  incremental: { key: "incremental", label: "Incremental", short: "INCR", accent: "#a855f7" },
  view: { key: "view", label: "View", short: "VIEW", accent: "#10b981" },
  materialized_view: { key: "materialized_view", label: "Mat View", short: "MV", accent: "#8b5cf6" },
  ephemeral: { key: "ephemeral", label: "Ephemeral", short: "EPHEM", accent: "#94a3b8" },
  dynamic_table: { key: "dynamic_table", label: "Dyn Table", short: "DYN", accent: "#06b6d4" },
  seed: { key: "seed", label: "Seed CSV", short: "SEED", accent: "#84cc16" },
  snapshot: { key: "snapshot", label: "Snapshot", short: "SNAP", accent: "#c084fc" },
};

export interface EdgeKindMeta {
  label: string;
  color: string;
  dash: number[];
}

export const EDGE_KIND_META: Record<EdgeKind, EdgeKindMeta> = {
  dependency: { label: "Dependency", color: "#64748b", dash: [] },
  foreign_key: { label: "Foreign Key", color: "#818cf8", dash: [6, 4] },
  implementation: { label: "Implements", color: "#a855f7", dash: [3, 4] },
  wrapper_source: { label: "Wrapper Source", color: "#2dd4bf", dash: [] },
  association: { label: "Association", color: "#fb7185", dash: [6, 3] },
  dbt_ref: { label: "dbt ref()", color: "#fb923c", dash: [] },
  dbt_source: { label: "dbt source()", color: "#10b981", dash: [] },
  dbt_exposure: { label: "Exposure", color: "#f472b6", dash: [5, 3] },
  description: { label: "Doc Link", color: "#94a3b8", dash: [2, 3] },
};

export const TRANSFORM_COLORS: Record<string, string> = {
  direct: "#38bdf8",
  expression: "#f59e0b",
  aggregation: "#a855f7",
  join_key: "#10b981",
};

function classifyTextTokens(raw: string): string | null {
  const low = raw.trim().toLowerCase();
  if (!low) return null;
  if (low.includes("raw_vault") || low.includes("rawvault")) return "raw_vault";
  if (low.includes("business_vault") || low.includes("businessvault")) return "business_vault";
  for (const tok of low.split(/[/\\._\-\s]+/).filter(Boolean)) {
    if (["raw_vault", "rawvault", "vault", "rv"].includes(tok)) return "raw_vault";
    if (["business_vault", "businessvault", "bv"].includes(tok)) return "business_vault";
    if (["staging", "stage", "bronze", "landing", "raw"].includes(tok)) return "staging";
    if (["intermediate", "int", "silver", "prep", "core"].includes(tok)) return "intermediate";
    if (["dimensions", "dimension", "dim"].includes(tok)) return "dimension";
    if (["facts", "fact", "fct"].includes(tok)) return "fact";
    if (
      [
        "marts",
        "mart",
        "reporting",
        "reports",
        "gold",
        "presentation",
        "consumption",
        "msmt",
        "analytics",
      ].includes(tok)
    ) {
      return "mart";
    }
  }
  return null;
}

function metadataText(node: GraphNode, key: string): string {
  const value = node.metadata?.[key];
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "name" in value && typeof value.name === "string") return value.name;
  return "";
}

export function getNodeMaterialization(node: GraphNode): string {
  const metaMat = metadataText(node, "materialized")
    .trim()
    .toLowerCase();
  if (metaMat) return metaMat;
  if (node.type === "dbt_seed") return "seed";
  if (node.type === "dbt_snapshot") return "snapshot";
  if (node.type === "table" || node.type === "base_view") return "table";
  if (node.type === "view") return "view";
  if (node.type === "materialized_view") return "materialized_view";
  return "";
}

export function getNodeObjectClass(node: GraphNode): string {
  const metaLayer = metadataText(node, "layer")
    .trim()
    .toLowerCase();
  if (metaLayer && Object.prototype.hasOwnProperty.call(OBJECT_CLASS_META, metaLayer)) return metaLayer;

  if (node.type === "dbt_source") return "source";
  if (node.type === "dbt_seed") return "seed";
  if (node.type === "dbt_snapshot") return "snapshot";
  if (node.type === "dbt_semantic_model") return "semantic";
  if (node.type === "dbt_metric") return "metric";
  if (node.type === "dbt_exposure") return "exposure";
  if (node.type === "cte") return "cte";

  if (node.type === "dbt_model") {
    const base = (node.label.split(".").pop() ?? node.label).trim().toLowerCase();
    if (/^(stg_|stage_|base_|src_)/.test(base)) return "staging";
    if (/^(rv_|hub_|lnk_|link_|sat_|h_|l_|s_|eff_sat_|ma_sat_|tlink_)/.test(base)) {
      return "raw_vault";
    }
    if (/^(bv_|pit_|brg_|bridge_)/.test(base)) return "business_vault";
    if (/^(int_|prep_|wrk_|tmp_)/.test(base)) return "intermediate";
    if (base.startsWith("dim_")) return "dimension";
    if (/^(fct_|fact_)/.test(base)) return "fact";
    if (/^(mart_|dm_|rpt_|rep_|obt_|kpi_|aggr_|agg_)/.test(base)) return "mart";
    if (getNodeMaterialization(node) === "ephemeral") return "intermediate";
    for (const candidate of [node.folder, node.schema, ...(node.tags ?? [])]) {
      const hit = classifyTextTokens(candidate);
      if (hit) return hit;
    }
    return "model";
  }

  return node.type in OBJECT_CLASS_META ? node.type : "unknown";
}

export function getNodeDisplayMeta(node: GraphNode): {
  objectClass: string;
  classMeta: ObjectClassMeta;
  materialization: string;
  matMeta: MaterializationMeta | null;
} {
  const objectClass = getNodeObjectClass(node);
  const classMeta =
    OBJECT_CLASS_META[objectClass] ??
    OBJECT_CLASS_META[node.type] ??
    OBJECT_CLASS_META.unknown;
  const materialization = getNodeMaterialization(node);
  const matMeta = materialization
    ? (MATERIALIZATION_META[materialization] ?? {
        key: materialization,
        label: materialization,
        short: materialization.toUpperCase(),
        accent: "#94a3b8",
      })
    : null;
  return { objectClass, classMeta, materialization, matMeta };
}

export function nodeSchemaKey(node: GraphNode): string {
  if (node.type === "cte") return "";
  return [node.database, node.schema].filter(Boolean).join(".");
}

export function getNodeDatabase(node: GraphNode): string {
  if (node.type === "cte") return "";
  return (node.database || node.schema || "").trim();
}

export function getNodeOwner(node: GraphNode): string {
  return metadataText(node, "owner").trim();
}

export function getNodeGroup(node: GraphNode): string {
  return metadataText(node, "group").trim();
}

export function getNodePackage(node: GraphNode): string {
  return metadataText(node, "package").trim();
}

export function getNodeAccess(node: GraphNode): string {
  return metadataText(node, "access").trim().toLowerCase();
}

export function getNodeFolderAtDepth(node: GraphNode, depth: FolderDepth = 0): string {
  if (node.type === "cte") return "";
  const cleaned = node.folder.replace(/^\/+|\/+$/g, "");
  if (cleaned) {
    if (depth === 1 || depth === 2) {
      return cleaned.split("/").slice(0, depth).join("/");
    }
    return cleaned;
  }
  if (node.type === "dbt_source") {
    return metadataText(node, "source_name") || node.schema || "sources";
  }
  if (node.type === "dbt_seed") return "seeds";
  if (node.type === "dbt_snapshot") return "snapshots";
  if (node.type === "dbt_exposure") return "exposures";
  if (node.type === "dbt_metric") return "metrics";
  if (node.type === "dbt_semantic_model") return "semantic_models";
  return "";
}

export function nodeClusterKey(
  node: GraphNode,
  mode: GroupByMode,
  folderDepth: FolderDepth = 0,
): string {
  if (mode === "none" || node.type === "cte") return "";
  if (mode === "database") return getNodeDatabase(node) || "default";
  if (mode === "schema") return nodeSchemaKey(node);
  if (mode === "layer") return getNodeObjectClass(node);
  // mode === "folder"
  const f = getNodeFolderAtDepth(node, folderDepth);
  return f || nodeSchemaKey(node) || "ungrouped";
}

export function computeBlastRadiusMap(graph: DataFlowGraph): Map<string, number> {
  // Count each reachable object once, even on cycles and diamonds. Index the
  // graph once and reuse the queue so large runs don't allocate a set per node.
  const index = new Map(graph.nodes.map((node, i) => [node.id, i]));
  const children: number[][] = graph.nodes.map(() => []);
  for (const edge of graph.edges) {
    const source = index.get(edge.source);
    const target = index.get(edge.target);
    if (source !== undefined && target !== undefined) children[source].push(target);
  }
  const queue = new Uint32Array(index.size);
  const seen = new Uint32Array(index.size);
  const result = new Map<string, number>();
  for (const [id, start] of index) {
    const visit = start + 1;
    seen[start] = visit;
    queue[0] = start;
    let tail = 1;
    for (let head = 0; head < tail; head++) {
      for (const next of children[queue[head]]) {
        if (seen[next] === visit) continue;
        seen[next] = visit;
        queue[tail++] = next;
      }
    }
    result.set(id, tail - 1);
  }
  return result;
}

export function computeBridgedEdges(
  graph: DataFlowGraph,
  allowedIds: Set<string>,
  directEdges: GraphEdge[],
): GraphEdge[] {
  if (allowedIds.size < 2 || allowedIds.size === graph.nodes.length) return [];

  const { down } = buildAdjacency(graph.nodes, graph.edges);
  const labelOf = new Map<string, string>(graph.nodes.map((n) => [n.id, n.label]));
  const directPairs = new Set<string>(directEdges.map((e) => `${e.source}\0${e.target}`));

  const bridged: GraphEdge[] = [];
  const MAX_BRIDGES_PER_SOURCE = 24;
  const MAX_TOTAL_BRIDGES = 600;

  for (const srcId of allowedIds) {
    if (bridged.length >= MAX_TOTAL_BRIDGES) break;
    const directOut = down.get(srcId);
    if (!directOut || directOut.size === 0) continue;

    // BFS ONLY through hidden (!allowed) nodes
    const visitedHidden = new Set<string>();
    const parent = new Map<string, string>();
    const queue: [string, number][] = [];
    const targetPaths = new Map<string, { minHops: number; viaNames: Set<string> }>();

    for (const nxt of directOut) {
      if (!allowedIds.has(nxt) && !visitedHidden.has(nxt)) {
        visitedHidden.add(nxt);
        parent.set(nxt, srcId);
        queue.push([nxt, 1]);
      }
    }

    let qh = 0;
    while (qh < queue.length) {
      const [cur, depth] = queue[qh++];
      const curLabel = labelOf.get(cur) ?? cur;
      for (const nxt of down.get(cur) ?? []) {
        if (nxt === srcId) continue;
        if (allowedIds.has(nxt)) {
          if (directPairs.has(`${srcId}\0${nxt}`)) continue;
          const hops = depth + 1;
          let rec = targetPaths.get(nxt);
          if (!rec) {
            rec = { minHops: hops, viaNames: new Set() };
            targetPaths.set(nxt, rec);
          } else {
            rec.minHops = Math.min(rec.minHops, hops);
          }
          rec.viaNames.add(curLabel);
          // Reconstruct chain intermediate labels for sampleVia
          let trace = cur;
          while (trace && trace !== srcId) {
            rec.viaNames.add(labelOf.get(trace) ?? trace);
            trace = parent.get(trace) ?? "";
          }
        } else if (!visitedHidden.has(nxt)) {
          visitedHidden.add(nxt);
          parent.set(nxt, cur);
          queue.push([nxt, depth + 1]);
        }
      }
    }

    const entries = [...targetPaths.entries()]
      .sort((a, b) => a[1].minHops - b[1].minHops || a[0].localeCompare(b[0]))
      .slice(0, MAX_BRIDGES_PER_SOURCE);

    for (const [tgtId, info] of entries) {
      if (bridged.length >= MAX_TOTAL_BRIDGES) break;
      const sample = [...info.viaNames].slice(0, 3);
      bridged.push({
        source: srcId,
        target: tgtId,
        kind: "dependency",
        bridged: {
          hops: info.minHops,
          viaCount: info.viaNames.size,
          sampleVia: sample,
        },
      });
    }
  }

  return bridged;
}

export function getAdaptiveGraphDefaults(graph: DataFlowGraph): {
  showCtes: boolean;
  groupBy: GroupByMode;
  folderDepth: FolderDepth;
  collapsedGroups: Set<string>;
} {
  if (graph.nodes.length <= 60) {
    return {
      showCtes: true,
      groupBy: "none",
      folderDepth: 0,
      collapsedGroups: new Set(),
    };
  }

  const folders = new Set<string>();
  const layers = new Set<string>();
  const schemas = new Set<string>();
  for (const n of graph.nodes) {
    if (n.type === "cte") continue;
    const f = n.folder.replace(/^\/+|\/+$/g, "");
    if (f) folders.add(f);
    layers.add(getNodeObjectClass(n));
    const s = nodeSchemaKey(n);
    if (s) schemas.add(s);
  }

  let groupBy: GroupByMode;
  if (folders.size >= 3) groupBy = "folder";
  else if (graph.dialect === "dbt" && layers.size >= 3) groupBy = "layer";
  else if (schemas.size >= 2) groupBy = "schema";
  else groupBy = "layer";

  // Prefer a legible overview over dozens of leaf folders. Retain enough
  // buckets to identify distinct areas and allow a drill into each.
  let folderDepth: FolderDepth = 0;
  if (groupBy === "folder" && folders.size > 24) {
    for (const depth of [2, 1] as const) {
      const count = new Set(graph.nodes.map(n => nodeClusterKey(n, "folder", depth)).filter(Boolean)).size;
      if (count < 3 || count >= folders.size) continue;
      folderDepth = depth;
      if (count <= 24) break;
    }
  }
  const collapsedGroups = new Set<string>();
  for (const n of graph.nodes) {
    const key = nodeClusterKey(n, groupBy, folderDepth);
    if (key) collapsedGroups.add(key);
  }

  return {
    showCtes: false,
    groupBy,
    folderDepth,
    collapsedGroups,
  };
}

export function buildAdjacency(
  nodes: Pick<GraphNode, "id">[],
  edges: Pick<GraphEdge, "source" | "target">[],
): { down: Map<string, Set<string>>; up: Map<string, Set<string>> } {
  const valid = new Set(nodes.map((n) => n.id));
  const down = new Map<string, Set<string>>();
  const up = new Map<string, Set<string>>();
  for (const id of valid) {
    down.set(id, new Set());
    up.set(id, new Set());
  }
  for (const e of edges) {
    if (e.source !== e.target && valid.has(e.source) && valid.has(e.target)) {
      down.get(e.source)!.add(e.target);
      up.get(e.target)!.add(e.source);
    }
  }
  return { down, up };
}

export function bfsLineage(
  adj: Map<string, Set<string>>,
  startId: string,
  maxDepth: number | null = null,
): Set<string> {
  const visited = new Set<string>();
  const queue: [string, number][] = [[startId, 0]];
  let head = 0;
  while (head < queue.length) {
    const [cur, depth] = queue[head++];
    if (maxDepth !== null && depth >= maxDepth) continue;
    const neighbors = adj.get(cur);
    if (!neighbors) continue;
    for (const nxt of neighbors) {
      if (nxt !== startId && !visited.has(nxt)) {
        visited.add(nxt);
        queue.push([nxt, depth + 1]);
      }
    }
  }
  return visited;
}

export function getAncestors(
  graph: DataFlowGraph,
  nodeId: string,
  maxDepth: number | null = null,
): Set<string> {
  const { up } = buildAdjacency(graph.nodes, graph.edges);
  return up.has(nodeId) ? bfsLineage(up, nodeId, maxDepth) : new Set();
}

export function getDescendants(
  graph: DataFlowGraph,
  nodeId: string,
  maxDepth: number | null = null,
): Set<string> {
  const { down } = buildAdjacency(graph.nodes, graph.edges);
  return down.has(nodeId) ? bfsLineage(down, nodeId, maxDepth) : new Set();
}

export function pathsBetween(
  graph: DataFlowGraph,
  startId: string,
  endId: string,
): PathsBetweenResult {
  const valid = new Set(graph.nodes.map((n) => n.id));
  if (!valid.has(startId) || !valid.has(endId)) {
    return { node_ids: [], edges: [] };
  }
  if (startId === endId) {
    return { node_ids: [startId], edges: [] };
  }
  const { down, up } = buildAdjacency(graph.nodes, graph.edges);
  const forward = bfsLineage(down, startId, null);
  forward.add(startId);
  if (!forward.has(endId)) {
    return { node_ids: [], edges: [] };
  }
  const backward = bfsLineage(up, endId, null);
  backward.add(endId);
  const onPath = new Set([...forward].filter((id) => backward.has(id)));
  const edges = graph.edges.filter((e) => onPath.has(e.source) && onPath.has(e.target));
  return {
    node_ids: [...onPath].sort(),
    edges,
  };
}

export function columnKey(id: string, name: string): string {
  return JSON.stringify([id, name.toLowerCase()]);
}

export function traceColumnLineage(
  graph: DataFlowGraph,
  nodeId: string,
  columnName: string,
): ColumnTraceResult {
  const names = new Map<string, string>();
  for (const node of graph.nodes) {
    for (const column of node.columns ?? []) names.set(columnKey(node.id, column.name), column.name);
  }
  const canonical = (id: string, name: string) => names.get(columnKey(id, name)) ?? name;
  const origin: [string, string] = [nodeId, canonical(nodeId, columnName.trim() || columnName)];
  const start = columnKey(...origin);
  const nodes = new Map([[start, origin]]);
  const mappings = new Map<string, ColumnLineageEdge>();
  const up = new Map<string, ColumnLineageEdge[]>();
  const down = new Map<string, ColumnLineageEdge[]>();
  for (const { source, target, column_lineage } of graph.edges) {
    for (const { source_column, target_column, transform } of column_lineage ?? []) {
      if (!source_column || !target_column) continue;
      const edge = {
        source, target, transform: transform || "unknown",
        source_column: canonical(source, source_column),
        target_column: canonical(target, target_column),
      };
      const from = columnKey(source, source_column);
      const to = columnKey(target, target_column);
      if (!up.has(to)) up.set(to, []);
      if (!down.has(from)) down.set(from, []);
      up.get(to)!.push(edge);
      down.get(from)!.push(edge);
    }
  }
  // Two independent traversals. A sibling consumer of an upstream field is
  // not downstream of this field. Never traverse an inferred object link.
  for (const direction of [up, down]) {
    const seen = new Set([start]);
    for (const current of seen) {
      for (const edge of direction.get(current) ?? []) {
        const next: [string, string] = direction === up
          ? [edge.source, edge.source_column]
          : [edge.target, edge.target_column];
        const key = columnKey(...next);
        nodes.set(key, next);
        mappings.set(JSON.stringify(edge), edge);
        seen.add(key);
      }
    }
  }
  return { origin, nodes: [...nodes.values()], edges: [...mappings.values()] };
}

export function findCycles(nodes: GraphNode[], edges: GraphEdge[]): string[][] {
  // Iterative Tarjan traversal also handles long chains in imported snapshots.
  const { down } = buildAdjacency(nodes, edges);
  const indices = new Map<string, number>();
  const low = new Map<string, number>();
  const active = new Set<string>();
  const stack: string[] = [];
  const frames: { id: string; children: Iterator<string> }[] = [];
  const cycles: string[][] = [];
  function enter(id: string) {
    low.set(id, indices.size);
    indices.set(id, indices.size);
    stack.push(id);
    active.add(id);
    frames.push({ id, children: down.get(id)!.values() });
  }
  for (const root of [...down.keys()].sort()) {
    if (indices.has(root)) continue;
    enter(root);
    while (frames.length) {
      const { id, children } = frames[frames.length - 1];
      const next = children.next();
      if (!next.done) {
        const child = next.value;
        if (!indices.has(child)) enter(child);
        else if (active.has(child)) low.set(id, Math.min(low.get(id)!, indices.get(child)!));
        continue;
      }
      frames.pop();
      const parent = frames[frames.length - 1]?.id;
      if (parent !== undefined) low.set(parent, Math.min(low.get(parent)!, low.get(id)!));
      if (low.get(id) === indices.get(id)) {
        const component: string[] = [];
        let child: string;
        do {
          child = stack.pop()!;
          active.delete(child);
          component.push(child);
        } while (child !== id);
        if (component.length > 1) cycles.push(component.sort());
      }
    }
  }
  return cycles;
}

export function computeGraphStats(nodes: GraphNode[], edges: GraphEdge[]): GraphStats {
  const { down, up } = buildAdjacency(nodes, edges);
  const databases: Record<string, number> = {};
  const types: Record<string, number> = {};
  const roots: string[] = [];
  const leaves: string[] = [];
  const orphans: string[] = [];

  for (const n of nodes) {
    const db = nodeSchemaKey(n);
    if (db) databases[db] = (databases[db] ?? 0) + 1;
    types[n.type] = (types[n.type] ?? 0) + 1;
    const inDeg = up.get(n.id)?.size ?? 0;
    const outDeg = down.get(n.id)?.size ?? 0;
    if (inDeg === 0 && outDeg === 0) orphans.push(n.id);
    else if (inDeg === 0) roots.push(n.id);
    else if (outDeg === 0) leaves.push(n.id);
  }

  return {
    node_count: nodes.length,
    edge_count: edges.length,
    databases,
    types,
    roots: roots.sort(),
    leaves: leaves.sort(),
    orphans: orphans.sort(),
    cycles: findCycles(nodes, edges),
  };
}

export function applyEditsToGraph(graph: DataFlowGraph, edits: EditState): DataFlowGraph {
  // Marking an object for a script preview does not change the graph.
  if (!edits.addedNodes.length && !edits.addedEdges.length && !edits.removedEdges.length) return graph;
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  for (const added of edits.addedNodes) {
    if (!nodeMap.has(added.id)) {
      nodeMap.set(added.id, added);
    }
  }
  const removedPairs = new Set(edits.removedEdges.map((e) => `${e.source}-->${e.target}`));
  const edges: GraphEdge[] = [];
  const seenEdges = new Set<string>();
  for (const e of [...graph.edges, ...edits.addedEdges]) {
    if (!nodeMap.has(e.source) || !nodeMap.has(e.target) || e.source === e.target) continue;
    if (removedPairs.has(`${e.source}-->${e.target}`)) continue;
    const ek = `${e.source}-->${e.target}:${e.kind}`;
    if (!seenEdges.has(ek)) {
      seenEdges.add(ek);
      edges.push(e);
    }
  }
  const nodes = [...nodeMap.values()];
  return {
    ...graph,
    nodes,
    edges,
    stats: computeGraphStats(nodes, edges),
  };
}

export interface FilterGraphResult {
  nodes: GraphNode[];
  edges: GraphEdge[];
  boundaryIds: Set<string>;
  bridgedEdgeCount: number;
  selectorResult?: SelectorResult;
}

export function filterAndFocusGraph(
  graph: DataFlowGraph,
  filters: FilterState,
  focusIds: string[],
  depth: number | null | FocusDepth,
  extraVisibleIds?: Set<string>,
  drillScope?: DrillScopeItem[],
): FilterGraphResult {
  const selectorQuery = (filters.selectorQuery ?? "").trim();
  const selectorResult = selectorQuery ? evaluateSelector(graph, selectorQuery) : undefined;
  const selectorActive = !!(selectorResult && selectorResult.valid);

  const dbIncludes = new Set(filters.databases ?? []);
  const dbExcludes = new Set(filters.excludedDatabases ?? []);
  const schemaIncludes = new Set(filters.schemas ?? []);
  if (filters.database) schemaIncludes.add(filters.database);
  const schemaExcludes = new Set(filters.excludedSchemas ?? []);

  const folderIncludes = filters.folders ?? [];
  const allFolderIncludes = filters.folder
    ? [...folderIncludes, filters.folder]
    : folderIncludes;
  const folderExcludes = filters.excludedFolders ?? [];

  const classIncludes = filters.classes ?? [];
  const classExcludes = new Set(filters.excludedClasses ?? []);
  const matIncludes = filters.materializations ?? [];
  const tagIncludes = filters.tags ?? [];
  const tagExcludes = new Set(filters.excludedTags ?? []);
  const ownerIncludes = new Set(filters.owners ?? []);
  const packageIncludes = new Set(filters.packages ?? []);
  const accessIncludes = new Set(filters.accesses ?? []);

  const allowed = new Set<string>();
  for (const n of graph.nodes) {
    if (!filters.showCtes && n.type === "cte") continue;
    if (selectorActive && !selectorResult!.matchedIds.has(n.id)) continue;

    if (drillScope && drillScope.length > 0) {
      let inScope = true;
      for (const sc of drillScope) {
        if (sc.kind === "database" && getNodeDatabase(n) !== sc.value) {
          inScope = false;
          break;
        }
        if (sc.kind === "schema") {
          const sk = nodeSchemaKey(n) || n.database || n.schema;
          if (sk !== sc.value && n.schema !== sc.value) {
            inScope = false;
            break;
          }
        }
        if (sc.kind === "folder") {
          const f = getNodeFolderAtDepth(n, 0);
          if (f !== sc.value && !f.startsWith(`${sc.value}/`)) {
            inScope = false;
            break;
          }
        }
        if (sc.kind === "layer" && getNodeObjectClass(n) !== sc.value) {
          inScope = false;
          break;
        }
      }
      if (!inScope) continue;
    }

    if (filters.types.length > 0 && !filters.types.includes(n.type)) continue;

    const cls = getNodeObjectClass(n);
    if (classIncludes.length > 0 && !classIncludes.includes(cls)) continue;
    if (classExcludes.has(cls)) continue;

    if (matIncludes.length > 0 && !matIncludes.includes(getNodeMaterialization(n))) continue;

    const dbKey = getNodeDatabase(n);
    if (dbIncludes.size > 0 && !dbIncludes.has(dbKey)) continue;
    if (dbExcludes.has(dbKey)) continue;

    const skKey = nodeSchemaKey(n) || n.database || n.schema;
    if (schemaIncludes.size > 0 && !schemaIncludes.has(skKey)) continue;
    if (schemaExcludes.has(skKey)) continue;

    const cleanedFolder = getNodeFolderAtDepth(n, 0);
    if (
      allFolderIncludes.length > 0 &&
      !allFolderIncludes.some(
        (pref) => cleanedFolder === pref || cleanedFolder.startsWith(`${pref}/`),
      )
    ) {
      continue;
    }
    if (
      folderExcludes.some(
        (pref) => cleanedFolder === pref || cleanedFolder.startsWith(`${pref}/`),
      )
    ) {
      continue;
    }

    const nodeTags = n.tags ?? [];
    if (tagIncludes.length > 0 && !tagIncludes.some((t) => nodeTags.includes(t))) continue;
    if (tagExcludes.size > 0 && nodeTags.some((t) => tagExcludes.has(t))) continue;

    if (ownerIncludes.size > 0 && !ownerIncludes.has(getNodeOwner(n))) continue;
    if (packageIncludes.size > 0 && !packageIncludes.has(getNodePackage(n))) continue;
    if (accessIncludes.size > 0 && !accessIncludes.has(getNodeAccess(n))) continue;

    allowed.add(n.id);
  }

  let nodes = graph.nodes.filter((n) => allowed.has(n.id));
  let edges = graph.edges.filter((e) => allowed.has(e.source) && allowed.has(e.target));
  const boundaryIds = new Set<string>();
  let bridgedEdgeCount = 0;

  if (focusIds.length > 0) {
    const upDepth = typeof depth === "object" && depth !== null ? depth.upDepth : depth;
    const downDepth = typeof depth === "object" && depth !== null ? depth.downDepth : depth;
    const { down, up } = buildAdjacency(nodes, edges);
    const keep = new Set<string>();
    for (const fid of focusIds) {
      if (!allowed.has(fid)) continue;
      keep.add(fid);
      for (const a of bfsLineage(up, fid, upDepth)) keep.add(a);
      for (const d of bfsLineage(down, fid, downDepth)) keep.add(d);
    }
    if (extraVisibleIds) {
      for (const eid of extraVisibleIds) {
        if (allowed.has(eid)) keep.add(eid);
      }
    }
    nodes = nodes.filter((n) => keep.has(n.id));
    edges = edges.filter((e) => keep.has(e.source) && keep.has(e.target));
  }

  const edgeMode = filters.edgeMode ?? "strict";
  const matchedSet = new Set(nodes.map((n) => n.id));
  if (edgeMode === "boundary" && matchedSet.size > 0 && matchedSet.size < graph.nodes.length) {
    const finalSet = new Set(matchedSet);
    const MAX_BOUNDARY_STUBS = 80;
    for (const e of graph.edges) {
      if (boundaryIds.size >= MAX_BOUNDARY_STUBS) break;
      if (e.source === e.target) continue;
      if (matchedSet.has(e.target) && !matchedSet.has(e.source)) {
        const sn = graph.nodes.find((x) => x.id === e.source);
        if (sn && (filters.showCtes || sn.type !== "cte")) {
          boundaryIds.add(e.source);
          finalSet.add(e.source);
        }
      } else if (matchedSet.has(e.source) && !matchedSet.has(e.target)) {
        const tn = graph.nodes.find((x) => x.id === e.target);
        if (tn && (filters.showCtes || tn.type !== "cte")) {
          boundaryIds.add(e.target);
          finalSet.add(e.target);
        }
      }
    }
    if (boundaryIds.size > 0) {
      nodes = graph.nodes.filter((n) => finalSet.has(n.id));
      edges = graph.edges.filter((e) => finalSet.has(e.source) && finalSet.has(e.target));
    }
  } else if (edgeMode === "bridge" && focusIds.length === 0 && matchedSet.size > 1) {
    const bridged = computeBridgedEdges(graph, matchedSet, edges);
    bridgedEdgeCount = bridged.length;
    if (bridged.length > 0) {
      edges = [...edges, ...bridged];
    }
  }

  if (filters.hideOrphans) {
    const connected = new Set<string>();
    for (const e of edges) {
      if (e.source !== e.target) {
        connected.add(e.source);
        connected.add(e.target);
      }
    }
    nodes = nodes.filter((n) => connected.has(n.id));
    edges = edges.filter((e) => connected.has(e.source) && connected.has(e.target));
  }

  return { nodes, edges, boundaryIds, bridgedEdgeCount, selectorResult };
}

export function computeHiddenNeighborCounts(
  graph: DataFlowGraph,
  visibleNodeIds: Set<string>,
  allowedIds?: Set<string>,
): Map<string, { up: number; down: number }> {
  const counts = new Map<string, { up: number; down: number }>();
  const upSet = new Map<string, Set<string>>();
  const downSet = new Map<string, Set<string>>();

  for (const e of graph.edges) {
    if (e.source === e.target) continue;
    if (allowedIds && (!allowedIds.has(e.source) || !allowedIds.has(e.target))) continue;
    if (visibleNodeIds.has(e.target) && !visibleNodeIds.has(e.source)) {
      let s = upSet.get(e.target);
      if (!s) {
        s = new Set();
        upSet.set(e.target, s);
      }
      s.add(e.source);
    }
    if (visibleNodeIds.has(e.source) && !visibleNodeIds.has(e.target)) {
      let s = downSet.get(e.source);
      if (!s) {
        s = new Set();
        downSet.set(e.source, s);
      }
      s.add(e.target);
    }
  }

  for (const id of visibleNodeIds) {
    const up = upSet.get(id)?.size ?? 0;
    const down = downSet.get(id)?.size ?? 0;
    if (up > 0 || down > 0) {
      counts.set(id, { up, down });
    }
  }
  return counts;
}

// Never treat names from imported snapshots as fragments of SQL.
function dropName(name: string, dialect: Dialect): string | null {
  const parts: string[] = [];
  for (const part of name.split(".")) {
    if (/^[a-z_][a-z_0-9]*$/i.test(part)) parts.push(part);
    else if (!/^[\p{L}\p{N}_@#$ \-]+$/u.test(part) || part !== part.trim() || part.includes("--")) return null;
    else if (["mysql", "spark", "bigquery"].includes(dialect)) parts.push("`" + part + "`");
    else if (dialect === "tsql") parts.push("[" + part + "]");
    else if (dialect === "dbt" || dialect === "auto") return null;
    else parts.push('"' + part + '"');
  }
  return parts.join(".");
}

const sqlComment = (text: string) => text.replace(/[\s\u0000\u0085]+/gu, " ").trim();

export function computeDropScript(
  graph: DataFlowGraph,
  targets: string[],
  options: { cascade?: boolean; includeDependents?: boolean; dialect?: Dialect } = {},
): string {
  const cascade = options.cascade ?? false;
  const includeDependents = options.includeDependents ?? true;
  const dialect = options.dialect ?? graph.dialect;

  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  const resolved = targets.filter((t) => nodeMap.has(t));

  const lines: string[] = [
    `-- DataFlow DROP script (${sqlComment(dialect)}) — reverse topological order`,
    `-- Requested targets: ${sqlComment(targets.join(", "))}`,
  ];

  if (resolved.length === 0) {
    lines.push("-- No objects marked for DROP.");
    return lines.join("\n");
  }

  const explicit = new Set(resolved);
  const { down, up } = buildAdjacency(graph.nodes, graph.edges);
  const reachable = (adj: Map<string, Set<string>>) => {
    const visited = new Set(resolved);
    for (const id of visited) {
      for (const next of adj.get(id) ?? []) visited.add(next);
    }
    return visited;
  };
  // Keep CTEs and unmarked intermediates until after ordering.
  const paths = reachable(down);
  const ancestors = includeDependents ? null : reachable(up);
  const subNodes = graph.nodes.filter((n) => paths.has(n.id) && (!ancestors || ancestors.has(n.id)));
  const { down: subDown } = buildAdjacency(subNodes, graph.edges);
  const inDeg = new Map<string, number>();
  for (const n of subNodes) inDeg.set(n.id, 0);
  for (const [, vs] of subDown) {
    for (const v of vs) inDeg.set(v, (inDeg.get(v) ?? 0) + 1);
  }
  const queue = subNodes
    .map((n) => n.id)
    .filter((id) => (inDeg.get(id) ?? 0) === 0)
    .sort();
  const topo: string[] = [];
  while (queue.length > 0) {
    const u = queue.shift()!;
    topo.push(u);
    for (const v of subDown.get(u) ?? []) {
      const next = (inDeg.get(v) ?? 0) - 1;
      inDeg.set(v, next);
      if (next === 0) {
        queue.push(v);
        queue.sort();
      }
    }
  }

  const seen = new Set(topo);
  const remaining = subNodes.map((n) => n.id).filter((id) => !seen.has(id)).sort();
  if (remaining.length > 0) {
    lines.push(`-- WARNING: Dependency cycle detected among: ${sqlComment(remaining.join(", "))}`);
    topo.push(...remaining);
  }

  const suffix = cascade && ["postgres", "redshift", "duckdb"].includes(dialect) ? " CASCADE" : "";
  for (const id of topo.reverse()) {
    const node = nodeMap.get(id);
    if (!node) continue;
    if (
      !explicit.has(id) &&
      (!includeDependents || ["cte", "dbt_exposure", "dbt_metric", "dbt_semantic_model", "datasource"].includes(node.type))
    ) continue;
    let kw = "TABLE";
    if (node.type === "dbt_model") {
      const mat = metadataText(node, "materialized")
        .trim()
        .toLowerCase();
      if (mat === "ephemeral") continue;
      if (mat === "table" || mat === "incremental") kw = "TABLE";
      else if (mat === "materialized_view") kw = "MATERIALIZED VIEW";
      else if (mat === "dynamic_table") kw = "DYNAMIC TABLE";
      else kw = "VIEW";
    } else if (node.type === "datasource") kw = "DATASOURCE";
    else if (node.type === "wrapper") kw = "WRAPPER";
    else if (node.type === "materialized_view") kw = "MATERIALIZED VIEW";
    else if (node.type === "view" || node.type === "base_view") kw = "VIEW";
    else if (!["table", "dbt_seed", "dbt_snapshot"].includes(node.type)) {
      lines.push(`-- Skipped non-physical or unresolved object: ${sqlComment(node.full_name)}`);
      continue;
    }
    const name = dropName(node.full_name, dialect);
    if (!name) {
      lines.push(`-- Skipped identifier requiring manual review: ${sqlComment(id)}`);
      continue;
    }
    lines.push(`DROP ${kw} IF EXISTS ${name}${suffix};`);
  }

  return lines.join("\n");
}

export function renderMermaid(
  graph: DataFlowGraph,
  direction: LayoutDirection = "LR",
): string {
  const safeId = (raw: string) => "n_" + raw.replace(/[^a-zA-Z0-9_]/g, "_");
  const lines = [`flowchart ${direction}`];
  for (const n of graph.nodes) {
    const lbl = n.label.replace(/"/g, "'");
    const mid = safeId(n.id);
    if (n.type === "table" || n.type === "dbt_seed" || n.type === "datasource") {
      lines.push(`  ${mid}[("${lbl}")]`);
    } else if (n.type === "cte" || n.type === "wrapper") {
      lines.push(`  ${mid}{{"${lbl}"}}`);
    } else if (
      n.type === "materialized_view" ||
      n.type === "dbt_snapshot" ||
      n.type === "dbt_semantic_model"
    ) {
      lines.push(`  ${mid}[["${lbl}"]]`);
    } else if (n.type === "dbt_exposure" || n.type === "dbt_metric") {
      lines.push(`  ${mid}(["${lbl}"])`);
    } else {
      lines.push(`  ${mid}["${lbl}"]`);
    }
  }
  for (const e of graph.edges) {
    if (e.source === e.target) continue;
    const arrow = e.kind === "foreign_key" || e.kind === "association" ? "-.->" : "-->";
    lines.push(`  ${safeId(e.source)} ${arrow} ${safeId(e.target)}`);
  }
  return lines.join("\n");
}
