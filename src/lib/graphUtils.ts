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
  dynamic_table: {
    label: "Dynamic Table",
    short: "DYN",
    accent: "#06b6d4",
    tintDark: "rgba(6, 182, 212, 0.15)",
    tintLight: "#cffafe",
  },
  function: {
    label: "Function",
    short: "FN",
    accent: "#14b8a6",
    tintDark: "rgba(20, 184, 166, 0.15)",
    tintLight: "#ccfbf1",
  },
  procedure: {
    label: "Procedure",
    short: "PROC",
    accent: "#f97316",
    tintDark: "rgba(249, 115, 22, 0.15)",
    tintLight: "#ffedd5",
  },
  stream: {
    label: "Stream",
    short: "STRM",
    accent: "#eab308",
    tintDark: "rgba(234, 179, 8, 0.15)",
    tintLight: "#fef9c3",
  },
  task: {
    label: "Task",
    short: "TASK",
    accent: "#f43f5e",
    tintDark: "rgba(244, 63, 94, 0.15)",
    tintLight: "#ffe4e6",
  },
  stage: {
    label: "Stage",
    short: "STG",
    accent: "#78716c",
    tintDark: "rgba(120, 113, 108, 0.18)",
    tintLight: "#f5f5f4",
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
  dbt_analysis: {
    label: "dbt Analysis",
    short: "ANL",
    accent: "#67e8f9",
    tintDark: "rgba(103, 232, 249, 0.14)",
    tintLight: "#cffafe",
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
  dbt_saved_query: {
    label: "Saved Query",
    short: "SQ",
    accent: "#e879f9",
    tintDark: "rgba(232, 121, 249, 0.15)",
    tintLight: "#fae8ff",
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
  saved_query: { ...NODE_TYPE_META.dbt_saved_query, key: "saved_query", order: 12 },
  exposure: {
    key: "exposure",
    label: "Exposure",
    short: "EXP",
    order: 13,
    accent: "#f472b6",
    tintDark: "rgba(244, 114, 182, 0.16)",
    tintLight: "#fce7f3",
  },
  analysis: { ...NODE_TYPE_META.dbt_analysis, key: "analysis", order: 14 },
  model: {
    key: "model",
    label: "dbt Model",
    short: "MDL",
    order: 15,
    accent: "#fb923c",
    tintDark: "rgba(251, 146, 60, 0.15)",
    tintLight: "#ffedd5",
  },
  stage: { ...NODE_TYPE_META.stage, key: "stage", order: 0 },
  datasource: { ...NODE_TYPE_META.datasource, key: "datasource", order: 0 },
  wrapper: { ...NODE_TYPE_META.wrapper, key: "wrapper", order: 1 },
  base_view: { ...NODE_TYPE_META.base_view, key: "base_view", order: 2 },
  table: { ...NODE_TYPE_META.table, key: "table", order: 3 },
  stream: { ...NODE_TYPE_META.stream, key: "stream", order: 4 },
  view: { ...NODE_TYPE_META.view, key: "view", order: 5 },
  task: { ...NODE_TYPE_META.task, key: "task", order: 6 },
  function: { ...NODE_TYPE_META.function, key: "function", order: 7 },
  procedure: { ...NODE_TYPE_META.procedure, key: "procedure", order: 7 },
  materialized_view: { ...NODE_TYPE_META.materialized_view, key: "materialized_view", order: 8 },
  dynamic_table: { ...NODE_TYPE_META.dynamic_table, key: "dynamic_table", order: 9 },
  cte: { ...NODE_TYPE_META.cte, key: "cte", order: 16 },
  external: { ...NODE_TYPE_META.external, key: "external", order: 17 },
  unknown: { ...NODE_TYPE_META.unknown, key: "unknown", order: 18 },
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
  microbatch: { key: "microbatch", label: "Microbatch", short: "BATCH", accent: "#9333ea" },
  dynamic_table: { key: "dynamic_table", label: "Dynamic Table", short: "DYN", accent: "#06b6d4" },
  streaming_table: { key: "streaming_table", label: "Streaming Table", short: "STRM TBL", accent: "#0284c7" },
  materialized_view: { key: "materialized_view", label: "Mat View", short: "MV", accent: "#8b5cf6" },
  materialized_table: { key: "materialized_table", label: "Mat Table", short: "MTBL", accent: "#7c3aed" },
  summary: { key: "summary", label: "Summary", short: "SUMM", accent: "#0891b2" },
  view: { key: "view", label: "View", short: "VIEW", accent: "#10b981" },
  secure_view: { key: "secure_view", label: "Secure View", short: "SEC VW", accent: "#059669" },
  temp_view: { key: "temp_view", label: "Temp View", short: "TMP VW", accent: "#34d399" },
  base_view: { key: "base_view", label: "Base View", short: "BV", accent: "#60a5fa" },
  interface_view: { key: "interface_view", label: "Interface View", short: "IFACE", accent: "#3b82f6" },
  ephemeral: { key: "ephemeral", label: "Ephemeral", short: "EPHEM", accent: "#94a3b8" },
  temp_table: { key: "temp_table", label: "Temp Table", short: "TMP TBL", accent: "#64748b" },
  transient_table: { key: "transient_table", label: "Transient Table", short: "TRANS", accent: "#0ea5e9" },
  external_table: { key: "external_table", label: "External Table", short: "EXT TBL", accent: "#94a3b8" },
  foreign_table: { key: "foreign_table", label: "Foreign Table", short: "FDW", accent: "#64748b" },
  iceberg_table: { key: "iceberg_table", label: "Iceberg Table", short: "ICE", accent: "#38bdf8" },
  unlogged_table: { key: "unlogged_table", label: "Unlogged Table", short: "UNLOG", accent: "#f59e0b" },
  remote_table: { key: "remote_table", label: "Remote Table", short: "REM", accent: "#64748b" },
  seed: { key: "seed", label: "Seed CSV", short: "SEED", accent: "#84cc16" },
  snapshot: { key: "snapshot", label: "Snapshot", short: "SNAP", accent: "#c084fc" },
  analysis: { key: "analysis", label: "Analysis", short: "ANL", accent: "#67e8f9" },
  saved_query: { key: "saved_query", label: "Saved Query", short: "SQ", accent: "#e879f9" },
  function: { key: "function", label: "Function", short: "FN", accent: "#14b8a6" },
  table_function: { key: "table_function", label: "Table Function", short: "TBL FN", accent: "#0d9488" },
  macro: { key: "macro", label: "Macro", short: "MACRO", accent: "#2dd4bf" },
  procedure: { key: "procedure", label: "Procedure", short: "PROC", accent: "#f97316" },
  stream: { key: "stream", label: "Stream", short: "STRM", accent: "#eab308" },
  task: { key: "task", label: "Task", short: "TASK", accent: "#f43f5e" },
  stage: { key: "stage", label: "Stage", short: "STAGE", accent: "#78716c" },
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

export function getNodeMaterialization(node: GraphNode): string {
  const metaMat = String(node.metadata?.materialized ?? "")
    .trim()
    .toLowerCase();
  if (metaMat) return metaMat;
  if (node.type === "dbt_seed") return "seed";
  if (node.type === "dbt_snapshot") return "snapshot";
  if (node.type === "dbt_analysis") return "analysis";
  if (node.type === "dbt_saved_query") return "saved_query";
  if (node.type === "table") return "table";
  if (node.type === "base_view") return "base_view";
  if (node.type === "view") return "view";
  if (node.type === "materialized_view") return "materialized_view";
  if (node.type === "dynamic_table") return "dynamic_table";
  if (node.type === "function") return "function";
  if (node.type === "procedure") return "procedure";
  if (node.type === "stream") return "stream";
  if (node.type === "task") return "task";
  if (node.type === "stage") return "stage";
  return "";
}

export function getNodeStrategy(node: GraphNode): string {
  return String(node.metadata?.incremental_strategy ?? node.metadata?.snapshot_strategy ?? "")
    .trim()
    .toLowerCase();
}

export function getNodeLanguage(node: GraphNode): string {
  return String(node.metadata?.language ?? "")
    .trim()
    .toLowerCase();
}

export function getNodeTargetLag(node: GraphNode): string {
  return String(node.metadata?.target_lag ?? "").trim();
}

export function getNodeUniqueKey(node: GraphNode): string {
  const raw = node.metadata?.unique_key;
  if (Array.isArray(raw)) return raw.map((x) => String(x)).join(", ");
  return String(raw ?? "").trim();
}

export function getNodeCacheMode(node: GraphNode): string {
  return String(node.metadata?.cache_mode ?? "")
    .trim()
    .toLowerCase();
}

export function getNodeSchedule(node: GraphNode): string {
  return String(node.metadata?.schedule ?? "").trim();
}

export function getNodeOnSchemaChange(node: GraphNode): string {
  return String(node.metadata?.on_schema_change ?? "").trim();
}

export function isNodeContractEnforced(node: GraphNode): boolean {
  const raw = node.metadata?.contract_enforced;
  return raw === true || String(raw ?? "").trim().toLowerCase() === "true";
}

const VIRTUAL_MATERIALIZATIONS = new Set([
  "ephemeral",
  "temp_table",
  "temp_view",
  "transient_table",
]);

const PERSISTENT_AUTO_MATERIALIZATIONS = new Set([
  "materialized_view",
  "incremental",
  "dynamic_table",
  "streaming_table",
  "microbatch",
  "summary",
  "materialized_table",
]);

export function isVirtualMaterialization(mat: string): boolean {
  return VIRTUAL_MATERIALIZATIONS.has(mat.trim().toLowerCase());
}

export function isPersistentAutoMaterialization(mat: string): boolean {
  return PERSISTENT_AUTO_MATERIALIZATIONS.has(mat.trim().toLowerCase());
}

export function getNodeObjectClass(node: GraphNode): string {
  const metaLayer = String(node.metadata?.layer ?? "")
    .trim()
    .toLowerCase();
  if (metaLayer && OBJECT_CLASS_META[metaLayer]) return metaLayer;

  if (node.type === "dbt_source") return "source";
  if (node.type === "dbt_seed") return "seed";
  if (node.type === "dbt_snapshot") return "snapshot";
  if (node.type === "dbt_analysis") return "analysis";
  if (node.type === "dbt_saved_query") return "saved_query";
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
  return String(node.metadata?.owner ?? "").trim();
}

export function getNodeGroup(node: GraphNode): string {
  return String(node.metadata?.group ?? "").trim();
}

export function getNodePackage(node: GraphNode): string {
  return String(node.metadata?.package ?? "").trim();
}

export function getNodeAccess(node: GraphNode): string {
  return String(node.metadata?.access ?? "").trim().toLowerCase();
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
    return String(node.metadata?.source_name ?? node.schema ?? "") || "sources";
  }
  if (node.type === "dbt_seed") return "seeds";
  if (node.type === "dbt_snapshot") return "snapshots";
  if (node.type === "dbt_analysis") return "analyses";
  if (node.type === "dbt_saved_query") return "saved_queries";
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
  const { down } = buildAdjacency(graph.nodes, graph.edges);
  const memo = new Map<string, Set<string>>();

  const collect = (id: string, stack: Set<string>): Set<string> => {
    const cached = memo.get(id);
    if (cached) return cached;
    if (stack.has(id)) return new Set();
    stack.add(id);
    const reachable = new Set<string>();
    for (const child of down.get(id) ?? []) {
      reachable.add(child);
      for (const desc of collect(child, stack)) {
        reachable.add(desc);
      }
    }
    stack.delete(id);
    // Cache only acyclic / completed subtrees
    if (stack.size === 0) {
      memo.set(id, reachable);
    }
    return reachable;
  };

  const counts = new Map<string, number>();
  for (const n of graph.nodes) {
    if (graph.stats.cycles.length > 0) {
      // Safe exact BFS when cycles exist
      counts.set(n.id, bfsLineage(down, n.id, null).size);
    } else {
      const r = collect(n.id, new Set());
      memo.set(n.id, r);
      counts.set(n.id, r.size);
    }
  }
  return counts;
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
  collapsedGroups: Set<string>;
} {
  if (graph.nodes.length <= 60) {
    return {
      showCtes: true,
      groupBy: "none",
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

  const collapsedGroups = new Set<string>();
  for (const n of graph.nodes) {
    const key = nodeClusterKey(n, groupBy);
    if (key) collapsedGroups.add(key);
  }

  return {
    showCtes: false,
    groupBy,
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

export function traceColumnLineage(
  graph: DataFlowGraph,
  nodeId: string,
  columnName: string,
): ColumnTraceResult {
  const targetCol = columnName.trim();
  if (!targetCol) {
    return { origin: [nodeId, columnName], nodes: [[nodeId, columnName]], edges: [] };
  }
  const pairKey = (nid: string, col: string) => `${nid}\0${col.toLowerCase()}`;
  const canonicalCol = (nid: string, col: string): string => {
    const n = graph.nodes.find((x) => x.id === nid);
    const match = n?.columns?.find((c) => c.name.toLowerCase() === col.toLowerCase());
    return match ? match.name : col;
  };

  const originCol = canonicalCol(nodeId, targetCol);
  const visitedNodes = new Map<string, [string, string]>();
  visitedNodes.set(pairKey(nodeId, originCol), [nodeId, originCol]);

  const edgeKeys = new Set<string>();
  const collectedEdges: ColumnLineageEdge[] = [];

  const recordEdge = (e: ColumnLineageEdge) => {
    const ek = `${e.source}\0${e.source_column.toLowerCase()}\0${e.target}\0${e.target_column.toLowerCase()}\0${e.transform}`;
    if (!edgeKeys.has(ek)) {
      edgeKeys.add(ek);
      collectedEdges.push(e);
    }
  };

  // Backward trace (upstream origins)
  const upSeen = new Set<string>([pairKey(nodeId, originCol)]);
  const upQueue: [string, string][] = [[nodeId, originCol]];
  while (upQueue.length > 0) {
    const [curNode, curCol] = upQueue.shift()!;
    const curLow = curCol.toLowerCase();
    for (const e of graph.edges) {
      if (e.target !== curNode) continue;
      for (const m of e.column_lineage ?? []) {
        if (m.target_column.toLowerCase() !== curLow) continue;
        const srcCol = canonicalCol(e.source, m.source_column);
        const pk = pairKey(e.source, srcCol);
        visitedNodes.set(pk, [e.source, srcCol]);
        recordEdge({
          source: e.source,
          source_column: srcCol,
          target: e.target,
          target_column: canonicalCol(e.target, m.target_column),
          transform: m.transform || "direct",
        });
        if (!upSeen.has(pk)) {
          upSeen.add(pk);
          upQueue.push([e.source, srcCol]);
        }
      }
    }
  }

  // Forward trace (downstream impacts)
  const downSeen = new Set<string>([pairKey(nodeId, originCol)]);
  const downQueue: [string, string][] = [[nodeId, originCol]];
  while (downQueue.length > 0) {
    const [curNode, curCol] = downQueue.shift()!;
    const curLow = curCol.toLowerCase();
    for (const e of graph.edges) {
      if (e.source !== curNode) continue;
      for (const m of e.column_lineage ?? []) {
        if (m.source_column.toLowerCase() !== curLow) continue;
        const tgtCol = canonicalCol(e.target, m.target_column);
        const pk = pairKey(e.target, tgtCol);
        visitedNodes.set(pk, [e.target, tgtCol]);
        recordEdge({
          source: e.source,
          source_column: canonicalCol(e.source, m.source_column),
          target: e.target,
          target_column: tgtCol,
          transform: m.transform || "direct",
        });
        if (!downSeen.has(pk)) {
          downSeen.add(pk);
          downQueue.push([e.target, tgtCol]);
        }
      }
    }
  }

  return {
    origin: [nodeId, originCol],
    nodes: [...visitedNodes.values()],
    edges: collectedEdges,
  };
}

export function findCycles(nodes: GraphNode[], edges: GraphEdge[]): string[][] {
  const { down } = buildAdjacency(nodes, edges);
  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const sccs: string[][] = [];

  const strongconnect = (v: string) => {
    indices.set(v, index);
    lowlink.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);
    for (const w of down.get(v) ?? []) {
      if (!indices.has(w)) {
        strongconnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }
    if (lowlink.get(v) === indices.get(v)) {
      const comp: string[] = [];
      while (stack.length > 0) {
        const w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
        if (w === v) break;
      }
      if (comp.length > 1) {
        comp.sort();
        sccs.push(comp);
      }
    }
  };

  for (const id of [...down.keys()].sort()) {
    if (!indices.has(id)) strongconnect(id);
  }
  return sccs;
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
  const matExcludes = new Set(filters.excludedMaterializations ?? []);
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

    const mat = getNodeMaterialization(n);
    if (matIncludes.length > 0 && !matIncludes.includes(mat)) continue;
    if (matExcludes.has(mat)) continue;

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
    `-- DataFlow DROP script (${dialect}) — reverse topological order`,
    `-- Requested targets: ${targets.join(", ")}`,
  ];

  if (resolved.length === 0) {
    lines.push("-- No objects marked for DROP.");
    return lines.join("\n");
  }

  const nonDroppable = new Set([
    "cte",
    "dbt_exposure",
    "dbt_metric",
    "dbt_semantic_model",
    "dbt_analysis",
    "dbt_saved_query",
    "datasource",
  ]);
  const dropSet = new Set<string>(resolved);
  if (includeDependents) {
    const { down } = buildAdjacency(graph.nodes, graph.edges);
    for (const tid of resolved) {
      for (const d of bfsLineage(down, tid, null)) {
        const dn = nodeMap.get(d);
        const dMat = String(dn?.metadata?.materialized ?? "")
          .trim()
          .toLowerCase();
        if (dn && dMat !== "ephemeral" && !nonDroppable.has(dn.type)) {
          dropSet.add(d);
        }
      }
    }
  }

  const subNodes = [...dropSet].map((id) => nodeMap.get(id)!).filter(Boolean);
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
    lines.push(`-- WARNING: Dependency cycle detected among: ${remaining.join(", ")}`);
    topo.push(...remaining);
  }

  const suffix = cascade && dialect !== "mysql" && dialect !== "tsql" ? " CASCADE" : "";
  for (const id of topo.reverse()) {
    const node = nodeMap.get(id);
    if (!node) continue;
    const mat = String(node.metadata?.materialized ?? "")
      .trim()
      .toLowerCase();
    if (mat === "ephemeral" || nonDroppable.has(node.type)) continue;
    let kw = "TABLE";
    if (
      node.type === "dynamic_table" ||
      mat === "dynamic_table" ||
      mat === "streaming_table" ||
      mat === "summary"
    ) {
      if (mat === "streaming_table") kw = "STREAMING TABLE";
      else if (dialect === "denodo" && mat === "summary") kw = "SUMMARY";
      else kw = "DYNAMIC TABLE";
    } else if (mat === "materialized_view" || node.type === "materialized_view") {
      kw = "MATERIALIZED VIEW";
    } else if (mat === "external_table") kw = "EXTERNAL TABLE";
    else if (mat === "foreign_table") kw = "FOREIGN TABLE";
    else if (dialect === "denodo" && mat === "interface_view") kw = "INTERFACE VIEW";
    else if (dialect === "denodo" && mat === "materialized_table") kw = "MATERIALIZED TABLE";
    else if (dialect === "denodo" && mat === "remote_table") kw = "REMOTE TABLE";
    else if (node.type === "function") kw = mat === "macro" ? "MACRO" : "FUNCTION";
    else if (node.type === "procedure") kw = "PROCEDURE";
    else if (node.type === "stream") kw = "STREAM";
    else if (node.type === "task") kw = "TASK";
    else if (node.type === "stage") kw = "STAGE";
    else if (node.type === "wrapper") kw = "WRAPPER";
    else if (
      node.type === "view" ||
      node.type === "base_view" ||
      mat === "view" ||
      mat === "temp_view" ||
      mat === "secure_view"
    ) {
      kw = "VIEW";
    } else if (node.type === "dbt_model") {
      if (mat === "table" || mat === "incremental" || mat === "microbatch") kw = "TABLE";
      else if (mat === "materialized_view") kw = "MATERIALIZED VIEW";
      else if (mat === "dynamic_table") kw = "DYNAMIC TABLE";
      else if (mat === "streaming_table") kw = "STREAMING TABLE";
      else kw = "VIEW";
    }
    lines.push(`DROP ${kw} IF EXISTS ${node.full_name}${suffix};`);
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
    if (
      n.type === "table" ||
      n.type === "dbt_seed" ||
      n.type === "base_view" ||
      n.type === "datasource"
    ) {
      lines.push(`  ${mid}[("${lbl}")]`);
    } else if (
      n.type === "cte" ||
      n.type === "wrapper" ||
      n.type === "stream" ||
      n.type === "stage"
    ) {
      lines.push(`  ${mid}{{"${lbl}"}}`);
    } else if (
      n.type === "function" ||
      n.type === "procedure" ||
      n.type === "task" ||
      n.type === "materialized_view" ||
      n.type === "dbt_snapshot" ||
      n.type === "dbt_semantic_model"
    ) {
      lines.push(`  ${mid}[["${lbl}"]]`);
    } else if (
      n.type === "dynamic_table" ||
      n.type === "dbt_exposure" ||
      n.type === "dbt_metric"
    ) {
      lines.push(`  ${mid}(["${lbl}"])`);
    } else if (n.type === "dbt_analysis" || n.type === "dbt_saved_query") {
      lines.push(`  ${mid}("${lbl}")`);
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
