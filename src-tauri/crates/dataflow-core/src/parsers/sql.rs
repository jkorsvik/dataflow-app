use crate::graph::compute_stats;
use crate::models::{
    merge_column_mappings, merge_columns, ColumnInfo, ColumnMapping, DataFlowGraph, Dialect, Edge,
    EdgeKind, GraphStats, Node, NodeType,
};
use regex::Regex;
use sqlparser::ast::{
    AlterTableOperation, AssignmentTarget, ColumnDef, ColumnOption, CommentObject, CreateTable,
    Delete, Expr, FromTable, Function, FunctionArg, FunctionArgExpr, FunctionArguments, GroupByExpr,
    Insert, JoinConstraint, JoinOperator, MergeAction, MergeInsertKind, ObjectName, Query, Select,
    SelectItem, SetExpr, Statement, TableConstraint, TableFactor, TableWithJoins, Use, Value,
};
use sqlparser::dialect::{
    BigQueryDialect, ClickHouseDialect, DatabricksDialect, DuckDbDialect, GenericDialect,
    MsSqlDialect, MySqlDialect, PostgreSqlDialect, RedshiftSqlDialect, SQLiteDialect,
    SnowflakeDialect,
};
use sqlparser::parser::Parser;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::OnceLock;

const AGGREGATE_FUNCS: &[&str] = &[
    "sum",
    "count",
    "avg",
    "min",
    "max",
    "array_agg",
    "string_agg",
    "group_concat",
    "median",
    "stddev",
    "stddev_pop",
    "stddev_samp",
    "variance",
    "var_pop",
    "var_samp",
    "any_value",
    "listagg",
    "approx_count_distinct",
    "percentile_cont",
    "percentile_disc",
];

fn clean_ident(raw: &str) -> String {
    let mut s = raw.trim().to_string();
    loop {
        let next = if (s.starts_with('"') && s.ends_with('"') && s.len() >= 2)
            || (s.starts_with('`') && s.ends_with('`') && s.len() >= 2)
            || (s.starts_with('[') && s.ends_with(']') && s.len() >= 2)
            || (s.starts_with('\'') && s.ends_with('\'') && s.len() >= 2)
        {
            s[1..s.len() - 1].to_string()
        } else {
            break;
        };
        s = next.trim().to_string();
    }
    s
}

fn object_parts(name: &ObjectName) -> Vec<String> {
    name.0
        .iter()
        .map(|i| clean_ident(&i.value))
        .filter(|s| !s.is_empty())
        .collect()
}

fn strip_leading_sql_comments(mut sql: &str) -> &str {
    loop {
        let trimmed = sql.trim_start();
        if let Some(rest) = trimmed.strip_prefix("--") {
            sql = rest.find('\n').map(|p| &rest[p + 1..]).unwrap_or("");
        } else if let Some(rest) = trimmed.strip_prefix("/*") {
            sql = rest.find("*/").map(|p| &rest[p + 2..]).unwrap_or("");
        } else {
            return trimmed;
        }
    }
}

fn is_procedural_create(prefix: &str) -> bool {
    static PROC_RE: OnceLock<Regex> = OnceLock::new();
    let re = PROC_RE.get_or_init(|| {
        Regex::new(r"(?is)^CREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:TEMP|TEMPORARY|SECURE|TABLE)\s+)*(?:PROCEDURE|FUNCTION|TRIGGER)\b").unwrap()
    });
    re.is_match(strip_leading_sql_comments(prefix))
}

fn split_sql_statements(content: &str) -> Vec<String> {
    let mut out = Vec::new();
    let bytes = content.as_bytes();
    let n = bytes.len();
    let mut i = 0usize;
    let mut start = 0usize;
    let mut depth = 0usize;
    let mut begin_depth = 0usize;
    let mut prev_word = String::new();
    let mut in_single = false;
    let mut in_double = false;
    let mut in_backtick = false;
    let mut dollar_tag: Option<Vec<u8>> = None;

    while i < n {
        if let Some(tag) = &dollar_tag {
            if bytes[i] == b'$' && bytes[i..].starts_with(tag) {
                i += tag.len();
                dollar_tag = None;
                continue;
            }
            i += 1;
            continue;
        }
        if in_single {
            if bytes[i] == b'\'' {
                if i + 1 < n && bytes[i + 1] == b'\'' {
                    i += 2;
                    continue;
                }
                in_single = false;
            } else if bytes[i] == b'\\' && i + 1 < n {
                i += 2;
                continue;
            }
            i += 1;
            continue;
        }
        if in_double {
            if bytes[i] == b'"' {
                if i + 1 < n && bytes[i + 1] == b'"' {
                    i += 2;
                    continue;
                }
                in_double = false;
            }
            i += 1;
            continue;
        }
        if in_backtick {
            if bytes[i] == b'`' {
                in_backtick = false;
            }
            i += 1;
            continue;
        }

        if bytes[i] == b'-' && i + 1 < n && bytes[i + 1] == b'-' {
            while i < n && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if bytes[i] == b'/' && i + 1 < n && bytes[i + 1] == b'*' {
            i += 2;
            while i + 1 < n && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = (i + 2).min(n);
            continue;
        }
        if bytes[i] == b'\'' {
            in_single = true;
            i += 1;
            continue;
        }
        if bytes[i] == b'"' {
            in_double = true;
            i += 1;
            continue;
        }
        if bytes[i] == b'`' {
            in_backtick = true;
            i += 1;
            continue;
        }
        if bytes[i] == b'$' {
            let mut j = i + 1;
            while j < n && (bytes[j].is_ascii_alphanumeric() || bytes[j] == b'_') {
                j += 1;
            }
            if j < n && bytes[j] == b'$' {
                dollar_tag = Some(bytes[i..=j].to_vec());
                i = j + 1;
                continue;
            }
        }
        if bytes[i].is_ascii_alphabetic() || bytes[i] == b'_' {
            let w_start = i;
            while i < n && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            let word = content[w_start..i].to_ascii_uppercase();
            if depth == 0 && is_procedural_create(&content[start..w_start]) {
                if word == "BEGIN" || (word == "CASE" && prev_word != "END") {
                    begin_depth += 1;
                } else if word == "END" && begin_depth > 0 {
                    // Peek next word to ignore END IF / END LOOP / END WHILE / END FOR / END REPEAT / END SWITCH
                    let mut k = i;
                    while k < n && bytes[k].is_ascii_whitespace() {
                        k += 1;
                    }
                    let nw_start = k;
                    while k < n && (bytes[k].is_ascii_alphanumeric() || bytes[k] == b'_') {
                        k += 1;
                    }
                    let next_w = content[nw_start..k].to_ascii_uppercase();
                    if !matches!(
                        next_w.as_str(),
                        "IF" | "LOOP" | "WHILE" | "FOR" | "REPEAT" | "SWITCH"
                    ) {
                        begin_depth -= 1;
                    }
                }
            }
            prev_word = word;
            continue;
        }
        if bytes[i] == b'(' {
            depth += 1;
        } else if bytes[i] == b')' {
            depth = depth.saturating_sub(1);
        } else if bytes[i] == b';' && depth == 0 && begin_depth == 0 {
            let stmt = content[start..i].trim();
            if !stmt.is_empty() {
                out.push(stmt.to_string());
            }
            start = i + 1;
            prev_word.clear();
        }
        i += 1;
    }

    let tail = content[start..].trim();
    if !tail.is_empty() {
        out.push(tail.to_string());
    }
    out
}

fn preprocess_oracle_sql(sql: &str) -> String {
    static EDITION_RE: OnceLock<Regex> = OnceLock::new();
    static FORCE_VIEW_RE: OnceLock<Regex> = OnceLock::new();
    static STORAGE_RE: OnceLock<Regex> = OnceLock::new();
    static TABLESPACE_RE: OnceLock<Regex> = OnceLock::new();
    static ENABLE_RE: OnceLock<Regex> = OnceLock::new();

    let edition_re = EDITION_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(EDITIONABLE|NONEDITIONABLE)\b").unwrap()
    });
    let force_re = FORCE_VIEW_RE.get_or_init(|| {
        Regex::new(r"(?i)\bCREATE\s+(?:OR\s+REPLACE\s+)?FORCE\s+VIEW\b").unwrap()
    });
    let storage_re = STORAGE_RE.get_or_init(|| {
        Regex::new(r"(?is)\bSTORAGE\s*\([^)]*\)").unwrap()
    });
    let tablespace_re = TABLESPACE_RE.get_or_init(|| {
        Regex::new(r"(?i)\bTABLESPACE\s+\w+").unwrap()
    });
    let enable_re = ENABLE_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(SEGMENT\s+CREATION\s+(?:IMMEDIATE|DEFERRED)|PCTFREE\s+\d+|PCTUSED\s+\d+|INITRANS\s+\d+|MAXTRANS\s+\d+|NOCOMPRESS|LOGGING|NOLOGGING)\b").unwrap()
    });

    let mut cleaned = edition_re.replace_all(sql, "").to_string();
    cleaned = force_re.replace_all(&cleaned, "CREATE OR REPLACE VIEW").to_string();
    cleaned = storage_re.replace_all(&cleaned, "").to_string();
    cleaned = tablespace_re.replace_all(&cleaned, "").to_string();
    cleaned = enable_re.replace_all(&cleaned, "").to_string();
    cleaned
}

fn parse_with_dialect(sql: &str, dialect: Dialect) -> Result<Vec<Statement>, String> {
    let prepared = if dialect == Dialect::Oracle {
        preprocess_oracle_sql(sql)
    } else {
        sql.to_string()
    };

    let res = match dialect {
        Dialect::Postgres => Parser::parse_sql(&PostgreSqlDialect {}, &prepared),
        Dialect::Snowflake => Parser::parse_sql(&SnowflakeDialect {}, &prepared),
        Dialect::Mysql => Parser::parse_sql(&MySqlDialect {}, &prepared),
        Dialect::Tsql => Parser::parse_sql(&MsSqlDialect {}, &prepared),
        Dialect::Sqlite => Parser::parse_sql(&SQLiteDialect {}, &prepared),
        Dialect::Bigquery => Parser::parse_sql(&BigQueryDialect {}, &prepared),
        Dialect::Duckdb => Parser::parse_sql(&DuckDbDialect {}, &prepared),
        Dialect::Redshift => Parser::parse_sql(&RedshiftSqlDialect {}, &prepared),
        Dialect::Spark => Parser::parse_sql(&DatabricksDialect {}, &prepared),
        Dialect::Clickhouse => Parser::parse_sql(&ClickHouseDialect {}, &prepared),
        _ => Parser::parse_sql(&GenericDialect {}, &prepared),
    };
    res.map_err(|e| e.to_string())
}

#[derive(Clone, Debug)]
enum SourceBinding {
    Node(String),
    Subquery {
        col_origins: HashMap<String, Vec<(String, String, String)>>,
        out_cols: Vec<ColumnInfo>,
    },
}

type ColOriginMap = HashMap<String, Vec<(String, String, String)>>;

#[derive(Default)]
struct ExprScan {
    cols: Vec<(Option<String>, String)>,
    has_agg: bool,
    has_expr_ops: bool,
}

pub(crate) struct SqlBuilder {
    dialect: Dialect,
    source_name: String,
    current_db: String,
    current_schema: String,
    nodes: BTreeMap<String, Node>,
    id_lookup: HashMap<String, String>,
    base_index: HashMap<String, Vec<String>>,
    edges: BTreeMap<(String, String, EdgeKind), Vec<ColumnMapping>>,
    warnings: Vec<String>,
}

impl SqlBuilder {
    pub(crate) fn new(dialect: Dialect, source_name: String) -> Self {
        Self {
            dialect,
            source_name,
            current_db: String::new(),
            current_schema: String::new(),
            nodes: BTreeMap::new(),
            id_lookup: HashMap::new(),
            base_index: HashMap::new(),
            edges: BTreeMap::new(),
            warnings: Vec::new(),
        }
    }

    fn resolve_parts(&self, parts: &[String], apply_session_ctx: bool) -> (String, String, String, String) {
        let cleaned: Vec<String> = parts
            .iter()
            .map(|p| clean_ident(p))
            .filter(|s| !s.is_empty())
            .collect();
        if cleaned.is_empty() {
            return (String::new(), String::new(), String::new(), String::new());
        }
        let label = cleaned.last().unwrap().clone();
        match cleaned.len() {
            1 => {
                if apply_session_ctx {
                    if !self.current_db.is_empty() && !self.current_schema.is_empty() {
                        let full = format!("{}.{}.{}", self.current_db, self.current_schema, label);
                        return (full, self.current_db.clone(), self.current_schema.clone(), label);
                    }
                    if !self.current_schema.is_empty() {
                        let full = format!("{}.{}", self.current_schema, label);
                        return (full, String::new(), self.current_schema.clone(), label);
                    }
                    if !self.current_db.is_empty() {
                        let full = format!("{}.{}", self.current_db, label);
                        return (full, self.current_db.clone(), String::new(), label);
                    }
                }
                (label.clone(), String::new(), String::new(), label)
            }
            2 => {
                let schema = cleaned[0].clone();
                if apply_session_ctx && !self.current_db.is_empty() && !schema.eq_ignore_ascii_case(&self.current_db) {
                    let full = format!("{}.{schema}.{label}", self.current_db);
                    (full, self.current_db.clone(), schema, label)
                } else {
                    let full = format!("{schema}.{label}");
                    (full, String::new(), schema, label)
                }
            }
            len => {
                let db = cleaned[len - 3].clone();
                let schema = cleaned[len - 2].clone();
                let full = cleaned[..len].join(".");
                (full, db, schema, label)
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn register_node(
        &mut self,
        parts: &[String],
        node_type: NodeType,
        is_dependency: bool,
        definition: Option<String>,
        description: String,
        columns: Vec<ColumnInfo>,
        apply_session_ctx: bool,
    ) -> String {
        let (full_name, db, schema, label) = self.resolve_parts(parts, apply_session_ctx);
        if full_name.is_empty() {
            return String::new();
        }

        if is_dependency && parts.len() == 1 && !apply_session_ctx {
            let low = label.to_lowercase();
            if !self.current_schema.is_empty() {
                let key = if self.current_db.is_empty() {
                    format!("{}.{low}", self.current_schema.to_lowercase())
                } else {
                    format!(
                        "{}.{}.{low}",
                        self.current_db.to_lowercase(),
                        self.current_schema.to_lowercase()
                    )
                };
                if let Some(id) = self.id_lookup.get(&key).cloned() {
                    return self.merge_existing_node(&id, node_type, is_dependency, definition, description, columns);
                }
            }
            if let Some(id) = self.id_lookup.get(&low).cloned() {
                return self.merge_existing_node(&id, node_type, is_dependency, definition, description, columns);
            }
            if let Some(candidates) = self.base_index.get(&low) {
                if candidates.len() == 1 {
                    let id = candidates[0].clone();
                    return self.merge_existing_node(&id, node_type, is_dependency, definition, description, columns);
                }
            }
        }

        let canonical_key = full_name.to_lowercase();
        if let Some(existing_id) = self.id_lookup.get(&canonical_key).cloned() {
            return self.merge_existing_node(
                &existing_id,
                node_type,
                is_dependency,
                definition,
                description,
                columns,
            );
        }

        let node_id = full_name.clone();
        self.id_lookup.insert(canonical_key, node_id.clone());
        if node_type != NodeType::Cte {
            let entry = self.base_index.entry(label.to_lowercase()).or_default();
            if !entry.contains(&node_id) {
                entry.push(node_id.clone());
            }
        }

        let mut node = Node::new(node_id.clone(), label, full_name, node_type);
        node.database = db;
        node.schema = schema;
        node.description = description;
        node.columns = columns;
        if !is_dependency {
            node.definition = definition;
        }
        self.nodes.insert(node_id.clone(), node);
        node_id
    }

    fn merge_existing_node(
        &mut self,
        node_id: &str,
        node_type: NodeType,
        is_dependency: bool,
        definition: Option<String>,
        description: String,
        columns: Vec<ColumnInfo>,
    ) -> String {
        if let Some(existing) = self.nodes.get_mut(node_id) {
            if existing.node_type != NodeType::Cte
                && ((!is_dependency && node_type.priority() >= existing.node_type.priority())
                    || (matches!(existing.node_type, NodeType::Unknown | NodeType::External)
                        && node_type.priority() > existing.node_type.priority()))
            {
                existing.node_type = node_type;
            }
            if !is_dependency {
                if let Some(def) = definition {
                    match &mut existing.definition {
                        None => existing.definition = Some(def),
                        Some(cur) if !cur.contains(&def) => {
                            cur.push_str("\n\n");
                            cur.push_str(&def);
                        }
                        _ => {}
                    }
                }
            }
            if existing.description.is_empty() && !description.is_empty() {
                existing.description = description;
            }
            if !columns.is_empty() {
                existing.columns = merge_columns(&existing.columns, &columns);
            }
        }
        node_id.to_string()
    }

    fn register_cte_node(&mut self, target_id: &str, cte_name: &str, columns: Vec<ColumnInfo>) -> String {
        let prefix = if target_id.is_empty() {
            String::new()
        } else {
            format!("{target_id}::")
        };
        let node_id = format!("{prefix}cte::{cte_name}");
        if let Some(existing) = self.nodes.get_mut(&node_id) {
            if !columns.is_empty() {
                existing.columns = merge_columns(&existing.columns, &columns);
            }
            return node_id;
        }
        let mut node = Node::new(node_id.clone(), cte_name.to_string(), node_id.clone(), NodeType::Cte);
        node.columns = columns;
        self.nodes.insert(node_id.clone(), node);
        self.id_lookup.insert(node_id.to_lowercase(), node_id.clone());
        node_id
    }

    fn resolve_dependency(&mut self, name: &ObjectName, ctes: &HashMap<String, String>) -> String {
        let parts = object_parts(name);
        if parts.is_empty() {
            return String::new();
        }
        if parts.len() == 1 {
            if let Some(cte_id) = ctes.get(&parts[0].to_lowercase()) {
                return cte_id.clone();
            }
        }
        let has_session = parts.len() == 1 && (!self.current_schema.is_empty() || !self.current_db.is_empty());
        // Prefer an existing unambiguous match first when single-part; otherwise qualify with session context.
        if parts.len() == 1 {
            let low = parts[0].to_lowercase();
            if let Some(id) = self.id_lookup.get(&low) {
                return id.clone();
            }
            if let Some(cands) = self.base_index.get(&low) {
                if cands.len() == 1 {
                    return cands[0].clone();
                }
            }
        }
        self.register_node(&parts, NodeType::Table, true, None, String::new(), Vec::new(), has_session)
    }

    fn add_edge(&mut self, source: &str, target: &str, kind: EdgeKind, mappings: Vec<ColumnMapping>) {
        if source.is_empty() || target.is_empty() || source == target {
            return;
        }
        let entry = self
            .edges
            .entry((source.to_string(), target.to_string(), kind))
            .or_default();
        if !mappings.is_empty() {
            *entry = merge_column_mappings(entry, &mappings);
        }
    }

    fn column_def_to_info(&mut self, col_def: &ColumnDef, target_id: &str) -> ColumnInfo {
        let col_name = clean_ident(&col_def.name.value);
        let data_type = format!("{}", col_def.data_type);
        let mut is_pk = false;
        let mut is_fk = false;
        let mut description = String::new();

        for opt in &col_def.options {
            match &opt.option {
                ColumnOption::Unique { is_primary, .. } if *is_primary => {
                    is_pk = true;
                }
                ColumnOption::Comment(c) => {
                    if description.is_empty() {
                        description = c.clone();
                    }
                }
                ColumnOption::ForeignKey {
                    foreign_table,
                    referred_columns,
                    ..
                } => {
                    is_fk = true;
                    let ref_id = self.resolve_dependency(foreign_table, &HashMap::new());
                    let ref_col = referred_columns
                        .first()
                        .map(|i| clean_ident(&i.value))
                        .unwrap_or_else(|| col_name.clone());
                    let mapping = ColumnMapping {
                        source_column: ref_col,
                        target_column: col_name.clone(),
                        transform: "join_key".to_string(),
                    };
                    self.add_edge(&ref_id, target_id, EdgeKind::ForeignKey, vec![mapping]);
                }
                _ => {}
            }
        }

        ColumnInfo {
            name: col_name,
            data_type,
            is_pk,
            is_fk,
            description,
        }
    }

    fn apply_table_constraints(&mut self, constraints: &[TableConstraint], cols: &mut Vec<ColumnInfo>, target_id: &str) {
        for constraint in constraints {
            match constraint {
                TableConstraint::PrimaryKey { columns, .. } => {
                    for ident in columns {
                        let cname = clean_ident(&ident.value);
                        if let Some(c) = cols.iter_mut().find(|c| c.name.eq_ignore_ascii_case(&cname)) {
                            c.is_pk = true;
                        } else {
                            cols.push(ColumnInfo {
                                name: cname,
                                is_pk: true,
                                ..Default::default()
                            });
                        }
                    }
                }
                TableConstraint::ForeignKey {
                    columns,
                    foreign_table,
                    referred_columns,
                    ..
                } => {
                    let ref_id = self.resolve_dependency(foreign_table, &HashMap::new());
                    let mut mappings = Vec::new();
                    for (idx, ident) in columns.iter().enumerate() {
                        let cname = clean_ident(&ident.value);
                        if let Some(c) = cols.iter_mut().find(|c| c.name.eq_ignore_ascii_case(&cname)) {
                            c.is_fk = true;
                        } else {
                            cols.push(ColumnInfo {
                                name: cname.clone(),
                                is_fk: true,
                                ..Default::default()
                            });
                        }
                        let ref_col = referred_columns
                            .get(idx)
                            .or_else(|| referred_columns.first())
                            .map(|r| clean_ident(&r.value))
                            .unwrap_or_else(|| cname.clone());
                        mappings.push(ColumnMapping {
                            source_column: ref_col,
                            target_column: cname,
                            transform: "join_key".to_string(),
                        });
                    }
                    self.add_edge(&ref_id, target_id, EdgeKind::ForeignKey, mappings);
                }
                _ => {}
            }
        }
    }

    fn scan_expr(&mut self, expr: &Expr, ctes: &HashMap<String, String>, scan: &mut ExprScan) {
        match expr {
            Expr::Identifier(ident) => {
                let c = clean_ident(&ident.value);
                if !c.is_empty() {
                    scan.cols.push((None, c));
                }
            }
            Expr::CompoundIdentifier(idents) => {
                if idents.len() >= 2 {
                    let col = clean_ident(&idents[idents.len() - 1].value);
                    let tbl = clean_ident(&idents[idents.len() - 2].value);
                    if !col.is_empty() && col != "*" {
                        scan.cols.push((Some(tbl), col));
                    }
                } else if let Some(first) = idents.first() {
                    let c = clean_ident(&first.value);
                    if !c.is_empty() {
                        scan.cols.push((None, c));
                    }
                }
            }
            Expr::Function(func) => self.scan_function(func, ctes, scan),
            Expr::BinaryOp { left, right, .. }
            | Expr::IsDistinctFrom(left, right)
            | Expr::IsNotDistinctFrom(left, right) => {
                scan.has_expr_ops = true;
                self.scan_expr(left, ctes, scan);
                self.scan_expr(right, ctes, scan);
            }
            Expr::UnaryOp { expr: inner, .. }
            | Expr::Cast { expr: inner, .. }
            | Expr::Convert { expr: inner, .. }
            | Expr::AtTimeZone { timestamp: inner, .. }
            | Expr::Extract { expr: inner, .. }
            | Expr::Ceil { expr: inner, .. }
            | Expr::Floor { expr: inner, .. }
            | Expr::Collate { expr: inner, .. }
            | Expr::IsFalse(inner)
            | Expr::IsNotFalse(inner)
            | Expr::IsTrue(inner)
            | Expr::IsNotTrue(inner)
            | Expr::IsNull(inner)
            | Expr::IsNotNull(inner)
            | Expr::IsUnknown(inner)
            | Expr::IsNotUnknown(inner)
            | Expr::OuterJoin(inner)
            | Expr::Prior(inner) => {
                scan.has_expr_ops = true;
                self.scan_expr(inner, ctes, scan);
            }
            Expr::Nested(inner) => {
                self.scan_expr(inner, ctes, scan);
            }
            Expr::Case {
                operand,
                conditions,
                results,
                else_result,
            } => {
                scan.has_expr_ops = true;
                if let Some(op) = operand {
                    self.scan_expr(op, ctes, scan);
                }
                for c in conditions {
                    self.scan_expr(c, ctes, scan);
                }
                for r in results {
                    self.scan_expr(r, ctes, scan);
                }
                if let Some(e) = else_result {
                    self.scan_expr(e, ctes, scan);
                }
            }
            Expr::Between { expr, low, high, .. } => {
                scan.has_expr_ops = true;
                self.scan_expr(expr, ctes, scan);
                self.scan_expr(low, ctes, scan);
                self.scan_expr(high, ctes, scan);
            }
            Expr::InList { expr, list, .. } => {
                scan.has_expr_ops = true;
                self.scan_expr(expr, ctes, scan);
                for item in list {
                    self.scan_expr(item, ctes, scan);
                }
            }
            Expr::InSubquery { expr, subquery, .. } => {
                scan.has_expr_ops = true;
                self.scan_expr(expr, ctes, scan);
                self.collect_query_deps_only(subquery, ctes);
            }
            Expr::InUnnest {
                expr, array_expr, ..
            } => {
                scan.has_expr_ops = true;
                self.scan_expr(expr, ctes, scan);
                self.scan_expr(array_expr, ctes, scan);
            }
            Expr::Like { expr, pattern, .. }
            | Expr::ILike { expr, pattern, .. }
            | Expr::SimilarTo { expr, pattern, .. }
            | Expr::RLike { expr, pattern, .. } => {
                scan.has_expr_ops = true;
                self.scan_expr(expr, ctes, scan);
                self.scan_expr(pattern, ctes, scan);
            }
            Expr::AnyOp { left, right, .. } | Expr::AllOp { left, right, .. } => {
                scan.has_expr_ops = true;
                self.scan_expr(left, ctes, scan);
                self.scan_expr(right, ctes, scan);
            }
            Expr::Substring {
                expr,
                substring_from,
                substring_for,
                ..
            } => {
                scan.has_expr_ops = true;
                self.scan_expr(expr, ctes, scan);
                if let Some(f) = substring_from {
                    self.scan_expr(f, ctes, scan);
                }
                if let Some(l) = substring_for {
                    self.scan_expr(l, ctes, scan);
                }
            }
            Expr::Trim {
                expr,
                trim_what,
                trim_characters,
                ..
            } => {
                scan.has_expr_ops = true;
                self.scan_expr(expr, ctes, scan);
                if let Some(w) = trim_what {
                    self.scan_expr(w, ctes, scan);
                }
                if let Some(chars) = trim_characters {
                    for ch in chars {
                        self.scan_expr(ch, ctes, scan);
                    }
                }
            }
            Expr::Position { expr, r#in } => {
                scan.has_expr_ops = true;
                self.scan_expr(expr, ctes, scan);
                self.scan_expr(r#in, ctes, scan);
            }
            Expr::Overlay {
                expr,
                overlay_what,
                overlay_from,
                overlay_for,
            } => {
                scan.has_expr_ops = true;
                self.scan_expr(expr, ctes, scan);
                self.scan_expr(overlay_what, ctes, scan);
                self.scan_expr(overlay_from, ctes, scan);
                if let Some(f) = overlay_for {
                    self.scan_expr(f, ctes, scan);
                }
            }
            Expr::JsonAccess { value, .. } => {
                scan.has_expr_ops = true;
                self.scan_expr(value, ctes, scan);
            }
            Expr::CompositeAccess { expr, key } => {
                scan.has_expr_ops = true;
                if let Expr::Identifier(tbl) = &**expr {
                    scan.cols
                        .push((Some(clean_ident(&tbl.value)), clean_ident(&key.value)));
                } else {
                    self.scan_expr(expr, ctes, scan);
                }
            }
            Expr::Method(m) => {
                scan.has_expr_ops = true;
                self.scan_expr(&m.expr, ctes, scan);
                for f in &m.method_chain {
                    self.scan_function(f, ctes, scan);
                }
            }
            Expr::Subquery(subquery) | Expr::Exists { subquery, .. } => {
                scan.has_expr_ops = true;
                self.collect_query_deps_only(subquery, ctes);
            }
            Expr::Tuple(items) => {
                scan.has_expr_ops = true;
                for it in items {
                    self.scan_expr(it, ctes, scan);
                }
            }
            Expr::Array(arr) => {
                scan.has_expr_ops = true;
                for it in &arr.elem {
                    self.scan_expr(it, ctes, scan);
                }
            }
            Expr::GroupingSets(sets) | Expr::Cube(sets) | Expr::Rollup(sets) => {
                for grp in sets {
                    for it in grp {
                        self.scan_expr(it, ctes, scan);
                    }
                }
            }
            Expr::Value(_) | Expr::Wildcard(_) | Expr::QualifiedWildcard(_, _) => {}
            _ => {
                scan.has_expr_ops = true;
            }
        }
    }

    fn scan_function(&mut self, func: &Function, ctes: &HashMap<String, String>, scan: &mut ExprScan) {
        let fname = func
            .name
            .0
            .last()
            .map(|i| clean_ident(&i.value).to_lowercase())
            .unwrap_or_default();
        if AGGREGATE_FUNCS.contains(&fname.as_str()) {
            scan.has_agg = true;
        } else {
            scan.has_expr_ops = true;
        }
        let scan_args = |args: &FunctionArguments, me: &mut Self, sc: &mut ExprScan| match args {
            FunctionArguments::None => {}
            FunctionArguments::Subquery(q) => me.collect_query_deps_only(q, ctes),
            FunctionArguments::List(list) => {
                for a in &list.args {
                    let arg_expr = match a {
                        FunctionArg::Named { arg, .. }
                        | FunctionArg::ExprNamed { arg, .. }
                        | FunctionArg::Unnamed(arg) => arg,
                    };
                    if let FunctionArgExpr::Expr(e) = arg_expr {
                        me.scan_expr(e, ctes, sc);
                    }
                }
            }
        };
        scan_args(&func.parameters, self, scan);
        scan_args(&func.args, self, scan);
        if let Some(f) = &func.filter {
            self.scan_expr(f, ctes, scan);
        }
        if let Some(sqlparser::ast::WindowType::WindowSpec(spec)) = &func.over {
            for p in &spec.partition_by {
                self.scan_expr(p, ctes, scan);
            }
            for o in &spec.order_by {
                self.scan_expr(&o.expr, ctes, scan);
            }
        }
    }

    fn collect_query_deps_only(&mut self, query: &Query, outer_ctes: &HashMap<String, String>) {
        // Walk query for any upstream dependencies (used inside scalar/IN/EXISTS subqueries).
        let (_, _) = self.analyze_query(query, "", outer_ctes, &[], false);
    }

    fn collect_table_factor(
        &mut self,
        factor: &TableFactor,
        target_id: &str,
        ctes: &HashMap<String, String>,
        scope: &mut BTreeMap<String, SourceBinding>,
        ordered_sources: &mut Vec<String>,
        emit_edges: bool,
    ) {
        match factor {
            TableFactor::Table { name, alias, args, .. } => {
                let dep_id = self.resolve_dependency(name, ctes);
                if !dep_id.is_empty() {
                    if emit_edges && !target_id.is_empty() {
                        self.add_edge(&dep_id, target_id, EdgeKind::Dependency, Vec::new());
                    }
                    let binding = SourceBinding::Node(dep_id.clone());
                    let base = object_parts(name).last().cloned().unwrap_or_default().to_lowercase();
                    if let Some(a) = alias {
                        scope.insert(clean_ident(&a.name.value).to_lowercase(), binding.clone());
                    }
                    if !base.is_empty() {
                        scope.entry(base).or_insert_with(|| binding.clone());
                    }
                    scope.insert(dep_id.to_lowercase(), binding);
                    ordered_sources.push(dep_id);
                }
                if let Some(targs) = args {
                    for a in &targs.args {
                        let arg_expr = match a {
                            FunctionArg::Named { arg, .. }
                            | FunctionArg::ExprNamed { arg, .. }
                            | FunctionArg::Unnamed(arg) => arg,
                        };
                        if let FunctionArgExpr::Expr(e) = arg_expr {
                            let mut sc = ExprScan::default();
                            self.scan_expr(e, ctes, &mut sc);
                        }
                    }
                }
            }
            TableFactor::Derived {
                subquery, alias, ..
            } => {
                let (out_cols, col_origins) = self.analyze_query(subquery, target_id, ctes, &[], emit_edges);
                let alias_key = alias
                    .as_ref()
                    .map(|a| clean_ident(&a.name.value).to_lowercase())
                    .unwrap_or_else(|| format!("__subq_{}", scope.len()));
                scope.insert(
                    alias_key,
                    SourceBinding::Subquery {
                        col_origins,
                        out_cols,
                    },
                );
            }
            TableFactor::NestedJoin {
                table_with_joins, ..
            } => {
                self.collect_table_with_joins(table_with_joins, target_id, ctes, scope, ordered_sources, emit_edges);
            }
            TableFactor::Pivot { table, .. }
            | TableFactor::Unpivot { table, .. }
            | TableFactor::MatchRecognize { table, .. } => {
                self.collect_table_factor(table, target_id, ctes, scope, ordered_sources, emit_edges);
            }
            TableFactor::TableFunction { expr, .. } => {
                let mut sc = ExprScan::default();
                self.scan_expr(expr, ctes, &mut sc);
            }
            TableFactor::Function { args, .. } => {
                for a in args {
                    let arg_expr = match a {
                        FunctionArg::Named { arg, .. }
                        | FunctionArg::ExprNamed { arg, .. }
                        | FunctionArg::Unnamed(arg) => arg,
                    };
                    if let FunctionArgExpr::Expr(e) = arg_expr {
                        let mut sc = ExprScan::default();
                        self.scan_expr(e, ctes, &mut sc);
                    }
                }
            }
            TableFactor::UNNEST { array_exprs, .. } => {
                for e in array_exprs {
                    let mut sc = ExprScan::default();
                    self.scan_expr(e, ctes, &mut sc);
                }
            }
            _ => {}
        }
    }

    fn collect_table_with_joins(
        &mut self,
        twj: &TableWithJoins,
        target_id: &str,
        ctes: &HashMap<String, String>,
        scope: &mut BTreeMap<String, SourceBinding>,
        ordered_sources: &mut Vec<String>,
        emit_edges: bool,
    ) {
        self.collect_table_factor(&twj.relation, target_id, ctes, scope, ordered_sources, emit_edges);
        for join in &twj.joins {
            self.collect_table_factor(&join.relation, target_id, ctes, scope, ordered_sources, emit_edges);
            let constraint = match &join.join_operator {
                JoinOperator::Inner(c)
                | JoinOperator::LeftOuter(c)
                | JoinOperator::RightOuter(c)
                | JoinOperator::FullOuter(c)
                | JoinOperator::Semi(c)
                | JoinOperator::LeftSemi(c)
                | JoinOperator::RightSemi(c)
                | JoinOperator::Anti(c)
                | JoinOperator::LeftAnti(c)
                | JoinOperator::RightAnti(c) => Some(c),
                _ => None,
            };
            if let Some(JoinConstraint::On(e)) = constraint {
                let mut sc = ExprScan::default();
                self.scan_expr(e, ctes, &mut sc);
            }
        }
    }

    fn resolve_col_origins(
        &self,
        scope: &BTreeMap<String, SourceBinding>,
        ordered_sources: &[String],
        qual: Option<&str>,
        col: &str,
        tx: &str,
    ) -> Vec<(String, String, String)> {
        let mut results = Vec::new();
        let resolve_from_binding = |b: &SourceBinding| -> Vec<(String, String, String)> {
            match b {
                SourceBinding::Node(src_id) => vec![(src_id.clone(), col.to_string(), tx.to_string())],
                SourceBinding::Subquery { col_origins, .. } => {
                    if let Some(mapped) = col_origins.get(&col.to_lowercase()) {
                        mapped
                            .iter()
                            .map(|(s, sc, orig_tx)| {
                                let final_tx = if orig_tx == "direct" { tx } else { orig_tx.as_str() };
                                (s.clone(), sc.clone(), final_tx.to_string())
                            })
                            .collect()
                    } else {
                        Vec::new()
                    }
                }
            }
        };

        if let Some(q) = qual {
            let q_low = q.to_lowercase();
            if let Some(b) = scope.get(&q_low) {
                results.extend(resolve_from_binding(b));
            }
            return results;
        }

        // Unqualified: search subqueries / nodes with known matching column first.
        let mut seen_nodes = HashSet::new();
        for b in scope.values() {
            match b {
                SourceBinding::Subquery { col_origins, out_cols } => {
                    if col_origins.contains_key(&col.to_lowercase())
                        || out_cols.iter().any(|c| c.name.eq_ignore_ascii_case(col))
                    {
                        results.extend(resolve_from_binding(b));
                    }
                }
                SourceBinding::Node(nid) => {
                    if seen_nodes.insert(nid.clone()) {
                        if let Some(node) = self.nodes.get(nid) {
                            if node.columns.iter().any(|c| c.name.eq_ignore_ascii_case(col)) {
                                results.push((nid.clone(), col.to_string(), tx.to_string()));
                            }
                        }
                    }
                }
            }
        }
        if results.is_empty() && ordered_sources.len() == 1 {
            results.push((ordered_sources[0].clone(), col.to_string(), tx.to_string()));
        } else if results.is_empty() && scope.len() == 1 {
            if let Some(only) = scope.values().next() {
                results.extend(resolve_from_binding(only));
            }
        }
        results
    }

    pub(crate) fn analyze_query(
        &mut self,
        query: &Query,
        target_id: &str,
        outer_ctes: &HashMap<String, String>,
        target_col_overrides: &[String],
        emit_edges: bool,
    ) -> (Vec<ColumnInfo>, ColOriginMap) {
        let mut local_ctes = outer_ctes.clone();
        if let Some(with) = &query.with {
            for cte in &with.cte_tables {
                let cte_name = clean_ident(&cte.alias.name.value);
                if cte_name.is_empty() {
                    continue;
                }
                let cte_id = self.register_cte_node(target_id, &cte_name, Vec::new());
                let cte_col_overrides: Vec<String> = cte
                    .alias
                    .columns
                    .iter()
                    .map(|c| clean_ident(&c.name.value))
                    .collect();
                let (cte_cols, _) =
                    self.analyze_query(&cte.query, &cte_id, &local_ctes, &cte_col_overrides, true);
                if !cte_cols.is_empty() {
                    if let Some(node) = self.nodes.get_mut(&cte_id) {
                        node.columns = merge_columns(&node.columns, &cte_cols);
                    }
                }
                local_ctes.insert(cte_name.to_lowercase(), cte_id);
            }
        }

        self.analyze_set_expr(&query.body, target_id, &local_ctes, target_col_overrides, emit_edges)
    }

    fn analyze_set_expr(
        &mut self,
        body: &SetExpr,
        target_id: &str,
        ctes: &HashMap<String, String>,
        target_col_overrides: &[String],
        emit_edges: bool,
    ) -> (Vec<ColumnInfo>, ColOriginMap) {
        match body {
            SetExpr::Select(sel) => self.analyze_select(sel, target_id, ctes, target_col_overrides, emit_edges),
            SetExpr::Query(q) => self.analyze_query(q, target_id, ctes, target_col_overrides, emit_edges),
            SetExpr::SetOperation { left, right, .. } => {
                let (left_cols, mut left_origins) =
                    self.analyze_set_expr(left, target_id, ctes, target_col_overrides, emit_edges);
                let (_right_cols, right_origins) =
                    self.analyze_set_expr(right, target_id, ctes, target_col_overrides, emit_edges);
                for (k, v) in right_origins {
                    left_origins.entry(k).or_default().extend(v);
                }
                (left_cols, left_origins)
            }
            _ => (Vec::new(), HashMap::new()),
        }
    }

    fn analyze_select(
        &mut self,
        sel: &Select,
        target_id: &str,
        ctes: &HashMap<String, String>,
        target_col_overrides: &[String],
        emit_edges: bool,
    ) -> (Vec<ColumnInfo>, ColOriginMap) {
        let mut scope: BTreeMap<String, SourceBinding> = BTreeMap::new();
        let mut ordered_sources: Vec<String> = Vec::new();
        for twj in &sel.from {
            self.collect_table_with_joins(twj, target_id, ctes, &mut scope, &mut ordered_sources, emit_edges);
        }

        if let Some(w) = &sel.selection {
            let mut sc = ExprScan::default();
            self.scan_expr(w, ctes, &mut sc);
        }
        if let Some(p) = &sel.prewhere {
            let mut sc = ExprScan::default();
            self.scan_expr(p, ctes, &mut sc);
        }
        if let Some(h) = &sel.having {
            let mut sc = ExprScan::default();
            self.scan_expr(h, ctes, &mut sc);
        }
        if let GroupByExpr::Expressions(exprs, _) = &sel.group_by {
            for e in exprs {
                let mut sc = ExprScan::default();
                self.scan_expr(e, ctes, &mut sc);
            }
        }

        let mut out_cols: Vec<ColumnInfo> = Vec::new();
        let mut col_origins: ColOriginMap = HashMap::new();

        for (idx, item) in sel.projection.iter().enumerate() {
            match item {
                SelectItem::Wildcard(_) => {
                    let mut expanded = Vec::new();
                    let mut seen_ids = HashSet::new();
                    for b in scope.values() {
                        match b {
                            SourceBinding::Subquery { out_cols: scols, .. } => {
                                for c in scols {
                                    expanded.push((None, b.clone(), c.clone()));
                                }
                            }
                            SourceBinding::Node(nid) => {
                                if seen_ids.insert(nid.clone()) {
                                    if let Some(nd) = self.nodes.get(nid) {
                                        for c in &nd.columns {
                                            expanded.push((Some(nid.clone()), b.clone(), c.clone()));
                                        }
                                    }
                                }
                            }
                        }
                    }
                    for (src_nid_opt, binding, cinfo) in expanded {
                        let out_name = cinfo.name.clone();
                        let col_low = out_name.to_lowercase();
                        out_cols.push(ColumnInfo {
                            name: out_name.clone(),
                            data_type: cinfo.data_type.clone(),
                            ..Default::default()
                        });
                        match (&src_nid_opt, binding) {
                            (Some(src_id), _) => {
                                col_origins.entry(col_low).or_default().push((
                                    src_id.clone(),
                                    cinfo.name.clone(),
                                    "direct".to_string(),
                                ));
                                if emit_edges && !target_id.is_empty() {
                                    self.add_edge(
                                        src_id,
                                        target_id,
                                        EdgeKind::Dependency,
                                        vec![ColumnMapping {
                                            source_column: cinfo.name,
                                            target_column: out_name,
                                            transform: "direct".to_string(),
                                        }],
                                    );
                                }
                            }
                            (None, SourceBinding::Subquery { col_origins: sq_map, .. }) => {
                                if let Some(origins) = sq_map.get(&col_low) {
                                    col_origins.entry(col_low).or_default().extend(origins.clone());
                                    if emit_edges && !target_id.is_empty() {
                                        for (sid, scol, tx) in origins {
                                            self.add_edge(
                                                sid,
                                                target_id,
                                                EdgeKind::Dependency,
                                                vec![ColumnMapping {
                                                    source_column: scol.clone(),
                                                    target_column: out_name.clone(),
                                                    transform: tx.clone(),
                                                }],
                                            );
                                        }
                                    }
                                }
                            }
                            _ => {}
                        }
                    }
                }
                SelectItem::QualifiedWildcard(obj, _) => {
                    let qual = obj
                        .0
                        .last()
                        .map(|i| clean_ident(&i.value).to_lowercase())
                        .unwrap_or_default();
                    if let Some(binding) = scope.get(&qual).cloned() {
                        match binding {
                            SourceBinding::Node(src_id) => {
                                let cols_clone = self
                                    .nodes
                                    .get(&src_id)
                                    .map(|n| n.columns.clone())
                                    .unwrap_or_default();
                                for cinfo in cols_clone {
                                    out_cols.push(ColumnInfo {
                                        name: cinfo.name.clone(),
                                        data_type: cinfo.data_type.clone(),
                                        ..Default::default()
                                    });
                                    col_origins.entry(cinfo.name.to_lowercase()).or_default().push((
                                        src_id.clone(),
                                        cinfo.name.clone(),
                                        "direct".to_string(),
                                    ));
                                    if emit_edges && !target_id.is_empty() {
                                        self.add_edge(
                                            &src_id,
                                            target_id,
                                            EdgeKind::Dependency,
                                            vec![ColumnMapping {
                                                source_column: cinfo.name.clone(),
                                                target_column: cinfo.name,
                                                transform: "direct".to_string(),
                                            }],
                                        );
                                    }
                                }
                            }
                            SourceBinding::Subquery {
                                out_cols: sq_cols,
                                col_origins: sq_map,
                            } => {
                                for cinfo in sq_cols {
                                    let low = cinfo.name.to_lowercase();
                                    out_cols.push(cinfo.clone());
                                    if let Some(origins) = sq_map.get(&low) {
                                        col_origins.entry(low).or_default().extend(origins.clone());
                                        if emit_edges && !target_id.is_empty() {
                                            for (sid, scol, tx) in origins {
                                                self.add_edge(
                                                    sid,
                                                    target_id,
                                                    EdgeKind::Dependency,
                                                    vec![ColumnMapping {
                                                        source_column: scol.clone(),
                                                        target_column: cinfo.name.clone(),
                                                        transform: tx.clone(),
                                                    }],
                                                );
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                SelectItem::UnnamedExpr(expr) | SelectItem::ExprWithAlias { expr, .. } => {
                    let alias_ident = match item {
                        SelectItem::ExprWithAlias { alias, .. } => Some(clean_ident(&alias.value)),
                        _ => None,
                    };
                    let mut sc = ExprScan::default();
                    self.scan_expr(expr, ctes, &mut sc);

                    let inferred_name = target_col_overrides
                        .get(idx)
                        .filter(|s| !s.is_empty())
                        .cloned()
                        .or(alias_ident)
                        .or_else(|| match expr {
                            Expr::Identifier(i) => Some(clean_ident(&i.value)),
                            Expr::CompoundIdentifier(parts) => {
                                parts.last().map(|i| clean_ident(&i.value))
                            }
                            _ => None,
                        })
                        .unwrap_or_default();

                    if !inferred_name.is_empty() {
                        out_cols.push(ColumnInfo {
                            name: inferred_name.clone(),
                            ..Default::default()
                        });
                    }

                    let tx = if sc.has_agg {
                        "aggregation"
                    } else if sc.has_expr_ops || sc.cols.len() > 1 {
                        "expression"
                    } else {
                        "direct"
                    };

                    if !inferred_name.is_empty() {
                        let out_low = inferred_name.to_lowercase();
                        for (qual, col) in sc.cols {
                            let resolved = self.resolve_col_origins(
                                &scope,
                                &ordered_sources,
                                qual.as_deref(),
                                &col,
                                tx,
                            );
                            for (sid, scol, final_tx) in resolved {
                                col_origins.entry(out_low.clone()).or_default().push((
                                    sid.clone(),
                                    scol.clone(),
                                    final_tx.clone(),
                                ));
                                if emit_edges && !target_id.is_empty() {
                                    self.add_edge(
                                        &sid,
                                        target_id,
                                        EdgeKind::Dependency,
                                        vec![ColumnMapping {
                                            source_column: scol,
                                            target_column: inferred_name.clone(),
                                            transform: final_tx,
                                        }],
                                    );
                                }
                            }
                        }
                    }
                }
            }
        }

        if target_col_overrides.len() > out_cols.len() {
            for extra in &target_col_overrides[out_cols.len()..] {
                if !extra.is_empty() {
                    out_cols.push(ColumnInfo {
                        name: extra.clone(),
                        ..Default::default()
                    });
                }
            }
        }

        (out_cols, col_origins)
    }

    fn process_statement(&mut self, stmt: &Statement, raw_stmt: &str) {
        match stmt {
            Statement::Use(u) => match u {
                Use::Catalog(n) | Use::Database(n) | Use::Object(n) => {
                    let parts = object_parts(n);
                    if let Some(db) = parts.last() {
                        self.current_db = db.clone();
                    }
                }
                Use::Schema(n) => {
                    let parts = object_parts(n);
                    if parts.len() >= 2 {
                        self.current_db = parts[parts.len() - 2].clone();
                        self.current_schema = parts[parts.len() - 1].clone();
                    } else if let Some(s) = parts.first() {
                        self.current_schema = s.clone();
                    }
                }
                _ => {}
            },
            Statement::SetVariable {
                variables, value, ..
            } => {
                if let Some(first_var) = variables.first() {
                    let vname = object_parts(first_var).join(".").to_lowercase();
                    let first_val = value.iter().find_map(|e| match e {
                        Expr::Value(Value::SingleQuotedString(s) | Value::DoubleQuotedString(s)) => {
                            let clean = clean_ident(s);
                            if clean.starts_with('$') { None } else { Some(clean) }
                        }
                        Expr::Identifier(i) => {
                            let clean = clean_ident(&i.value);
                            if clean.starts_with('$') { None } else { Some(clean) }
                        }
                        _ => None,
                    });
                    if let Some(val) = first_val {
                        if vname == "search_path" || vname == "schema" || vname == "current_schema" {
                            self.current_schema = val;
                        } else if vname == "database" || vname == "catalog" {
                            self.current_db = val;
                        }
                    }
                }
            }
            Statement::CreateTable(ct) => self.process_create_table(ct, raw_stmt),
            Statement::CreateView {
                name,
                columns,
                query,
                materialized,
                temporary,
                comment,
                to,
                ..
            } => {
                let parts = object_parts(name);
                let ntype = if *materialized {
                    NodeType::MaterializedView
                } else {
                    NodeType::View
                };
                let overrides: Vec<String> = columns
                    .iter()
                    .map(|c| clean_ident(&c.name.value))
                    .collect();
                let explicit_cols: Vec<ColumnInfo> = overrides
                    .iter()
                    .map(|c| ColumnInfo {
                        name: c.clone(),
                        ..Default::default()
                    })
                    .collect();
                let target_id = self.register_node(
                    &parts,
                    ntype,
                    false,
                    Some(raw_stmt.to_string()),
                    comment.clone().unwrap_or_default(),
                    explicit_cols,
                    true,
                );
                if *materialized {
                    self.set_meta(&target_id, "materialized", "materialized_view");
                } else if *temporary {
                    self.set_meta(&target_id, "materialized", "temp_view");
                } else {
                    self.set_meta(&target_id, "materialized", "view");
                }
                let (qcols, _) =
                    self.analyze_query(query, &target_id, &HashMap::new(), &overrides, true);
                if !qcols.is_empty() {
                    if let Some(nd) = self.nodes.get_mut(&target_id) {
                        nd.columns = merge_columns(&nd.columns, &qcols);
                    }
                }
                if let Some(to_name) = to {
                    let dst_id = self.register_node(
                        &object_parts(to_name),
                        NodeType::Table,
                        true,
                        None,
                        String::new(),
                        Vec::new(),
                        true,
                    );
                    let mappings: Vec<ColumnMapping> = self
                        .nodes
                        .get(&target_id)
                        .map(|n| {
                            n.columns
                                .iter()
                                .map(|c| ColumnMapping {
                                    source_column: c.name.clone(),
                                    target_column: c.name.clone(),
                                    transform: "direct".to_string(),
                                })
                                .collect()
                        })
                        .unwrap_or_default();
                    self.add_edge(&target_id, &dst_id, EdgeKind::Dependency, mappings);
                }
            }
            Statement::AlterTable {
                name, operations, ..
            } => {
                let target_id = self.resolve_dependency(name, &HashMap::new());
                let mut added_cols = Vec::new();
                for op in operations {
                    match op {
                        AlterTableOperation::AddConstraint(c) => {
                            self.apply_table_constraints(std::slice::from_ref(c), &mut added_cols, &target_id);
                        }
                        AlterTableOperation::AddColumn { column_def, .. } => {
                            let info = self.column_def_to_info(column_def, &target_id);
                            added_cols.push(info);
                        }
                        _ => {}
                    }
                }
                if !added_cols.is_empty() {
                    if let Some(nd) = self.nodes.get_mut(&target_id) {
                        nd.columns = merge_columns(&nd.columns, &added_cols);
                    }
                }
            }
            Statement::Insert(ins) => self.process_insert(ins, raw_stmt),
            Statement::Update {
                table,
                assignments,
                from,
                selection,
                ..
            } => {
                let mut target_id = String::new();
                if let TableFactor::Table { name, .. } = &table.relation {
                    target_id = self.register_node(
                        &object_parts(name),
                        NodeType::Table,
                        false,
                        Some(raw_stmt.to_string()),
                        String::new(),
                        Vec::new(),
                        true,
                    );
                }
                let mut scope = BTreeMap::new();
                let mut ordered = Vec::new();
                if let TableFactor::Table { name, alias, .. } = &table.relation {
                    if !target_id.is_empty() {
                        let base = object_parts(name).last().cloned().unwrap_or_default().to_lowercase();
                        if let Some(a) = alias {
                            scope.insert(clean_ident(&a.name.value).to_lowercase(), SourceBinding::Node(target_id.clone()));
                        }
                        if !base.is_empty() {
                            scope.insert(base, SourceBinding::Node(target_id.clone()));
                        }
                    }
                }
                for j in &table.joins {
                    self.collect_table_factor(&j.relation, &target_id, &HashMap::new(), &mut scope, &mut ordered, true);
                }
                if let Some(fr) = from {
                    self.collect_table_with_joins(fr, &target_id, &HashMap::new(), &mut scope, &mut ordered, true);
                }
                for a in assignments {
                    let mut sc = ExprScan::default();
                    self.scan_expr(&a.value, &HashMap::new(), &mut sc);
                    let tgt_col = match &a.target {
                        AssignmentTarget::ColumnName(n) => object_parts(n).last().cloned().unwrap_or_default(),
                        AssignmentTarget::Tuple(v) => v.first().and_then(|n| object_parts(n).last().cloned()).unwrap_or_default(),
                    };
                    if !tgt_col.is_empty() && !target_id.is_empty() {
                        let tx = if sc.has_agg { "aggregation" } else if sc.has_expr_ops { "expression" } else { "direct" };
                        for (q, c) in sc.cols {
                            for (sid, scol, ftx) in self.resolve_col_origins(&scope, &ordered, q.as_deref(), &c, tx) {
                                self.add_edge(
                                    &sid,
                                    &target_id,
                                    EdgeKind::Dependency,
                                    vec![ColumnMapping {
                                        source_column: scol,
                                        target_column: tgt_col.clone(),
                                        transform: ftx,
                                    }],
                                );
                            }
                        }
                    }
                }
                if let Some(w) = selection {
                    let mut sc = ExprScan::default();
                    self.scan_expr(w, &HashMap::new(), &mut sc);
                }
            }
            Statement::Delete(del) => self.process_delete(del, raw_stmt),
            Statement::Merge {
                table,
                source,
                on,
                clauses,
                ..
            } => {
                let target_id = if let TableFactor::Table { name, .. } = table {
                    self.register_node(
                        &object_parts(name),
                        NodeType::Table,
                        false,
                        Some(raw_stmt.to_string()),
                        String::new(),
                        Vec::new(),
                        true,
                    )
                } else {
                    String::new()
                };
                if !target_id.is_empty() {
                    self.set_meta(&target_id, "incremental_strategy", "merge");
                    self.set_meta_if_empty(&target_id, "materialized", "incremental");
                }
                let mut scope = BTreeMap::new();
                let mut ordered = Vec::new();
                self.collect_table_factor(source, &target_id, &HashMap::new(), &mut scope, &mut ordered, true);
                let mut sc_on = ExprScan::default();
                self.scan_expr(on, &HashMap::new(), &mut sc_on);
                let mut added_cols = Vec::new();
                for clause in clauses {
                    if let Some(pred) = &clause.predicate {
                        let mut sc = ExprScan::default();
                        self.scan_expr(pred, &HashMap::new(), &mut sc);
                    }
                    match &clause.action {
                        MergeAction::Update { assignments } => {
                            for a in assignments {
                                let mut sc = ExprScan::default();
                                self.scan_expr(&a.value, &HashMap::new(), &mut sc);
                                let tgt_col = match &a.target {
                                    AssignmentTarget::ColumnName(n) => {
                                        object_parts(n).last().cloned().unwrap_or_default()
                                    }
                                    AssignmentTarget::Tuple(v) => v
                                        .first()
                                        .and_then(|n| object_parts(n).last().cloned())
                                        .unwrap_or_default(),
                                };
                                if !tgt_col.is_empty() && !target_id.is_empty() {
                                    added_cols.push(ColumnInfo {
                                        name: tgt_col.clone(),
                                        ..Default::default()
                                    });
                                    let tx = if sc.has_agg {
                                        "aggregation"
                                    } else if sc.has_expr_ops {
                                        "expression"
                                    } else {
                                        "direct"
                                    };
                                    for (q, c) in sc.cols {
                                        for (sid, scol, ftx) in self.resolve_col_origins(
                                            &scope,
                                            &ordered,
                                            q.as_deref(),
                                            &c,
                                            tx,
                                        ) {
                                            self.add_edge(
                                                &sid,
                                                &target_id,
                                                EdgeKind::Dependency,
                                                vec![ColumnMapping {
                                                    source_column: scol,
                                                    target_column: tgt_col.clone(),
                                                    transform: ftx,
                                                }],
                                            );
                                        }
                                    }
                                }
                            }
                        }
                        MergeAction::Insert(ins_expr) => {
                            if let MergeInsertKind::Values(vals) = &ins_expr.kind {
                                if let Some(row) = vals.rows.first() {
                                    for (idx, val_expr) in row.iter().enumerate() {
                                        let Some(col_ident) = ins_expr.columns.get(idx) else {
                                            continue;
                                        };
                                        let tgt_col = clean_ident(&col_ident.value);
                                        if tgt_col.is_empty() || target_id.is_empty() {
                                            continue;
                                        }
                                        added_cols.push(ColumnInfo {
                                            name: tgt_col.clone(),
                                            ..Default::default()
                                        });
                                        let mut sc = ExprScan::default();
                                        self.scan_expr(val_expr, &HashMap::new(), &mut sc);
                                        let tx = if sc.has_agg {
                                            "aggregation"
                                        } else if sc.has_expr_ops {
                                            "expression"
                                        } else {
                                            "direct"
                                        };
                                        for (q, c) in sc.cols {
                                            for (sid, scol, ftx) in self.resolve_col_origins(
                                                &scope,
                                                &ordered,
                                                q.as_deref(),
                                                &c,
                                                tx,
                                            ) {
                                                self.add_edge(
                                                    &sid,
                                                    &target_id,
                                                    EdgeKind::Dependency,
                                                    vec![ColumnMapping {
                                                        source_column: scol,
                                                        target_column: tgt_col.clone(),
                                                        transform: ftx,
                                                    }],
                                                );
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        MergeAction::Delete => {}
                    }
                }
                if !added_cols.is_empty() && !target_id.is_empty() {
                    if let Some(nd) = self.nodes.get_mut(&target_id) {
                        nd.columns = merge_columns(&nd.columns, &added_cols);
                    }
                }
            }
            Statement::CopyIntoSnowflake {
                into,
                from_stage,
                from_transformations,
                ..
            } => {
                let target_id = self.register_node(
                    &object_parts(into),
                    NodeType::Table,
                    false,
                    Some(raw_stmt.to_string()),
                    String::new(),
                    Vec::new(),
                    true,
                );
                let stage_raw = object_parts(from_stage).join(".");
                let stage_id = self.resolve_stage_ref(&stage_raw);
                self.add_edge(&stage_id, &target_id, EdgeKind::Dependency, Vec::new());
                if let Some(tr) = from_transformations {
                    let mut stage_cols = Vec::new();
                    let mut mappings = Vec::new();
                    for item in tr {
                        let src_col = item
                            .element
                            .as_ref()
                            .map(|i| clean_ident(&i.value))
                            .unwrap_or_else(|| format!("${}", item.file_col_num));
                        let tgt_col = item
                            .item_as
                            .as_ref()
                            .or(item.alias.as_ref())
                            .map(|i| clean_ident(&i.value))
                            .unwrap_or_else(|| src_col.clone());
                        if !tgt_col.is_empty() {
                            stage_cols.push(ColumnInfo {
                                name: tgt_col.clone(),
                                ..Default::default()
                            });
                            mappings.push(ColumnMapping {
                                source_column: src_col,
                                target_column: tgt_col,
                                transform: "expression".to_string(),
                            });
                        }
                    }
                    if !mappings.is_empty() {
                        self.add_edge(&stage_id, &target_id, EdgeKind::Dependency, mappings);
                    }
                    if !stage_cols.is_empty() {
                        if let Some(nd) = self.nodes.get_mut(&target_id) {
                            nd.columns = merge_columns(&nd.columns, &stage_cols);
                        }
                    }
                }
            }
            Statement::Comment {
                object_type,
                object_name,
                comment: Some(text),
                ..
            } => {
                let parts = object_parts(object_name);
                match object_type {
                    CommentObject::Table => {
                        let id = self.resolve_dependency(object_name, &HashMap::new());
                        if let Some(nd) = self.nodes.get_mut(&id) {
                            nd.description = text.clone();
                        }
                    }
                    CommentObject::Column if parts.len() >= 2 => {
                        let col_name = parts.last().unwrap().clone();
                        let tbl_parts = &parts[..parts.len() - 1];
                        let tbl_id = self.register_node(
                            tbl_parts,
                            NodeType::Table,
                            true,
                            None,
                            String::new(),
                            Vec::new(),
                            false,
                        );
                        if let Some(nd) = self.nodes.get_mut(&tbl_id) {
                            nd.columns = merge_columns(
                                &nd.columns,
                                &[ColumnInfo {
                                    name: col_name,
                                    description: text.clone(),
                                    ..Default::default()
                                }],
                            );
                        }
                    }
                    _ => {}
                }
            }
            Statement::Query(q) => {
                let _ = self.analyze_query(q, "", &HashMap::new(), &[], false);
            }
            _ => {}
        }
    }

    fn set_meta(&mut self, node_id: &str, key: &str, value: &str) {
        let trimmed = value.trim();
        if node_id.is_empty() || trimmed.is_empty() {
            return;
        }
        if let Some(nd) = self.nodes.get_mut(node_id) {
            nd.metadata
                .insert(key.to_string(), serde_json::Value::String(trimmed.to_string()));
        }
    }

    fn set_meta_if_empty(&mut self, node_id: &str, key: &str, value: &str) {
        let trimmed = value.trim();
        if node_id.is_empty() || trimmed.is_empty() {
            return;
        }
        if let Some(nd) = self.nodes.get_mut(node_id) {
            let empty = nd
                .metadata
                .get(key)
                .and_then(|v| v.as_str())
                .map(|s| s.trim().is_empty())
                .unwrap_or(true);
            if empty {
                nd.metadata
                    .insert(key.to_string(), serde_json::Value::String(trimmed.to_string()));
            }
        }
    }

    fn parse_ident_parts(raw: &str) -> Vec<String> {
        let trimmed = raw.trim().trim_end_matches(';').trim();
        let mut parts = Vec::new();
        let mut cur = String::new();
        let mut quote: Option<char> = None;
        for ch in trimmed.chars() {
            match quote {
                Some(q) => {
                    cur.push(ch);
                    if ch == q || (q == '[' && ch == ']') {
                        quote = None;
                    }
                }
                None => match ch {
                    '"' | '`' | '\'' => {
                        quote = Some(ch);
                        cur.push(ch);
                    }
                    '[' => {
                        quote = Some('[');
                        cur.push(ch);
                    }
                    '.' => {
                        let cleaned = clean_ident(&cur);
                        if !cleaned.is_empty() {
                            parts.push(cleaned);
                        }
                        cur.clear();
                    }
                    _ => cur.push(ch),
                },
            }
        }
        let cleaned = clean_ident(&cur);
        if !cleaned.is_empty() {
            parts.push(cleaned);
        }
        parts
    }

    fn resolve_stage_ref(&mut self, raw_stage: &str) -> String {
        let cleaned = raw_stage.trim().trim_end_matches('/');
        let has_at = cleaned.starts_with('@');
        let stripped = cleaned.trim_start_matches('@');
        let stripped_parts = Self::parse_ident_parts(stripped);
        let stripped_full = stripped_parts.join(".").to_lowercase();
        if !stripped_full.is_empty() {
            if let Some(id) = self.id_lookup.get(&stripped_full).cloned() {
                self.set_meta(&id, "materialized", "stage");
                return id;
            }
            if stripped_parts.len() == 1 {
                if let Some(cands) = self.base_index.get(&stripped_parts[0].to_lowercase()) {
                    let stage_cands: Vec<&String> = cands
                        .iter()
                        .filter(|cid| {
                            self.nodes
                                .get(*cid)
                                .map(|n| n.node_type == NodeType::Stage)
                                .unwrap_or(false)
                        })
                        .collect();
                    if stage_cands.len() == 1 {
                        return stage_cands[0].clone();
                    }
                }
            }
        }
        if has_at {
            let label = cleaned.to_string();
            let id = self.register_node(
                &[label],
                NodeType::Stage,
                true,
                None,
                String::new(),
                Vec::new(),
                false,
            );
            self.set_meta(&id, "materialized", "stage");
            id
        } else {
            let id = self.register_node(
                &stripped_parts,
                NodeType::Stage,
                true,
                None,
                String::new(),
                Vec::new(),
                stripped_parts.len() == 1,
            );
            self.set_meta(&id, "materialized", "stage");
            id
        }
    }

    fn find_top_level_kw(sql: &str, kw: &str) -> Option<usize> {
        let bytes = sql.as_bytes();
        let n = bytes.len();
        let kw_upper = kw.to_ascii_uppercase();
        let mut i = 0usize;
        let mut depth = 0usize;
        let mut in_single = false;
        let mut in_double = false;
        let mut in_backtick = false;
        let mut dollar_tag: Option<Vec<u8>> = None;

        while i < n {
            if let Some(tag) = &dollar_tag {
                if bytes[i] == b'$' && bytes[i..].starts_with(tag) {
                    i += tag.len();
                    dollar_tag = None;
                    continue;
                }
                i += 1;
                continue;
            }
            if in_single {
                if bytes[i] == b'\'' {
                    if i + 1 < n && bytes[i + 1] == b'\'' {
                        i += 2;
                        continue;
                    }
                    in_single = false;
                }
                i += 1;
                continue;
            }
            if in_double {
                if bytes[i] == b'"' {
                    in_double = false;
                }
                i += 1;
                continue;
            }
            if in_backtick {
                if bytes[i] == b'`' {
                    in_backtick = false;
                }
                i += 1;
                continue;
            }
            if bytes[i] == b'-' && i + 1 < n && bytes[i + 1] == b'-' {
                while i < n && bytes[i] != b'\n' {
                    i += 1;
                }
                continue;
            }
            if bytes[i] == b'/' && i + 1 < n && bytes[i + 1] == b'*' {
                i += 2;
                while i + 1 < n && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                    i += 1;
                }
                i = (i + 2).min(n);
                continue;
            }
            if bytes[i] == b'\'' {
                in_single = true;
                i += 1;
                continue;
            }
            if bytes[i] == b'"' {
                in_double = true;
                i += 1;
                continue;
            }
            if bytes[i] == b'`' {
                in_backtick = true;
                i += 1;
                continue;
            }
            if bytes[i] == b'$' {
                let mut j = i + 1;
                while j < n && (bytes[j].is_ascii_alphanumeric() || bytes[j] == b'_') {
                    j += 1;
                }
                if j < n && bytes[j] == b'$' {
                    dollar_tag = Some(bytes[i..=j].to_vec());
                    i = j + 1;
                    continue;
                }
            }
            if bytes[i] == b'(' {
                depth += 1;
                i += 1;
                continue;
            }
            if bytes[i] == b')' {
                depth = depth.saturating_sub(1);
                i += 1;
                continue;
            }
            if bytes[i].is_ascii_alphabetic() || bytes[i] == b'_' {
                let w_start = i;
                while i < n && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                    i += 1;
                }
                if depth == 0 && sql[w_start..i].eq_ignore_ascii_case(&kw_upper) {
                    return Some(w_start);
                }
                continue;
            }
            i += 1;
        }
        None
    }

    fn extract_body_text(after_as: &str) -> String {
        let trimmed = after_as.trim().trim_end_matches(';').trim();
        let mut inner = trimmed.to_string();
        // Dollar-quoted body: $$...$$ or $tag$...$tag$
        if let Some(after_dollar) = trimmed.strip_prefix('$') {
            if let Some(end_tag_pos) = after_dollar.find('$') {
                let tag = &trimmed[..=end_tag_pos + 1];
                let rest = &trimmed[tag.len()..];
                if let Some(close_pos) = rest.find(tag) {
                    inner = rest[..close_pos].trim().to_string();
                }
            }
        } else if let Some(after_quote) = trimmed.strip_prefix('\'') {
            // Single-quoted body: '...'
            let mut out = String::new();
            let chars: Vec<char> = after_quote.chars().collect();
            let mut i = 0;
            while i < chars.len() {
                if chars[i] == '\'' {
                    if i + 1 < chars.len() && chars[i + 1] == '\'' {
                        out.push('\'');
                        i += 2;
                        continue;
                    }
                    inner = out.trim().to_string();
                    break;
                }
                out.push(chars[i]);
                i += 1;
            }
        }
        // Outer BEGIN ... END block
        static BEGIN_END_RE: OnceLock<Regex> = OnceLock::new();
        let re = BEGIN_END_RE.get_or_init(|| Regex::new(r"(?is)^\s*BEGIN\b(.*)\bEND\b\s*;?\s*$").unwrap());
        if let Some(caps) = re.captures(&inner) {
            return caps[1].trim().to_string();
        }
        inner
    }

    fn extract_write_target_ident(raw_stmt: &str) -> Option<String> {
        static WRITE_RE: OnceLock<Regex> = OnceLock::new();
        let re = WRITE_RE.get_or_init(|| {
            Regex::new(
                r#"(?is)^(?:MERGE\s+(?:INTO\s+)?|INSERT\s+(?:OVERWRITE\s+)?(?:INTO\s+|TABLE\s+)?|COPY\s+INTO\s+|UPDATE\s+|CREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:TEMP|TEMPORARY|TRANSIENT|DYNAMIC|STREAMING|MATERIALIZED|SECURE|EXTERNAL|FOREIGN|ICEBERG|UNLOGGED|VOLATILE)\s+)*(?:TABLE|VIEW)\s+(?:IF\s+NOT\s+EXISTS\s+)?)([^\s(;]+)"#,
            )
            .unwrap()
        });
        let cleaned = strip_leading_sql_comments(raw_stmt);
        re.captures(cleaned).map(|c| c[1].trim().to_string())
    }

    fn try_handle_special_ddl(&mut self, raw_stmt: &str) -> bool {
        let cleaned = strip_leading_sql_comments(raw_stmt).trim().trim_end_matches(';').trim();
        if cleaned.is_empty() {
            return true;
        }

        // 1. COMMENT ON VIEW / MATERIALIZED VIEW (sqlparser 0.53 CommentObject lacks View variants)
        static COMMENT_VIEW_RE: OnceLock<Regex> = OnceLock::new();
        let cv_re = COMMENT_VIEW_RE.get_or_init(|| {
            Regex::new(r#"(?is)^COMMENT\s+ON\s+(MATERIALIZED\s+)?VIEW\s+([^\s]+)\s+IS\s+'((?:''|[^'])*)'$"#).unwrap()
        });
        if let Some(caps) = cv_re.captures(cleaned) {
            let is_mat = caps.get(1).is_some();
            let parts = Self::parse_ident_parts(&caps[2]);
            let desc = caps[3].replace("''", "'");
            let id = self.register_node(
                &parts,
                if is_mat { NodeType::MaterializedView } else { NodeType::View },
                true,
                None,
                desc.clone(),
                Vec::new(),
                parts.len() == 1,
            );
            if let Some(nd) = self.nodes.get_mut(&id) {
                nd.description = desc;
            }
            return true;
        }

        // 2. CREATE [OR REPLACE] [TEMP|TEMPORARY] STAGE
        static STAGE_RE: OnceLock<Regex> = OnceLock::new();
        let stage_re = STAGE_RE.get_or_init(|| {
            Regex::new(r#"(?is)^CREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:TEMP|TEMPORARY)\s+)?STAGE\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(;]+)"#).unwrap()
        });
        if let Some(caps) = stage_re.captures(cleaned) {
            let parts = Self::parse_ident_parts(&caps[1]);
            let stage_id = self.register_node(
                &parts,
                NodeType::Stage,
                false,
                Some(raw_stmt.to_string()),
                String::new(),
                Vec::new(),
                true,
            );
            self.set_meta(&stage_id, "materialized", "stage");
            static URL_RE: OnceLock<Regex> = OnceLock::new();
            let url_re = URL_RE.get_or_init(|| Regex::new(r#"(?is)\bURL\s*=\s*'([^']+)'"#).unwrap());
            if let Some(uc) = url_re.captures(cleaned) {
                let url = uc[1].trim().to_string();
                let ext_id = self.register_node(
                    &[url],
                    NodeType::External,
                    true,
                    None,
                    String::new(),
                    Vec::new(),
                    false,
                );
                self.add_edge(&ext_id, &stage_id, EdgeKind::Dependency, Vec::new());
            }
            return true;
        }

        // 3. CREATE [OR REPLACE] STREAM ... ON (EXTERNAL TABLE|TABLE|VIEW|STAGE) <src>
        static STREAM_RE: OnceLock<Regex> = OnceLock::new();
        let stream_re = STREAM_RE.get_or_init(|| {
            Regex::new(r#"(?is)^CREATE\s+(?:OR\s+REPLACE\s+)?STREAM\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(;]+)\s+ON\s+(EXTERNAL\s+TABLE|TABLE|VIEW|STAGE)\s+([^\s(;]+)"#).unwrap()
        });
        if let Some(caps) = stream_re.captures(cleaned) {
            let parts = Self::parse_ident_parts(&caps[1]);
            let stream_id = self.register_node(
                &parts,
                NodeType::Stream,
                false,
                Some(raw_stmt.to_string()),
                String::new(),
                Vec::new(),
                true,
            );
            self.set_meta(&stream_id, "materialized", "stream");
            let on_kind = caps[2].to_ascii_uppercase();
            let src_raw = caps[3].trim();
            let src_id = if on_kind == "STAGE" {
                self.resolve_stage_ref(src_raw)
            } else {
                let sp = Self::parse_ident_parts(src_raw);
                let stype = if on_kind == "VIEW" {
                    NodeType::View
                } else {
                    NodeType::Table
                };
                self.register_node(&sp, stype, true, None, String::new(), Vec::new(), sp.len() == 1)
            };
            self.add_edge(&src_id, &stream_id, EdgeKind::Dependency, Vec::new());
            return true;
        }

        // 4. CREATE [OR REPLACE] TASK ... AS <body_sql>
        static TASK_RE: OnceLock<Regex> = OnceLock::new();
        let task_re = TASK_RE.get_or_init(|| {
            Regex::new(r#"(?is)^CREATE\s+(?:OR\s+REPLACE\s+)?TASK\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(;]+)"#).unwrap()
        });
        if let Some(caps) = task_re.captures(cleaned) {
            let parts = Self::parse_ident_parts(&caps[1]);
            let task_id = self.register_node(
                &parts,
                NodeType::Task,
                false,
                Some(raw_stmt.to_string()),
                String::new(),
                Vec::new(),
                true,
            );
            self.set_meta(&task_id, "materialized", "task");
            let (header, body) = match Self::find_top_level_kw(cleaned, "AS") {
                Some(pos) => (&cleaned[..pos], cleaned[pos + 2..].trim()),
                None => (cleaned, ""),
            };
            static SCHED_RE: OnceLock<Regex> = OnceLock::new();
            let sched_re = SCHED_RE.get_or_init(|| Regex::new(r#"(?is)\bSCHEDULE\s*=\s*'([^']+)'"#).unwrap());
            if let Some(sc) = sched_re.captures(header) {
                self.set_meta(&task_id, "schedule", &sc[1]);
            }
            static AFTER_RE: OnceLock<Regex> = OnceLock::new();
            let after_re = AFTER_RE.get_or_init(|| {
                Regex::new(r#"(?is)\bAFTER\s+([^;]+?)(?:\b(?:WHEN|AS|COMMENT|WAREHOUSE|SCHEDULE|CONFIG|ALLOW_OVERLAPPING_EXECUTION|ERROR_INTEGRATION|SUSPEND_TASK_AFTER_NUM_FAILURES|USER_TASK_TIMEOUT_MS)\b|$)"#).unwrap()
            });
            if let Some(ac) = after_re.captures(header) {
                for raw_parent in ac[1].split(',') {
                    let pp = Self::parse_ident_parts(raw_parent);
                    if !pp.is_empty() {
                        let pid = self.register_node(
                            &pp,
                            NodeType::Task,
                            true,
                            None,
                            String::new(),
                            Vec::new(),
                            pp.len() == 1,
                        );
                        self.add_edge(&pid, &task_id, EdgeKind::Dependency, Vec::new());
                    }
                }
            }
            static HAS_DATA_RE: OnceLock<Regex> = OnceLock::new();
            let hd_re = HAS_DATA_RE.get_or_init(|| {
                Regex::new(r#"(?is)SYSTEM\$STREAM_HAS_DATA\s*\(\s*'([^']+)'\s*\)"#).unwrap()
            });
            for cap in hd_re.captures_iter(header) {
                let sp = Self::parse_ident_parts(&cap[1]);
                if !sp.is_empty() {
                    let sid = self.register_node(
                        &sp,
                        NodeType::Stream,
                        true,
                        None,
                        String::new(),
                        Vec::new(),
                        sp.len() == 1,
                    );
                    self.add_edge(&sid, &task_id, EdgeKind::Dependency, Vec::new());
                }
            }
            if !body.is_empty() {
                static CALL_RE: OnceLock<Regex> = OnceLock::new();
                let call_re = CALL_RE.get_or_init(|| Regex::new(r#"(?is)^CALL\s+([^\s(;]+)"#).unwrap());
                if let Some(cc) = call_re.captures(body) {
                    let pp = Self::parse_ident_parts(&cc[1]);
                    if !pp.is_empty() {
                        let pid = self.register_node(
                            &pp,
                            NodeType::Procedure,
                            true,
                            None,
                            String::new(),
                            Vec::new(),
                            pp.len() == 1,
                        );
                        self.add_edge(&task_id, &pid, EdgeKind::Dependency, Vec::new());
                    }
                } else {
                    for sub in split_sql_statements(body) {
                        if let Some(tgt_raw) = Self::extract_write_target_ident(&sub) {
                            let tp = Self::parse_ident_parts(&tgt_raw);
                            if !tp.is_empty() {
                                let tid = self.register_node(
                                    &tp,
                                    NodeType::Table,
                                    true,
                                    None,
                                    String::new(),
                                    Vec::new(),
                                    tp.len() == 1,
                                );
                                self.add_edge(&task_id, &tid, EdgeKind::Dependency, Vec::new());
                            }
                        }
                        self.process_raw_statement(&sub);
                    }
                }
            }
            return true;
        }

        // 5. CREATE [OR REPLACE] [REFRESH] (DYNAMIC TABLE | STREAMING TABLE) <name> ... AS <query>
        static DYN_RE: OnceLock<Regex> = OnceLock::new();
        let dyn_re = DYN_RE.get_or_init(|| {
            Regex::new(r#"(?is)^CREATE\s+(?:OR\s+REPLACE\s+)?(?:REFRESH\s+)?(DYNAMIC|STREAMING)\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(;]+)"#).unwrap()
        });
        if let Some(caps) = dyn_re.captures(cleaned) {
            let is_streaming = caps[1].eq_ignore_ascii_case("STREAMING");
            let mat = if is_streaming { "streaming_table" } else { "dynamic_table" };
            let parts = Self::parse_ident_parts(&caps[2]);
            let target_id = self.register_node(
                &parts,
                NodeType::DynamicTable,
                false,
                Some(raw_stmt.to_string()),
                String::new(),
                Vec::new(),
                true,
            );
            self.set_meta(&target_id, "materialized", mat);
            if let Some(as_pos) = Self::find_top_level_kw(cleaned, "AS") {
                let header = &cleaned[..as_pos];
                static LAG_RE: OnceLock<Regex> = OnceLock::new();
                let lag_re = LAG_RE.get_or_init(|| Regex::new(r#"(?is)\bTARGET_LAG\s*=\s*(?:'([^']+)'|(\w+))"#).unwrap());
                if let Some(lc) = lag_re.captures(header) {
                    let lag = lc.get(1).or(lc.get(2)).map(|m| m.as_str()).unwrap_or("");
                    self.set_meta(&target_id, "target_lag", lag);
                }
                let query_sql = cleaned[as_pos + 2..].trim();
                if !query_sql.is_empty() {
                    if let Ok(mut parsed) = parse_with_dialect(query_sql, self.dialect) {
                        if let Some(Statement::Query(q)) = parsed.pop() {
                            let (qcols, _) =
                                self.analyze_query(&q, &target_id, &HashMap::new(), &[], true);
                            if !qcols.is_empty() {
                                if let Some(nd) = self.nodes.get_mut(&target_id) {
                                    nd.columns = merge_columns(&nd.columns, &qcols);
                                }
                            }
                        }
                    } else if let Ok(mut parsed) = parse_with_dialect(query_sql, Dialect::Ansi) {
                        if let Some(Statement::Query(q)) = parsed.pop() {
                            let (qcols, _) =
                                self.analyze_query(&q, &target_id, &HashMap::new(), &[], true);
                            if !qcols.is_empty() {
                                if let Some(nd) = self.nodes.get_mut(&target_id) {
                                    nd.columns = merge_columns(&nd.columns, &qcols);
                                }
                            }
                        }
                    }
                }
            }
            return true;
        }

        // 6. CREATE [OR REPLACE] PROCEDURE <name>(...) ... AS <body_sql>
        static PROC_DDL_RE: OnceLock<Regex> = OnceLock::new();
        let proc_re = PROC_DDL_RE.get_or_init(|| {
            Regex::new(r#"(?is)^CREATE\s+(?:OR\s+REPLACE\s+)?PROCEDURE\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(;]+)"#).unwrap()
        });
        if let Some(caps) = proc_re.captures(cleaned) {
            let parts = Self::parse_ident_parts(&caps[1]);
            let proc_id = self.register_node(
                &parts,
                NodeType::Procedure,
                false,
                Some(raw_stmt.to_string()),
                String::new(),
                Vec::new(),
                true,
            );
            self.set_meta(&proc_id, "materialized", "procedure");
            static LANG_RE: OnceLock<Regex> = OnceLock::new();
            let lang_re = LANG_RE.get_or_init(|| Regex::new(r#"(?is)\bLANGUAGE\s+([a-zA-Z0-9_]+)"#).unwrap());
            let mut lang = lang_re
                .captures(cleaned)
                .map(|c| c[1].to_ascii_lowercase())
                .unwrap_or_default();
            let is_sql_lang = lang.is_empty()
                || matches!(lang.as_str(), "sql" | "plpgsql" | "tsql" | "plsql");
            if is_sql_lang {
                if let Some(as_pos) = Self::find_top_level_kw(cleaned, "AS") {
                    let body = Self::extract_body_text(&cleaned[as_pos + 2..]);
                    let inner_stmts = split_sql_statements(&body);
                    let mut parsed_any = false;
                    for sub in inner_stmts {
                        let trimmed_sub = strip_leading_sql_comments(&sub);
                        if trimmed_sub.is_empty() {
                            continue;
                        }
                        if let Some(tgt_raw) = Self::extract_write_target_ident(trimmed_sub) {
                            let tp = Self::parse_ident_parts(&tgt_raw);
                            if !tp.is_empty() {
                                let tid = self.register_node(
                                    &tp,
                                    NodeType::Table,
                                    true,
                                    None,
                                    String::new(),
                                    Vec::new(),
                                    tp.len() == 1,
                                );
                                self.add_edge(&proc_id, &tid, EdgeKind::Dependency, Vec::new());
                            }
                            parsed_any = true;
                        }
                        self.process_raw_statement(trimmed_sub);
                    }
                    if lang.is_empty() && parsed_any {
                        lang = "sql".to_string();
                    }
                }
            }
            if !lang.is_empty() {
                self.set_meta(&proc_id, "language", &lang);
            }
            return true;
        }

        // 7. CREATE [OR REPLACE] [TEMP|TEMPORARY] [SECURE] [TABLE] FUNCTION | MACRO [TABLE]
        static FUNC_DDL_RE: OnceLock<Regex> = OnceLock::new();
        let func_re = FUNC_DDL_RE.get_or_init(|| {
            Regex::new(r#"(?is)^CREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:TEMP|TEMPORARY|SECURE)\s+)*(?:(TABLE)\s+)?(FUNCTION|MACRO)\s+(?:(TABLE)\s+)?(?:IF\s+NOT\s+EXISTS\s+)?([^\s(;]+)"#).unwrap()
        });
        if let Some(caps) = func_re.captures(cleaned) {
            let is_macro = caps[2].eq_ignore_ascii_case("MACRO");
            static RETURNS_TBL_RE: OnceLock<Regex> = OnceLock::new();
            let rt_re = RETURNS_TBL_RE.get_or_init(|| Regex::new(r"(?is)\bRETURNS\s+TABLE\b").unwrap());
            let is_table_fn = caps.get(1).is_some()
                || caps.get(3).is_some()
                || rt_re.is_match(cleaned);
            let mat = if is_macro {
                "macro"
            } else if is_table_fn {
                "table_function"
            } else {
                "function"
            };
            let parts = Self::parse_ident_parts(&caps[4]);
            let fn_id = self.register_node(
                &parts,
                NodeType::Function,
                false,
                Some(raw_stmt.to_string()),
                String::new(),
                Vec::new(),
                true,
            );
            self.set_meta(&fn_id, "materialized", mat);
            static LANG_RE: OnceLock<Regex> = OnceLock::new();
            let lang_re = LANG_RE.get_or_init(|| Regex::new(r#"(?is)\bLANGUAGE\s+([a-zA-Z0-9_]+)"#).unwrap());
            let lang = lang_re
                .captures(cleaned)
                .map(|c| c[1].to_ascii_lowercase())
                .unwrap_or_default();
            if !lang.is_empty() {
                self.set_meta(&fn_id, "language", &lang);
            }
            let is_sql_lang = lang.is_empty() || matches!(lang.as_str(), "sql" | "plpgsql" | "duckdb");
            if is_sql_lang {
                let body_opt = Self::find_top_level_kw(cleaned, "AS")
                    .or_else(|| Self::find_top_level_kw(cleaned, "RETURN"))
                    .map(|p| {
                        let skip = if cleaned[p..].to_ascii_uppercase().starts_with("RETURN") {
                            6
                        } else {
                            2
                        };
                        Self::extract_body_text(&cleaned[p + skip..])
                    });
                if let Some(body) = body_opt {
                    let b = body.trim().trim_end_matches(';').trim();
                    let upper_b = b.to_ascii_uppercase();
                    if upper_b.starts_with("SELECT")
                        || upper_b.starts_with("WITH")
                        || upper_b.starts_with("(SELECT")
                        || upper_b.starts_with("(WITH")
                        || upper_b.contains(" FROM ")
                    {
                        let inner_q = if b.starts_with('(') && b.ends_with(')') {
                            &b[1..b.len() - 1]
                        } else {
                            b
                        };
                        if let Ok(mut parsed) = parse_with_dialect(inner_q, self.dialect) {
                            if let Some(Statement::Query(q)) = parsed.pop() {
                                let _ = self.analyze_query(&q, &fn_id, &HashMap::new(), &[], true);
                            }
                        } else if let Ok(mut parsed) = parse_with_dialect(inner_q, Dialect::Ansi) {
                            if let Some(Statement::Query(q)) = parsed.pop() {
                                let _ = self.analyze_query(&q, &fn_id, &HashMap::new(), &[], true);
                            }
                        }
                    }
                }
            }
            return true;
        }

        // 8. CREATE [OR REPLACE] SECURE [MATERIALIZED] VIEW <name> AS <query>
        static SEC_VIEW_RE: OnceLock<Regex> = OnceLock::new();
        let sec_re = SEC_VIEW_RE.get_or_init(|| {
            Regex::new(r#"(?is)^(CREATE\s+(?:OR\s+REPLACE\s+)?)(SECURE\s+)((?:MATERIALIZED\s+)?VIEW\b.*)$"#).unwrap()
        });
        if let Some(caps) = sec_re.captures(cleaned) {
            let is_mat = caps[3].to_ascii_uppercase().starts_with("MATERIALIZED");
            let normalized = format!("{}{}", &caps[1], &caps[3]);
            static NAME_RE: OnceLock<Regex> = OnceLock::new();
            let nm_re = NAME_RE.get_or_init(|| Regex::new(r#"(?is)^(?:MATERIALIZED\s+)?VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(;]+)"#).unwrap());
            let target_id = if let Some(nc) = nm_re.captures(&caps[3]) {
                let parts = Self::parse_ident_parts(&nc[1]);
                self.register_node(
                    &parts,
                    if is_mat { NodeType::MaterializedView } else { NodeType::View },
                    false,
                    Some(raw_stmt.to_string()),
                    String::new(),
                    Vec::new(),
                    true,
                )
            } else {
                String::new()
            };
            self.process_normalized_statement(&normalized, raw_stmt);
            if !target_id.is_empty() {
                self.set_meta(
                    &target_id,
                    "materialized",
                    if is_mat { "materialized_view" } else { "secure_view" },
                );
                self.set_meta(&target_id, "secure", "true");
            }
            return true;
        }

        // 9. CREATE [OR REPLACE] (FOREIGN|ICEBERG|UNLOGGED) TABLE <name> ...
        static SPEC_TBL_RE: OnceLock<Regex> = OnceLock::new();
        let st_re = SPEC_TBL_RE.get_or_init(|| {
            Regex::new(r#"(?is)^(CREATE\s+(?:OR\s+REPLACE\s+)?)(FOREIGN|ICEBERG|UNLOGGED)\s+(TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(;]+).*)$"#).unwrap()
        });
        if let Some(caps) = st_re.captures(cleaned) {
            let modifier = caps[2].to_ascii_lowercase();
            let mat = match modifier.as_str() {
                "foreign" => "foreign_table",
                "iceberg" => "iceberg_table",
                _ => "unlogged_table",
            };
            let parts = Self::parse_ident_parts(&caps[4]);
            let target_id = self.register_node(
                &parts,
                NodeType::Table,
                false,
                Some(raw_stmt.to_string()),
                String::new(),
                Vec::new(),
                true,
            );
            self.set_meta(&target_id, "materialized", mat);
            if modifier == "foreign" {
                static SRV_RE: OnceLock<Regex> = OnceLock::new();
                let srv_re = SRV_RE.get_or_init(|| Regex::new(r#"(?is)\bSERVER\s+([^\s(;]+)"#).unwrap());
                if let Some(sc) = srv_re.captures(cleaned) {
                    self.set_meta(&target_id, "foreign_server", &clean_ident(&sc[1]));
                }
            }
            self.attach_location_dep(cleaned, &target_id);
            let normalized = format!("{}{}", &caps[1], &caps[3]);
            // Strip trailing FDW SERVER ... OPTIONS (...) if needed for AST column parse
            static STRIP_SRV_RE: OnceLock<Regex> = OnceLock::new();
            let strip_srv_re = STRIP_SRV_RE.get_or_init(|| Regex::new(r#"(?is)\s+SERVER\s+[^\s(;]+.*$"#).unwrap());
            let norm_clean = strip_srv_re.replace(&normalized, "").to_string();
            self.process_normalized_statement(&norm_clean, raw_stmt);
            return true;
        }

        // 10. CREATE [OR REPLACE] EXTERNAL TABLE ... LOCATION @stage|'s3://...' fallback
        static EXT_TBL_RE: OnceLock<Regex> = OnceLock::new();
        let ext_re = EXT_TBL_RE.get_or_init(|| {
            Regex::new(r#"(?is)^CREATE\s+(?:OR\s+REPLACE\s+)?EXTERNAL\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(;]+)"#).unwrap()
        });
        if let Some(caps) = ext_re.captures(cleaned) {
            let parts = Self::parse_ident_parts(&caps[1]);
            let target_id = self.register_node(
                &parts,
                NodeType::Table,
                false,
                Some(raw_stmt.to_string()),
                String::new(),
                Vec::new(),
                true,
            );
            self.set_meta(&target_id, "materialized", "external_table");
            self.attach_location_dep(cleaned, &target_id);
            self.process_normalized_statement(cleaned, raw_stmt);
            return true;
        }

        false
    }

    fn attach_location_dep(&mut self, sql: &str, target_id: &str) {
        static LOC_RE: OnceLock<Regex> = OnceLock::new();
        let loc_re = LOC_RE.get_or_init(|| {
            Regex::new(r#"(?is)\bLOCATION\s*=?\s*(@[\w."'`/\-]+|'[^']+')"#).unwrap()
        });
        if let Some(lc) = loc_re.captures(sql) {
            let raw_loc = lc[1].trim();
            if raw_loc.starts_with('@') {
                let stage_id = self.resolve_stage_ref(raw_loc);
                self.add_edge(&stage_id, target_id, EdgeKind::Dependency, Vec::new());
            } else {
                let url = raw_loc.trim_matches('\'').trim().to_string();
                if !url.is_empty() {
                    let ext_id = self.register_node(
                        &[url],
                        NodeType::External,
                        true,
                        None,
                        String::new(),
                        Vec::new(),
                        false,
                    );
                    self.add_edge(&ext_id, target_id, EdgeKind::Dependency, Vec::new());
                }
            }
        }
    }

    fn process_normalized_statement(&mut self, normalized: &str, raw_stmt: &str) {
        if let Ok(stmts) = parse_with_dialect(normalized, self.dialect) {
            for s in stmts {
                self.process_statement(&s, raw_stmt);
            }
        } else if let Ok(stmts) = parse_with_dialect(normalized, Dialect::Ansi) {
            for s in stmts {
                self.process_statement(&s, raw_stmt);
            }
        }
    }

    fn process_raw_statement(&mut self, raw: &str) {
        if self.try_handle_special_ddl(raw) {
            return;
        }
        match parse_with_dialect(raw, self.dialect) {
            Ok(stmts) => {
                for s in stmts {
                    self.process_statement(&s, raw);
                }
            }
            Err(e) => {
                if let Ok(stmts) = parse_with_dialect(raw, Dialect::Ansi) {
                    for s in stmts {
                        self.process_statement(&s, raw);
                    }
                } else {
                    self.warnings.push(format!("Statement skipped: {e}"));
                }
            }
        }
    }

    fn process_create_table(&mut self, ct: &CreateTable, raw_stmt: &str) {
        let parts = object_parts(&ct.name);
        let desc = ct
            .comment
            .as_ref()
            .map(|c| format!("{c}"))
            .unwrap_or_default();
        let target_id = self.register_node(
            &parts,
            NodeType::Table,
            false,
            Some(raw_stmt.to_string()),
            desc,
            Vec::new(),
            true,
        );
        if ct.external {
            self.set_meta(&target_id, "materialized", "external_table");
        } else if ct.transient {
            self.set_meta(&target_id, "materialized", "transient_table");
        } else if ct.temporary || ct.volatile {
            self.set_meta(&target_id, "materialized", "temp_table");
        }
        if let Some(loc) = &ct.location {
            let loc_clean = loc.trim();
            if !loc_clean.is_empty() {
                if loc_clean.starts_with('@') {
                    let stage_id = self.resolve_stage_ref(loc_clean);
                    self.add_edge(&stage_id, &target_id, EdgeKind::Dependency, Vec::new());
                } else {
                    let ext_id = self.register_node(
                        &[loc_clean.to_string()],
                        NodeType::External,
                        true,
                        None,
                        String::new(),
                        Vec::new(),
                        false,
                    );
                    self.add_edge(&ext_id, &target_id, EdgeKind::Dependency, Vec::new());
                }
            }
        }
        let mut cols: Vec<ColumnInfo> = ct
            .columns
            .iter()
            .map(|c| self.column_def_to_info(c, &target_id))
            .collect();
        self.apply_table_constraints(&ct.constraints, &mut cols, &target_id);

        if let Some(like_name) = &ct.like {
            let src_id = self.resolve_dependency(like_name, &HashMap::new());
            self.add_edge(&src_id, &target_id, EdgeKind::Dependency, Vec::new());
        }
        if let Some(clone_name) = &ct.clone {
            let src_id = self.resolve_dependency(clone_name, &HashMap::new());
            self.add_edge(&src_id, &target_id, EdgeKind::Dependency, Vec::new());
        }
        if let Some(q) = &ct.query {
            let (qcols, _) = self.analyze_query(q, &target_id, &HashMap::new(), &[], true);
            cols = merge_columns(&cols, &qcols);
        }
        if !cols.is_empty() {
            if let Some(nd) = self.nodes.get_mut(&target_id) {
                nd.columns = merge_columns(&nd.columns, &cols);
            }
        }
    }

    fn process_insert(&mut self, ins: &Insert, raw_stmt: &str) {
        let target_id = self.register_node(
            &object_parts(&ins.table_name),
            NodeType::Table,
            false,
            Some(raw_stmt.to_string()),
            String::new(),
            Vec::new(),
            true,
        );
        static UPSERT_RE: OnceLock<Regex> = OnceLock::new();
        let upsert_re = UPSERT_RE.get_or_init(|| {
            Regex::new(r"(?is)\bON\s+CONFLICT\b.*\bDO\s+UPDATE\b|\bON\s+DUPLICATE\s+KEY\s+UPDATE\b")
                .unwrap()
        });
        if ins.overwrite {
            self.set_meta(&target_id, "incremental_strategy", "insert_overwrite");
            self.set_meta_if_empty(&target_id, "materialized", "incremental");
        } else if upsert_re.is_match(raw_stmt) {
            self.set_meta(&target_id, "incremental_strategy", "merge");
            self.set_meta_if_empty(&target_id, "materialized", "incremental");
        }
        let overrides: Vec<String> = ins.columns.iter().map(|c| clean_ident(&c.value)).collect();
        if let Some(source) = &ins.source {
            let (cols, _) =
                self.analyze_query(source, &target_id, &HashMap::new(), &overrides, true);
            if !cols.is_empty() {
                if let Some(nd) = self.nodes.get_mut(&target_id) {
                    nd.columns = merge_columns(&nd.columns, &cols);
                }
            }
        }
    }

    fn process_delete(&mut self, del: &Delete, raw_stmt: &str) {
        let from_tables = match &del.from {
            FromTable::WithFromKeyword(v) | FromTable::WithoutKeyword(v) => v,
        };
        let mut target_id = String::new();
        for twj in from_tables {
            if let TableFactor::Table { name, .. } = &twj.relation {
                let tid = self.register_node(
                    &object_parts(name),
                    NodeType::Table,
                    false,
                    Some(raw_stmt.to_string()),
                    String::new(),
                    Vec::new(),
                    true,
                );
                if target_id.is_empty() {
                    target_id = tid;
                }
            }
        }
        if let Some(using) = &del.using {
            let mut scope = BTreeMap::new();
            let mut ordered = Vec::new();
            for twj in using {
                self.collect_table_with_joins(twj, &target_id, &HashMap::new(), &mut scope, &mut ordered, true);
            }
        }
        if let Some(w) = &del.selection {
            let mut sc = ExprScan::default();
            self.scan_expr(w, &HashMap::new(), &mut sc);
        }
    }

    fn parse(mut self, content: &str) -> Result<DataFlowGraph, String> {
        static VALID_KW: OnceLock<Regex> = OnceLock::new();
        let valid_kw = VALID_KW.get_or_init(|| {
            Regex::new(r"(?i)\b(CREATE|SELECT|FROM|JOIN|INSERT|UPDATE|DELETE|MERGE|COPY|WITH|ALTER|COMMENT|USE|SET)\b").unwrap()
        });
        if content.trim().is_empty() || !valid_kw.is_match(content) {
            return Err("Invalid SQL: content is empty or contains no SQL keywords.".to_string());
        }

        let stmts_text = split_sql_statements(content);
        for raw in stmts_text {
            self.process_raw_statement(&raw);
        }

        let nodes: Vec<Node> = self.nodes.into_values().collect();
        let edges: Vec<Edge> = self
            .edges
            .into_iter()
            .map(|((source, target, kind), column_lineage)| Edge {
                source,
                target,
                kind,
                column_lineage,
            })
            .collect();

        let mut graph = DataFlowGraph {
            version: "2.1".to_string(),
            source: self.source_name,
            dialect: self.dialect,
            nodes,
            edges,
            warnings: self.warnings,
            stats: GraphStats::default(),
        };
        graph.stats = compute_stats(&graph);
        Ok(graph)
    }
}

pub fn parse_sql_ast(content: &str, dialect: Dialect, source_name: &str) -> Result<DataFlowGraph, String> {
    SqlBuilder::new(dialect, source_name.to_string()).parse(content)
}

pub(crate) fn extract_dbt_sql_lineage(
    sql: &str,
    dialect: Dialect,
    target_id: &str,
    surrogate_to_dbt_id: &HashMap<String, String>,
    known_node_cols: &HashMap<String, Vec<ColumnInfo>>,
) -> (Vec<ColumnInfo>, Vec<Node>, Vec<Edge>) {
    let mut builder = SqlBuilder::new(dialect, String::new());
    for (surrogate, real_id) in surrogate_to_dbt_id {
        let cols = known_node_cols.get(real_id).cloned().unwrap_or_default();
        let mut nd = Node::new(
            surrogate.clone(),
            surrogate.clone(),
            surrogate.clone(),
            NodeType::Table,
        );
        nd.columns = cols;
        builder
            .id_lookup
            .insert(surrogate.to_lowercase(), surrogate.clone());
        builder.nodes.insert(surrogate.clone(), nd);
    }

    let stmts = parse_with_dialect(sql, dialect)
        .or_else(|_| parse_with_dialect(sql, Dialect::Ansi))
        .unwrap_or_default();

    let mut out_cols = Vec::new();
    for stmt in stmts {
        if let Statement::Query(q) = stmt {
            let (cols, _) = builder.analyze_query(&q, target_id, &HashMap::new(), &[], true);
            out_cols = merge_columns(&out_cols, &cols);
        } else {
            builder.process_statement(&stmt, sql);
        }
    }

    let cte_nodes: Vec<Node> = builder
        .nodes
        .into_values()
        .filter(|n| n.node_type == NodeType::Cte)
        .collect();

    let remap = |id: &str| -> (String, bool) {
        if let Some(real) = surrogate_to_dbt_id.get(id) {
            return (real.clone(), true);
        }
        let low = id.to_lowercase();
        for (k, v) in surrogate_to_dbt_id {
            if k.to_lowercase() == low {
                return (v.clone(), true);
            }
        }
        (id.to_string(), false)
    };

    let mut out_edges: Vec<Edge> = Vec::new();
    for ((src, tgt, _kind), mappings) in builder.edges {
        let (mapped_src, src_is_dbt) = remap(&src);
        let (mapped_tgt, _tgt_is_dbt) = remap(&tgt);
        let mapped_kind = if src_is_dbt && mapped_src.starts_with("source.") {
            EdgeKind::DbtSource
        } else if src_is_dbt {
            EdgeKind::DbtRef
        } else {
            EdgeKind::Dependency
        };
        out_edges.push(Edge {
            source: mapped_src,
            target: mapped_tgt,
            kind: mapped_kind,
            column_lineage: mappings,
        });
    }

    (out_cols, cte_nodes, out_edges)
}

