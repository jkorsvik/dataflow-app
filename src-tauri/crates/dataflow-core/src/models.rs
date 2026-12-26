use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum Dialect {
    Auto,
    Denodo,
    Dbt,
    #[default]
    Postgres,
    Snowflake,
    Mysql,
    Tsql,
    Oracle,
    Sqlite,
    Bigquery,
    Duckdb,
    Redshift,
    Spark,
    Clickhouse,
    Trino,
    Ansi,
}

impl Dialect {
    pub fn from_str_opt(s: &str) -> Self {
        match s.trim().to_lowercase().as_str() {
            "auto" => Self::Auto,
            "denodo" | "vql" => Self::Denodo,
            "dbt" => Self::Dbt,
            "postgres" | "postgresql" | "pg" => Self::Postgres,
            "snowflake" => Self::Snowflake,
            "mysql" | "mariadb" => Self::Mysql,
            "tsql" | "mssql" | "sqlserver" => Self::Tsql,
            "oracle" | "ora" => Self::Oracle,
            "sqlite" => Self::Sqlite,
            "bigquery" | "bq" => Self::Bigquery,
            "duckdb" => Self::Duckdb,
            "redshift" => Self::Redshift,
            "spark" | "hive" | "databricks" => Self::Spark,
            "clickhouse" => Self::Clickhouse,
            "trino" | "presto" => Self::Trino,
            "ansi" => Self::Ansi,
            _ => Self::Auto,
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Denodo => "denodo",
            Self::Dbt => "dbt",
            Self::Postgres => "postgres",
            Self::Snowflake => "snowflake",
            Self::Mysql => "mysql",
            Self::Tsql => "tsql",
            Self::Oracle => "oracle",
            Self::Sqlite => "sqlite",
            Self::Bigquery => "bigquery",
            Self::Duckdb => "duckdb",
            Self::Redshift => "redshift",
            Self::Spark => "spark",
            Self::Clickhouse => "clickhouse",
            Self::Trino => "trino",
            Self::Ansi => "ansi",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum NodeType {
    Table,
    View,
    MaterializedView,
    DynamicTable,
    Function,
    Procedure,
    Stream,
    Task,
    Stage,
    Cte,
    Datasource,
    Wrapper,
    BaseView,
    DbtModel,
    DbtSource,
    DbtSeed,
    DbtSnapshot,
    DbtAnalysis,
    DbtExposure,
    DbtMetric,
    DbtSavedQuery,
    DbtSemanticModel,
    External,
    #[default]
    Unknown,
}

impl NodeType {
    pub fn priority(&self) -> u8 {
        match self {
            Self::Unknown => 0,
            Self::External => 1,
            Self::Stage | Self::Cte => 2,
            Self::Datasource => 3,
            Self::Wrapper => 4,
            Self::Table => 5,
            Self::BaseView => 6,
            Self::View => 7,
            Self::MaterializedView => 8,
            Self::DynamicTable
            | Self::Function
            | Self::Procedure
            | Self::Stream
            | Self::Task
            | Self::DbtSource => 9,
            Self::DbtSeed => 10,
            Self::DbtSnapshot | Self::DbtAnalysis => 11,
            Self::DbtModel => 12,
            Self::DbtSemanticModel => 13,
            Self::DbtMetric | Self::DbtSavedQuery => 14,
            Self::DbtExposure => 15,
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Table => "table",
            Self::View => "view",
            Self::MaterializedView => "materialized_view",
            Self::DynamicTable => "dynamic_table",
            Self::Function => "function",
            Self::Procedure => "procedure",
            Self::Stream => "stream",
            Self::Task => "task",
            Self::Stage => "stage",
            Self::Cte => "cte",
            Self::Datasource => "datasource",
            Self::Wrapper => "wrapper",
            Self::BaseView => "base_view",
            Self::DbtModel => "dbt_model",
            Self::DbtSource => "dbt_source",
            Self::DbtSeed => "dbt_seed",
            Self::DbtSnapshot => "dbt_snapshot",
            Self::DbtAnalysis => "dbt_analysis",
            Self::DbtExposure => "dbt_exposure",
            Self::DbtMetric => "dbt_metric",
            Self::DbtSavedQuery => "dbt_saved_query",
            Self::DbtSemanticModel => "dbt_semantic_model",
            Self::External => "external",
            Self::Unknown => "unknown",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum EdgeKind {
    #[default]
    Dependency,
    ForeignKey,
    Implementation,
    WrapperSource,
    Association,
    DbtRef,
    DbtSource,
    DbtExposure,
    Description,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct ColumnInfo {
    pub name: String,
    #[serde(default)]
    pub data_type: String,
    #[serde(default)]
    pub is_pk: bool,
    #[serde(default)]
    pub is_fk: bool,
    #[serde(default)]
    pub description: String,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct ColumnMapping {
    pub source_column: String,
    pub target_column: String,
    #[serde(default = "default_transform")]
    pub transform: String,
}

fn default_transform() -> String {
    "direct".to_string()
}

pub fn merge_columns(existing: &[ColumnInfo], incoming: &[ColumnInfo]) -> Vec<ColumnInfo> {
    let mut keys: Vec<String> = Vec::new();
    let mut map: BTreeMap<String, ColumnInfo> = BTreeMap::new();
    for col in existing.iter().chain(incoming.iter()) {
        if col.name.is_empty() {
            continue;
        }
        let key = col.name.to_lowercase();
        match map.get_mut(&key) {
            None => {
                keys.push(key.clone());
                map.insert(key, col.clone());
            }
            Some(prev) => {
                if col.name.len() > prev.name.len() {
                    prev.name = col.name.clone();
                }
                if prev.data_type.is_empty() && !col.data_type.is_empty() {
                    prev.data_type = col.data_type.clone();
                }
                prev.is_pk = prev.is_pk || col.is_pk;
                prev.is_fk = prev.is_fk || col.is_fk;
                if prev.description.is_empty() && !col.description.is_empty() {
                    prev.description = col.description.clone();
                }
            }
        }
    }
    keys.into_iter().filter_map(|k| map.remove(&k)).collect()
}

pub fn merge_column_mappings(existing: &[ColumnMapping], incoming: &[ColumnMapping]) -> Vec<ColumnMapping> {
    let mut seen: BTreeSet<(String, String, String)> = BTreeSet::new();
    let mut out: Vec<ColumnMapping> = Vec::new();
    for m in existing.iter().chain(incoming.iter()) {
        if m.source_column.is_empty() || m.target_column.is_empty() {
            continue;
        }
        let tx = match m.transform.as_str() {
            "direct" | "expression" | "aggregation" | "join_key" => m.transform.as_str(),
            _ => "direct",
        };
        let key = (
            m.source_column.to_lowercase(),
            m.target_column.to_lowercase(),
            tx.to_string(),
        );
        if seen.insert(key) {
            out.push(ColumnMapping {
                source_column: m.source_column.clone(),
                target_column: m.target_column.clone(),
                transform: tx.to_string(),
            });
        }
    }
    out
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Node {
    pub id: String,
    pub label: String,
    pub full_name: String,
    #[serde(rename = "type")]
    pub node_type: NodeType,
    #[serde(default)]
    pub database: String,
    #[serde(default)]
    pub schema: String,
    #[serde(default)]
    pub folder: String,
    #[serde(default)]
    pub definition: Option<String>,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub columns: Vec<ColumnInfo>,
    #[serde(default)]
    pub metadata: BTreeMap<String, serde_json::Value>,
}

impl Node {
    pub fn new(id: impl Into<String>, label: impl Into<String>, full_name: impl Into<String>, node_type: NodeType) -> Self {
        Self {
            id: id.into(),
            label: label.into(),
            full_name: full_name.into(),
            node_type,
            database: String::new(),
            schema: String::new(),
            folder: String::new(),
            definition: None,
            description: String::new(),
            tags: Vec::new(),
            columns: Vec::new(),
            metadata: BTreeMap::new(),
        }
    }

    pub fn merge_from(&mut self, incoming: Node) {
        if self.node_type != NodeType::Cte && incoming.node_type.priority() >= self.node_type.priority() {
            self.node_type = incoming.node_type;
        }
        if incoming.full_name.len() > self.full_name.len() {
            self.full_name = incoming.full_name;
        }
        if incoming.label.len() > self.label.len() {
            self.label = incoming.label;
        }
        if self.database.is_empty() {
            self.database = incoming.database;
        }
        if self.schema.is_empty() {
            self.schema = incoming.schema;
        }
        if self.folder.is_empty() {
            self.folder = incoming.folder;
        }
        if self.description.is_empty() {
            self.description = incoming.description;
        }
        if let Some(def) = incoming.definition {
            match &mut self.definition {
                None => self.definition = Some(def),
                Some(existing) if !existing.contains(&def) => {
                    existing.push_str("\n\n");
                    existing.push_str(&def);
                }
                _ => {}
            }
        }
        let mut tags: BTreeSet<String> = self.tags.iter().cloned().collect();
        tags.extend(incoming.tags);
        self.tags = tags.into_iter().collect();
        if !incoming.columns.is_empty() {
            self.columns = merge_columns(&self.columns, &incoming.columns);
        }
        for (k, v) in incoming.metadata {
            let incoming_empty = match &v {
                serde_json::Value::Null => true,
                serde_json::Value::String(s) => s.trim().is_empty(),
                _ => false,
            };
            if incoming_empty {
                if let Some(existing) = self.metadata.get(&k) {
                    let existing_empty = match existing {
                        serde_json::Value::Null => true,
                        serde_json::Value::String(s) => s.trim().is_empty(),
                        _ => false,
                    };
                    if !existing_empty {
                        continue;
                    }
                }
            }
            self.metadata.insert(k, v);
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Edge {
    pub source: String,
    pub target: String,
    #[serde(default)]
    pub kind: EdgeKind,
    #[serde(default)]
    pub column_lineage: Vec<ColumnMapping>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct GraphStats {
    pub node_count: usize,
    pub edge_count: usize,
    pub databases: BTreeMap<String, usize>,
    pub types: BTreeMap<String, usize>,
    pub roots: Vec<String>,
    pub leaves: Vec<String>,
    pub orphans: Vec<String>,
    pub cycles: Vec<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DataFlowGraph {
    pub version: String,
    pub source: String,
    pub dialect: Dialect,
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
    pub warnings: Vec<String>,
    pub stats: GraphStats,
}

impl Default for DataFlowGraph {
    fn default() -> Self {
        Self {
            version: "2.1".to_string(),
            source: String::new(),
            dialect: Dialect::Ansi,
            nodes: Vec::new(),
            edges: Vec::new(),
            warnings: Vec::new(),
            stats: GraphStats::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SampleDataset {
    pub id: String,
    pub name: String,
    pub dialect: String,
    pub description: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ColumnLineageEdge {
    pub source: String,
    pub source_column: String,
    pub target: String,
    pub target_column: String,
    pub transform: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ColumnTraceResult {
    pub origin: [String; 2],
    pub nodes: Vec<[String; 2]>,
    pub edges: Vec<ColumnLineageEdge>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PathsBetweenResult {
    pub node_ids: Vec<String>,
    pub edges: Vec<Edge>,
}
