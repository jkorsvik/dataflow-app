export type Dialect =
  | "auto"
  | "denodo"
  | "dbt"
  | "postgres"
  | "snowflake"
  | "mysql"
  | "tsql"
  | "oracle"
  | "sqlite"
  | "bigquery"
  | "duckdb"
  | "redshift"
  | "spark"
  | "clickhouse"
  | "trino"
  | "ansi";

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
export type GroupByMode = "none" | "schema" | "folder" | "layer";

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
  materializations?: string[];
  database: string;
  folder: string;
  mainDb: string;
  layout: LayoutDirection;
  groupBy?: GroupByMode;
  groupBySchema: boolean;
  showColumnEdges: boolean;
  zenMode: boolean;
}
