export const DIALECT_OPTIONS = [
  { value: "auto", label: "Auto Detect" },
  { value: "denodo", label: "Denodo VQL" },
  { value: "dbt", label: "dbt" },
  { value: "postgres", label: "PostgreSQL" },
  { value: "snowflake", label: "Snowflake" },
  { value: "redshift", label: "Redshift" },
  { value: "bigquery", label: "BigQuery" },
  { value: "duckdb", label: "DuckDB" },
  { value: "spark", label: "Spark / Databricks" },
  { value: "clickhouse", label: "ClickHouse" },
  { value: "trino", label: "Trino / Presto" },
  { value: "mysql", label: "MySQL" },
  { value: "tsql", label: "T-SQL" },
  { value: "oracle", label: "Oracle" },
  { value: "sqlite", label: "SQLite" },
  { value: "ansi", label: "ANSI SQL" },
] as const;

export type Dialect = (typeof DIALECT_OPTIONS)[number]["value"];

export type NodeType =
  | "table"
  | "view"
  | "materialized_view"
  | "cte"
  | "datasource"
  | "wrapper"
  | "base_view"
  | "dbt_model"
  | "dbt_source"
  | "dbt_seed"
  | "dbt_snapshot"
  | "dbt_exposure"
  | "dbt_metric"
  | "dbt_semantic_model"
  | "external"
  | "unknown";

export type EdgeKind =
  | "dependency"
  | "foreign_key"
  | "implementation"
  | "wrapper_source"
  | "association"
  | "dbt_ref"
  | "dbt_source"
  | "dbt_exposure"
  | "description";

export type ColumnTransform = "direct" | "expression" | "aggregation" | "join_key";

export interface ColumnInfo {
  name: string;
  data_type: string;
  is_pk: boolean;
  is_fk: boolean;
  description: string;
}

export interface ColumnMapping {
  source_column: string;
  target_column: string;
  transform: ColumnTransform | string;
}

export interface ColumnLineageEdge {
  source: string;
  source_column: string;
  target: string;
  target_column: string;
  transform: string;
}

export interface ColumnTraceResult {
  origin: [string, string];
  nodes: [string, string][];
  edges: ColumnLineageEdge[];
}

export interface PathsBetweenResult {
  ordered?: boolean;
  node_ids: string[];
  edges: GraphEdge[];
}

export interface GraphNode {
  id: string;
  label: string;
  full_name: string;
  type: NodeType;
  database: string;
  schema: string;
  folder: string;
  definition: string | null;
  description: string;
  tags: string[];
  columns?: ColumnInfo[];
  metadata: Record<string, unknown>;
}

export interface GraphEdge {
  source: string;
  target: string;
  kind: EdgeKind;
  column_lineage?: ColumnMapping[];
  bridged?: {
    hops: number;
    viaCount: number;
    sampleVia: string[];
  };
}

export interface GraphStats {
  node_count: number;
  edge_count: number;
  databases: Record<string, number>;
  types: Record<string, number>;
  roots: string[];
  leaves: string[];
  orphans: string[];
  cycles: string[][];
}

export interface DataFlowGraph {
  version: string;
  source: string;
  dialect: Dialect;
  nodes: GraphNode[];
  edges: GraphEdge[];
  warnings: string[];
  stats: GraphStats;
}

export interface SampleDataset {
  id: string;
  name: string;
  dialect: string;
  description: string;
  content: string;
}

export interface EditState {
  droppedIds: string[];
  addedNodes: GraphNode[];
  addedEdges: GraphEdge[];
  removedEdges: { source: string; target: string }[];
}

export type LayoutDirection = "LR" | "TB";
export type ViewMode = "graph" | "matrix" | "coupling";
export type GroupByMode = "none" | "database" | "schema" | "folder" | "layer";
export type FolderDepth = 0 | 1 | 2;
export type FilterEdgeMode = "strict" | "bridge" | "boundary";
export type ColorLens =
  | "layer"
  | "schema"
  | "database"
  | "materialization"
  | "blast_radius"
  | "owner";

export interface DrillScopeItem {
  kind: "database" | "schema" | "folder" | "layer";
  value: string;
}

export interface FocusDepth {
  upDepth: number | null;
  downDepth: number | null;
}

export interface FilterState {
  showCtes: boolean;
  hideOrphans: boolean;
  highlightCycles: boolean;
  types: NodeType[];
  classes?: string[];
  excludedClasses?: string[];
  materializations?: string[];
  databases?: string[];
  excludedDatabases?: string[];
  schemas?: string[];
  excludedSchemas?: string[];
  folders?: string[];
  excludedFolders?: string[];
  tags?: string[];
  excludedTags?: string[];
  owners?: string[];
  packages?: string[];
  accesses?: string[];
  selectorQuery?: string;
  folderDepth?: FolderDepth;
  edgeMode?: FilterEdgeMode;
  colorLens?: ColorLens;
  semanticZoom?: boolean;
  database: string;
  folder: string;
  mainDb: string;
  layout: LayoutDirection;
  groupBy?: GroupByMode;
  groupBySchema: boolean;
  showColumnEdges: boolean;
  zenMode: boolean;
}
