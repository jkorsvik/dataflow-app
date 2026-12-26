use crate::graph::compute_stats;
use crate::models::{
    merge_column_mappings, merge_columns, ColumnInfo, ColumnMapping, DataFlowGraph, Dialect, Edge,
    EdgeKind, GraphStats, Node, NodeType,
};
use regex::Regex;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::OnceLock;

const SQL_KEYWORDS_SKIP: &[&str] = &[
    "select", "with", "values", "lateral", "unnest", "table", "dual", "only", "where", "on", "using", "as", "set",
    "flatten", "join", "inner", "left", "right", "full", "outer", "cross", "natural", "union", "intersect", "except",
    "group", "order", "having", "limit", "offset", "fetch", "context", "sql", "true", "false", "null",
];

const CLAUSE_STOP_WORDS: &[&str] = &[
    "where",
    "group",
    "having",
    "order",
    "limit",
    "offset",
    "fetch",
    "union",
    "intersect",
    "except",
    "using",
    "context",
    "cache",
    "timetoliveincache",
    "searchmethods",
    "declare",
    "trace",
];

const JOIN_MODIFIERS: &[&str] = &[
    "inner", "left", "right", "full", "outer", "cross", "natural", "hash", "merge", "nested",
];

const AGG_FUNC_NAMES: &[&str] = &[
    "count",
    "sum",
    "avg",
    "min",
    "max",
    "array_agg",
    "string_agg",
    "group_concat",
    "listagg",
    "stddev",
    "variance",
    "median",
    "percentile_cont",
    "first",
    "last",
];

type ColOrigin = (String, String, String);
type SubqueryOutput = (Vec<ColumnInfo>, HashMap<String, Vec<ColOrigin>>);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TokKind {
    Word,
    Quoted,
    StringLit,
    Number,
    Symbol,
}

#[derive(Debug, Clone)]
pub struct VqlToken {
    pub kind: TokKind,
    pub value: String,
    pub pos: usize,
}

impl VqlToken {
    fn lower(&self) -> String {
        match self.kind {
            TokKind::Word | TokKind::Quoted => self.value.to_lowercase(),
            _ => String::new(),
        }
    }

    fn is_ident(&self) -> bool {
        matches!(self.kind, TokKind::Word | TokKind::Quoted)
    }

    fn is_kw(&self, kw: &str) -> bool {
        self.kind == TokKind::Word && self.value.eq_ignore_ascii_case(kw)
    }

    fn is_sym(&self, sym: &str) -> bool {
        self.kind == TokKind::Symbol && self.value == sym
    }
}

pub fn tokenize_vql(text: &str) -> Vec<VqlToken> {
    let bytes = text.as_bytes();
    let n = bytes.len();
    let mut tokens = Vec::new();
    let mut i = 0;

    while i < n {
        let ch = bytes[i];
        if ch.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        if ch == b'-' && i + 1 < n && bytes[i + 1] == b'-' {
            i += 2;
            while i < n && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if ch == b'#' {
            i += 1;
            while i < n && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if ch == b'/' && i + 1 < n && bytes[i + 1] == b'*' {
            if let Some(end) = text[i + 2..].find("*/") {
                i = i + 2 + end + 2;
            } else {
                break;
            }
            continue;
        }
        if ch == b'\'' {
            let start = i;
            i += 1;
            let mut val = String::new();
            while i < n {
                if bytes[i] == b'\'' {
                    if i + 1 < n && bytes[i + 1] == b'\'' {
                        val.push('\'');
                        i += 2;
                        continue;
                    }
                    i += 1;
                    break;
                }
                let c = text[i..].chars().next().unwrap();
                val.push(c);
                i += c.len_utf8();
            }
            tokens.push(VqlToken {
                kind: TokKind::StringLit,
                value: val,
                pos: start,
            });
            continue;
        }
        if ch == b'"' {
            let start = i;
            i += 1;
            let mut val = String::new();
            while i < n {
                if bytes[i] == b'"' {
                    if i + 1 < n && bytes[i + 1] == b'"' {
                        val.push('"');
                        i += 2;
                        continue;
                    }
                    i += 1;
                    break;
                }
                let c = text[i..].chars().next().unwrap();
                val.push(c);
                i += c.len_utf8();
            }
            tokens.push(VqlToken {
                kind: TokKind::Quoted,
                value: val,
                pos: start,
            });
            continue;
        }
        if ch.is_ascii_digit() {
            let start = i;
            i += 1;
            while i < n && (bytes[i].is_ascii_digit() || (bytes[i] == b'.' && i + 1 < n && bytes[i + 1].is_ascii_digit())) {
                i += 1;
            }
            tokens.push(VqlToken {
                kind: TokKind::Number,
                value: text[start..i].to_string(),
                pos: start,
            });
            continue;
        }
        if ch.is_ascii_alphabetic() || ch == b'_' {
            let start = i;
            i += 1;
            while i < n && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_' || bytes[i] == b'$') {
                i += 1;
            }
            tokens.push(VqlToken {
                kind: TokKind::Word,
                value: text[start..i].to_string(),
                pos: start,
            });
            continue;
        }
        let c = text[i..].chars().next().unwrap();
        tokens.push(VqlToken {
            kind: TokKind::Symbol,
            value: c.to_string(),
            pos: i,
        });
        i += c.len_utf8();
    }
    tokens
}

fn split_token_statements(tokens: &[VqlToken], raw_text: &str) -> Vec<(Vec<VqlToken>, String)> {
    let mut stmts = Vec::new();
    let mut cur: Vec<VqlToken> = Vec::new();
    let mut depth: usize = 0;

    for tok in tokens {
        if tok.is_sym("(") {
            depth += 1;
        } else if tok.is_sym(")") {
            depth = depth.saturating_sub(1);
        }
        if depth == 0 && tok.is_sym(";") {
            if let Some(first) = cur.first() {
                let slice = raw_text[first.pos..tok.pos].trim().to_string();
                stmts.push((cur, slice));
                cur = Vec::new();
            }
            continue;
        }
        cur.push(tok.clone());
    }
    if let Some(first) = cur.first() {
        let slice = raw_text[first.pos..].trim().to_string();
        stmts.push((cur, slice));
    }
    stmts
}

fn match_paren_tokens(tokens: &[VqlToken], open_idx: usize) -> Option<usize> {
    let mut depth = 1usize;
    let mut i = open_idx + 1;
    while i < tokens.len() {
        if tokens[i].is_sym("(") {
            depth += 1;
        } else if tokens[i].is_sym(")") {
            depth -= 1;
            if depth == 0 {
                return Some(i);
            }
        }
        i += 1;
    }
    None
}

fn read_dotted_ident(tokens: &[VqlToken], pos: usize) -> (Vec<String>, usize) {
    let n = tokens.len();
    if pos >= n || !tokens[pos].is_ident() {
        return (Vec::new(), pos);
    }
    let mut parts = vec![tokens[pos].value.clone()];
    let mut idx = pos + 1;
    while idx + 1 < n && tokens[idx].is_sym(".") && tokens[idx + 1].is_ident() {
        parts.push(tokens[idx + 1].value.clone());
        idx += 2;
    }
    (parts, idx)
}

fn split_top_level_commas(tokens: &[VqlToken]) -> Vec<Vec<VqlToken>> {
    let mut groups = Vec::new();
    let mut cur = Vec::new();
    let mut depth: usize = 0;
    for tok in tokens {
        if tok.is_sym("(") {
            depth += 1;
        } else if tok.is_sym(")") {
            depth = depth.saturating_sub(1);
        }
        if depth == 0 && tok.is_sym(",") {
            if !cur.is_empty() {
                groups.push(cur);
                cur = Vec::new();
            }
            continue;
        }
        cur.push(tok.clone());
    }
    if !cur.is_empty() {
        groups.push(cur);
    }
    groups
}

fn parse_vql_columns(schema_tokens: &[VqlToken]) -> Vec<ColumnInfo> {
    let mut cols = Vec::new();
    for item in split_top_level_commas(schema_tokens) {
        if item.is_empty() || !item[0].is_ident() {
            continue;
        }
        let low = item[0].lower();
        if matches!(low.as_str(), "constraint" | "primary" | "foreign" | "unique" | "check") {
            continue;
        }
        let col_name = item[0].value.clone();
        let mut data_type = String::new();
        let has_primary = item.iter().any(|t| t.is_kw("PRIMARY"));
        let has_key = item.iter().any(|t| t.is_kw("KEY"));
        let is_pk = has_primary && has_key;
        if item.len() >= 3 && item[1].is_sym(":") && item[2].is_ident() {
            data_type = item[2].value.clone();
        } else if item.len() >= 2 && item[1].is_ident() {
            data_type = item[1].value.clone();
        }
        cols.push(ColumnInfo {
            name: col_name,
            data_type,
            is_pk,
            is_fk: false,
            description: String::new(),
        });
    }
    cols
}

fn clean_ident(raw: &str) -> String {
    raw.trim().trim_matches('"').trim_matches('\'').to_string()
}

fn guess_denodo_type(base_name: &str) -> NodeType {
    let low = base_name.to_lowercase();
    if low.starts_with("v_")
        || low.starts_with("iv_")
        || low.starts_with("rv_")
        || low.starts_with("bv_")
        || low.starts_with("wv_")
        || low.starts_with("u_")
    {
        NodeType::View
    } else if low.starts_with("t_") || low.starts_with("it_") || low.starts_with("ft_") || low.starts_with("i_") {
        NodeType::Table
    } else if low.contains("view") {
        NodeType::View
    } else {
        NodeType::Table
    }
}

pub(crate) struct DenodoParser {
    source: String,
    pub(crate) nodes: HashMap<String, Node>,
    pub(crate) edges: BTreeMap<(String, String, EdgeKind), Vec<ColumnMapping>>,
    pub(crate) id_lookup: HashMap<String, String>,
    base_index: HashMap<String, Vec<String>>,
    warnings: Vec<String>,
    current_db: String,
}

impl DenodoParser {
    pub(crate) fn new(source: String) -> Self {
        Self {
            source,
            nodes: HashMap::new(),
            edges: BTreeMap::new(),
            id_lookup: HashMap::new(),
            base_index: HashMap::new(),
            warnings: Vec::new(),
            current_db: String::new(),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn register_node(
        &mut self,
        raw_name: &str,
        node_type: NodeType,
        is_dependency: bool,
        definition: Option<String>,
        folder: String,
        description: String,
        columns: Vec<ColumnInfo>,
        use_current_db: bool,
    ) -> String {
        let cleaned = clean_ident(raw_name);
        if cleaned.is_empty() {
            return String::new();
        }
        let parts: Vec<String> = cleaned
            .split('.')
            .map(clean_ident)
            .filter(|p| !p.is_empty())
            .collect();
        if parts.is_empty() {
            return String::new();
        }
        let base_name = parts.last().unwrap().clone();
        let db = if parts.len() > 1 {
            parts[0].clone()
        } else if use_current_db && node_type != NodeType::Cte {
            self.current_db.clone()
        } else {
            String::new()
        };
        let full_name = if db.is_empty() {
            base_name.clone()
        } else {
            format!("{db}.{base_name}")
        };
        let canonical_key = full_name.to_lowercase();

        if let Some(node_id) = self.id_lookup.get(&canonical_key).cloned() {
            if let Some(existing) = self.nodes.get_mut(&node_id) {
                if existing.node_type != NodeType::Cte {
                    if node_type == NodeType::Cte {
                        existing.node_type = NodeType::Cte;
                        existing.database.clear();
                    } else if (!is_dependency && node_type.priority() >= existing.node_type.priority())
                        || (matches!(existing.node_type, NodeType::Unknown | NodeType::External)
                            && node_type.priority() > existing.node_type.priority())
                    {
                        existing.node_type = node_type;
                    }
                }
                if existing.database.is_empty() && !db.is_empty() && existing.node_type != NodeType::Cte {
                    existing.database = db;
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
                if existing.folder.is_empty() && !folder.is_empty() {
                    existing.folder = folder;
                }
                if existing.description.is_empty() && !description.is_empty() {
                    existing.description = description;
                }
                if !columns.is_empty() {
                    existing.columns = merge_columns(&existing.columns, &columns);
                }
            }
            return node_id;
        }

        let node_id = full_name.clone();
        self.id_lookup.insert(canonical_key, node_id.clone());
        if node_type != NodeType::Cte {
            let entry = self.base_index.entry(base_name.to_lowercase()).or_default();
            if !entry.contains(&node_id) {
                entry.push(node_id.clone());
            }
        }

        let mut node = Node::new(node_id.clone(), base_name, full_name, node_type);
        node.database = if node_type == NodeType::Cte {
            String::new()
        } else {
            db
        };
        node.folder = folder;
        node.description = description;
        node.columns = columns;
        if !is_dependency {
            node.definition = definition;
        }
        self.nodes.insert(node_id.clone(), node);
        node_id
    }

    fn resolve_dependency(
        &mut self,
        parts: &[String],
        current_db: &str,
        default_type: Option<NodeType>,
    ) -> String {
        let clean_parts: Vec<String> = parts
            .iter()
            .map(|p| clean_ident(p))
            .filter(|p| !p.is_empty())
            .collect();
        if clean_parts.is_empty() {
            return String::new();
        }
        let base_name = clean_parts.last().unwrap().clone();
        if SQL_KEYWORDS_SKIP.contains(&base_name.to_lowercase().as_str()) {
            return String::new();
        }
        let guessed = default_type.unwrap_or_else(|| guess_denodo_type(&base_name));

        if clean_parts.len() > 1 {
            let qual = format!("{}.{base_name}", clean_parts[0]);
            return self.register_node(&qual, guessed, true, None, String::new(), String::new(), Vec::new(), false);
        }

        let low = base_name.to_lowercase();
        if !current_db.is_empty() {
            let qualified_key = format!("{}.{low}", current_db.to_lowercase());
            if let Some(id) = self.id_lookup.get(&qualified_key) {
                return id.clone();
            }
        }
        if let Some(id) = self.id_lookup.get(&low) {
            return id.clone();
        }
        if let Some(candidates) = self.base_index.get(&low) {
            if candidates.len() == 1 {
                return candidates[0].clone();
            }
            if !candidates.is_empty() && !current_db.is_empty() {
                let prefix = format!("{}.", current_db.to_lowercase());
                if let Some(found) = candidates.iter().find(|c| c.to_lowercase().starts_with(&prefix)) {
                    return found.clone();
                }
            }
        }
        let qual_name = if current_db.is_empty() {
            base_name
        } else {
            format!("{current_db}.{base_name}")
        };
        self.register_node(
            &qual_name,
            guessed,
            true,
            None,
            String::new(),
            String::new(),
            Vec::new(),
            false,
        )
    }

    fn add_edge(
        &mut self,
        source: &str,
        target: &str,
        kind: EdgeKind,
        mappings: Vec<ColumnMapping>,
    ) {
        if source.is_empty() || target.is_empty() || source == target {
            return;
        }
        let key = (source.to_string(), target.to_string(), kind);
        match self.edges.get_mut(&key) {
            None => {
                self.edges.insert(key, merge_column_mappings(&[], &mappings));
            }
            Some(existing) if !mappings.is_empty() => {
                *existing = merge_column_mappings(existing, &mappings);
            }
            _ => {}
        }
    }

    fn scan_subqueries_in_expr(
        &mut self,
        tokens: &[VqlToken],
        target_id: &str,
        target_db: &str,
        local_ctes: &HashMap<String, String>,
    ) {
        let mut i = 0;
        while i < tokens.len() {
            if tokens[i].is_sym("(")
                && i + 1 < tokens.len()
                && matches!(tokens[i + 1].lower().as_str(), "select" | "with" | "sql")
            {
                if let Some(end) = match_paren_tokens(tokens, i) {
                    let inner = &tokens[i + 1..end];
                    if inner.iter().any(|t| matches!(t.lower().as_str(), "from" | "join" | "with")) {
                        self.parse_query_tokens(inner, target_id, target_db, local_ctes, true);
                        i = end + 1;
                        continue;
                    }
                }
            }
            i += 1;
        }
    }

    pub(crate) fn parse_query_tokens(
        &mut self,
        tokens: &[VqlToken],
        target_id: &str,
        target_db: &str,
        outer_ctes: &HashMap<String, String>,
        emit_edges: bool,
    ) -> SubqueryOutput {
        if tokens.is_empty() {
            return (Vec::new(), HashMap::new());
        }

        let mut idx = 0;
        if tokens[idx].is_kw("SQL") {
            idx += 1;
        }
        let mut local_ctes = outer_ctes.clone();
        let target_full = self
            .nodes
            .get(target_id)
            .map(|n| n.full_name.clone())
            .unwrap_or_else(|| target_id.to_string());

        if idx < tokens.len() && tokens[idx].is_kw("WITH") {
            idx += 1;
            if idx < tokens.len() && tokens[idx].is_kw("RECURSIVE") {
                idx += 1;
            }
            while idx < tokens.len() {
                if !tokens[idx].is_ident() {
                    break;
                }
                let cte_name = tokens[idx].value.clone();
                let mut scan = idx + 1;
                let mut declared_cols = Vec::new();
                if scan < tokens.len() && tokens[scan].is_sym("(") {
                    let Some(col_end) = match_paren_tokens(tokens, scan) else {
                        break;
                    };
                    declared_cols = parse_vql_columns(&tokens[scan + 1..col_end]);
                    scan = col_end + 1;
                }
                if scan >= tokens.len() || !tokens[scan].is_kw("AS") {
                    break;
                }
                scan += 1;
                if scan >= tokens.len() || !tokens[scan].is_sym("(") {
                    break;
                }
                let Some(body_end) = match_paren_tokens(tokens, scan) else {
                    self.warnings.push(format!("Unclosed parenthesis in CTE '{cte_name}'"));
                    break;
                };
                let cte_body = &tokens[scan + 1..body_end];
                let cte_def = cte_body
                    .iter()
                    .map(|t| {
                        if t.kind == TokKind::StringLit {
                            format!("'{}'", t.value)
                        } else {
                            t.value.clone()
                        }
                    })
                    .collect::<Vec<_>>()
                    .join(" ");
                let cte_id = format!("{target_id}::cte::{cte_name}");
                let mut cte_node = Node::new(
                    cte_id.clone(),
                    cte_name.clone(),
                    format!("{target_full}.{cte_name}"),
                    NodeType::Cte,
                );
                cte_node.definition = Some(cte_def);
                cte_node.columns = declared_cols;
                cte_node
                    .metadata
                    .insert("parent_id".to_string(), serde_json::Value::String(target_id.to_string()));
                self.nodes.insert(cte_id.clone(), cte_node);

                let (inferred_cols, _) =
                    self.parse_query_tokens(cte_body, &cte_id, target_db, &local_ctes, true);
                if !inferred_cols.is_empty() {
                    if let Some(cn) = self.nodes.get_mut(&cte_id) {
                        cn.columns = merge_columns(&cn.columns, &inferred_cols);
                    }
                }
                local_ctes.insert(cte_name.to_lowercase(), cte_id);
                idx = body_end + 1;
                if idx < tokens.len() && tokens[idx].is_sym(",") {
                    idx += 1;
                    continue;
                }
                break;
            }
        }

        let rest = &tokens[idx..];
        if rest.is_empty() {
            return (Vec::new(), HashMap::new());
        }

        // Split top-level UNION / INTERSECT / EXCEPT
        let mut branches: Vec<Vec<VqlToken>> = Vec::new();
        let mut cur_branch: Vec<VqlToken> = Vec::new();
        let mut depth: usize = 0;
        let mut b_i = 0;
        while b_i < rest.len() {
            let tok = &rest[b_i];
            if tok.is_sym("(") {
                depth += 1;
            } else if tok.is_sym(")") {
                depth = depth.saturating_sub(1);
            }
            if depth == 0 {
                if tok.is_kw("SQL")
                    && b_i + 1 < rest.len()
                    && matches!(rest[b_i + 1].lower().as_str(), "union" | "intersect" | "except")
                {
                    if !cur_branch.is_empty() {
                        branches.push(cur_branch);
                        cur_branch = Vec::new();
                    }
                    b_i += 2;
                    if b_i < rest.len() && matches!(rest[b_i].lower().as_str(), "all" | "distinct") {
                        b_i += 1;
                    }
                    continue;
                }
                if matches!(tok.lower().as_str(), "union" | "intersect" | "except") {
                    if !cur_branch.is_empty() {
                        branches.push(cur_branch);
                        cur_branch = Vec::new();
                    }
                    b_i += 1;
                    if b_i < rest.len() && matches!(rest[b_i].lower().as_str(), "all" | "distinct") {
                        b_i += 1;
                    }
                    continue;
                }
            }
            cur_branch.push(tok.clone());
            b_i += 1;
        }
        if !cur_branch.is_empty() {
            branches.push(cur_branch);
        }

        let mut first_res: SubqueryOutput = (Vec::new(), HashMap::new());
        for (b_idx, branch) in branches.into_iter().enumerate() {
            let res = self.parse_select_branch(&branch, target_id, target_db, &local_ctes, emit_edges);
            if b_idx == 0 {
                first_res = res;
            }
        }
        first_res
    }

    fn parse_select_branch(
        &mut self,
        mut tokens: &[VqlToken],
        target_id: &str,
        target_db: &str,
        local_ctes: &HashMap<String, String>,
        emit_edges: bool,
    ) -> SubqueryOutput {
        while tokens.len() >= 2 && tokens[0].is_sym("(") && match_paren_tokens(tokens, 0) == Some(tokens.len() - 1) {
            tokens = &tokens[1..tokens.len() - 1];
        }
        if tokens.is_empty() {
            return (Vec::new(), HashMap::new());
        }
        let mut pos = 0;
        if tokens[pos].is_kw("SQL") {
            pos += 1;
        }
        if pos >= tokens.len() {
            return (Vec::new(), HashMap::new());
        }
        if tokens[pos].is_kw("WITH") {
            return self.parse_query_tokens(&tokens[pos..], target_id, target_db, local_ctes, emit_edges);
        }
        if !tokens[pos].is_kw("SELECT") {
            self.scan_subqueries_in_expr(tokens, target_id, target_db, local_ctes);
            return (Vec::new(), HashMap::new());
        }
        pos += 1;
        while pos < tokens.len() && matches!(tokens[pos].lower().as_str(), "distinct" | "all") {
            pos += 1;
        }
        if pos + 1 < tokens.len() && tokens[pos].is_kw("TOP") {
            pos += 2;
        }

        let mut from_idx: Option<usize> = None;
        let mut scan = pos;
        let mut depth: usize = 0;
        while scan < tokens.len() {
            let tok = &tokens[scan];
            if tok.is_sym("(") {
                depth += 1;
            } else if tok.is_sym(")") {
                depth = depth.saturating_sub(1);
            } else if depth == 0 && tok.is_kw("FROM") {
                from_idx = Some(scan);
                break;
            } else if depth == 0 && CLAUSE_STOP_WORDS.contains(&tok.lower().as_str()) {
                break;
            }
            scan += 1;
        }

        let proj_tokens = match from_idx {
            Some(fi) => &tokens[pos..fi],
            None => &tokens[pos..],
        };
        self.scan_subqueries_in_expr(proj_tokens, target_id, target_db, local_ctes);

        let mut alias_map: HashMap<String, String> = HashMap::new();
        let mut subquery_outputs: HashMap<String, SubqueryOutput> = HashMap::new();
        let mut direct_sources: Vec<String> = Vec::new();

        if let Some(fi) = from_idx {
            let tail = &tokens[fi + 1..];
            self.scan_subqueries_in_expr(tail, target_id, target_db, local_ctes);
            self.parse_from_clause(
                tail,
                target_id,
                target_db,
                local_ctes,
                &mut alias_map,
                &mut subquery_outputs,
                &mut direct_sources,
                emit_edges,
            );
        }

        self.resolve_projections(
            proj_tokens,
            target_id,
            &alias_map,
            &subquery_outputs,
            &direct_sources,
            emit_edges,
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn parse_from_clause(
        &mut self,
        tokens: &[VqlToken],
        target_id: &str,
        target_db: &str,
        local_ctes: &HashMap<String, String>,
        alias_map: &mut HashMap<String, String>,
        subquery_outputs: &mut HashMap<String, SubqueryOutput>,
        direct_sources: &mut Vec<String>,
        emit_edges: bool,
    ) {
        let mut sub_counter = 0usize;
        let n = tokens.len();

        let register_factor = |this: &mut Self,
                               mut cur_pos: usize,
                               alias_map: &mut HashMap<String, String>,
                               subquery_outputs: &mut HashMap<String, SubqueryOutput>,
                               direct_sources: &mut Vec<String>,
                               sub_counter: &mut usize|
         -> usize {
            if cur_pos < n && tokens[cur_pos].is_kw("SQL") {
                cur_pos += 1;
            }
            if cur_pos < n && tokens[cur_pos].is_kw("FLATTEN") {
                cur_pos += 1;
            }
            if cur_pos >= n {
                return cur_pos;
            }
            if tokens[cur_pos].is_sym("(") {
                let Some(end_p) = match_paren_tokens(tokens, cur_pos) else {
                    return cur_pos + 1;
                };
                let sub_toks = &tokens[cur_pos + 1..end_p];
                let sub_res = this.parse_query_tokens(sub_toks, target_id, target_db, local_ctes, emit_edges);
                cur_pos = end_p + 1;
                let mut alias = String::new();
                if cur_pos + 1 < n && tokens[cur_pos].is_kw("AS") && tokens[cur_pos + 1].is_ident() {
                    alias = tokens[cur_pos + 1].lower();
                    cur_pos += 2;
                } else if cur_pos < n
                    && tokens[cur_pos].is_ident()
                    && !CLAUSE_STOP_WORDS.contains(&tokens[cur_pos].lower().as_str())
                    && !JOIN_MODIFIERS.contains(&tokens[cur_pos].lower().as_str())
                    && !matches!(tokens[cur_pos].lower().as_str(), "join" | "on" | "using")
                {
                    alias = tokens[cur_pos].lower();
                    cur_pos += 1;
                }
                if alias.is_empty() {
                    *sub_counter += 1;
                    alias = format!("_sub_{sub_counter}");
                }
                subquery_outputs.insert(alias, sub_res);
                return cur_pos;
            }

            let (parts, mut next_pos) = read_dotted_ident(tokens, cur_pos);
            if parts.is_empty() {
                return cur_pos + 1;
            }
            let base = parts.last().unwrap().clone();
            if SQL_KEYWORDS_SKIP.contains(&base.to_lowercase().as_str()) {
                return next_pos;
            }
            let src_id = if parts.len() == 1 {
                if let Some(cte_id) = local_ctes.get(&base.to_lowercase()) {
                    cte_id.clone()
                } else {
                    this.resolve_dependency(&parts, target_db, None)
                }
            } else {
                this.resolve_dependency(&parts, target_db, None)
            };

            if !src_id.is_empty() {
                if !direct_sources.contains(&src_id) {
                    direct_sources.push(src_id.clone());
                }
                if emit_edges {
                    this.add_edge(&src_id, target_id, EdgeKind::Dependency, Vec::new());
                }
                alias_map.entry(base.to_lowercase()).or_insert_with(|| src_id.clone());
            }

            if next_pos + 1 < n && tokens[next_pos].is_kw("AS") && tokens[next_pos + 1].is_ident() {
                if !src_id.is_empty() {
                    alias_map.insert(tokens[next_pos + 1].lower(), src_id);
                }
                next_pos += 2;
            } else if next_pos < n
                && tokens[next_pos].is_ident()
                && !CLAUSE_STOP_WORDS.contains(&tokens[next_pos].lower().as_str())
                && !JOIN_MODIFIERS.contains(&tokens[next_pos].lower().as_str())
                && !matches!(tokens[next_pos].lower().as_str(), "join" | "on" | "using" | "sql")
            {
                if !src_id.is_empty() {
                    alias_map.insert(tokens[next_pos].lower(), src_id);
                }
                next_pos += 1;
            }
            next_pos
        };

        let mut i = register_factor(
            self,
            0,
            alias_map,
            subquery_outputs,
            direct_sources,
            &mut sub_counter,
        );

        let mut depth: usize = 0;
        while i < n {
            let tok = &tokens[i];
            if tok.is_sym("(") {
                depth += 1;
                i += 1;
                continue;
            }
            if tok.is_sym(")") {
                depth = depth.saturating_sub(1);
                i += 1;
                continue;
            }
            if depth > 0 {
                i += 1;
                continue;
            }
            if CLAUSE_STOP_WORDS.contains(&tok.lower().as_str()) {
                break;
            }
            if tok.is_sym(",") || tok.is_kw("JOIN") {
                i = register_factor(
                    self,
                    i + 1,
                    alias_map,
                    subquery_outputs,
                    direct_sources,
                    &mut sub_counter,
                );
                continue;
            }
            if JOIN_MODIFIERS.contains(&tok.lower().as_str()) {
                let mut j = i + 1;
                while j < n && JOIN_MODIFIERS.contains(&tokens[j].lower().as_str()) {
                    j += 1;
                }
                if j < n && tokens[j].is_kw("JOIN") {
                    i = register_factor(
                        self,
                        j + 1,
                        alias_map,
                        subquery_outputs,
                        direct_sources,
                        &mut sub_counter,
                    );
                    continue;
                }
            }
            i += 1;
        }
    }

    fn resolve_projections(
        &mut self,
        proj_tokens: &[VqlToken],
        target_id: &str,
        alias_map: &HashMap<String, String>,
        subquery_outputs: &HashMap<String, SubqueryOutput>,
        direct_sources: &[String],
        emit_edges: bool,
    ) -> SubqueryOutput {
        let mut output_cols: Vec<ColumnInfo> = Vec::new();
        let mut col_origins: HashMap<String, Vec<ColOrigin>> = HashMap::new();
        let mut seen_cols: BTreeSet<String> = BTreeSet::new();

        let record = |this: &mut Self,
                      output_cols: &mut Vec<ColumnInfo>,
                      col_origins: &mut HashMap<String, Vec<ColOrigin>>,
                      seen_cols: &mut BTreeSet<String>,
                      out_col: &str,
                      src_id: &str,
                      src_col: &str,
                      tx: &str,
                      dtype: &str| {
            let low = out_col.to_lowercase();
            if seen_cols.insert(low.clone()) {
                output_cols.push(ColumnInfo {
                    name: out_col.to_string(),
                    data_type: dtype.to_string(),
                    is_pk: false,
                    is_fk: false,
                    description: String::new(),
                });
            }
            let list = col_origins.entry(low).or_default();
            let item = (src_id.to_string(), src_col.to_string(), tx.to_string());
            if !src_id.is_empty() && !list.contains(&item) {
                list.push(item);
            }
            if emit_edges && !src_id.is_empty() {
                this.add_edge(
                    src_id,
                    target_id,
                    EdgeKind::Dependency,
                    vec![ColumnMapping {
                        source_column: src_col.to_string(),
                        target_column: out_col.to_string(),
                        transform: tx.to_string(),
                    }],
                );
            }
        };

        let resolve_col = |this: &Self, alias_key: &str, col_name: &str, tx: &str| -> Vec<ColOrigin> {
            let clow = col_name.to_lowercase();
            if !alias_key.is_empty() {
                if let Some((_sc, sorig)) = subquery_outputs.get(alias_key) {
                    return sorig
                        .get(&clow)
                        .map(|vec| {
                            vec.iter()
                                .map(|(sid, scol, stx)| {
                                    (
                                        sid.clone(),
                                        scol.clone(),
                                        if tx != "direct" { tx.to_string() } else { stx.clone() },
                                    )
                                })
                                .collect()
                        })
                        .unwrap_or_default();
                }
                if let Some(sid) = alias_map.get(alias_key) {
                    return vec![(sid.clone(), col_name.to_string(), tx.to_string())];
                }
                return Vec::new();
            }
            let mut sub_hits = Vec::new();
            for (_sc, sorig) in subquery_outputs.values() {
                if let Some(vec) = sorig.get(&clow) {
                    for (sid, scol, stx) in vec {
                        sub_hits.push((
                            sid.clone(),
                            scol.clone(),
                            if tx != "direct" { tx.to_string() } else { stx.clone() },
                        ));
                    }
                }
            }
            if !sub_hits.is_empty() {
                return sub_hits;
            }
            let matching: Vec<&String> = direct_sources
                .iter()
                .filter(|sid| {
                    this.nodes
                        .get(sid.as_str())
                        .map(|nd| nd.columns.iter().any(|c| c.name.to_lowercase() == clow))
                        .unwrap_or(false)
                })
                .collect();
            if matching.len() == 1 {
                return vec![(matching[0].clone(), col_name.to_string(), tx.to_string())];
            }
            if direct_sources.len() == 1 {
                return vec![(direct_sources[0].clone(), col_name.to_string(), tx.to_string())];
            }
            Vec::new()
        };

        for item in split_top_level_commas(proj_tokens) {
            if item.is_empty() {
                continue;
            }
            if item.len() == 1 && item[0].is_sym("*") {
                for (scols, sorig) in subquery_outputs.values() {
                    for sc in scols {
                        if let Some(origins) = sorig.get(&sc.name.to_lowercase()) {
                            for (sid, scol, stx) in origins {
                                record(
                                    self,
                                    &mut output_cols,
                                    &mut col_origins,
                                    &mut seen_cols,
                                    &sc.name,
                                    sid,
                                    scol,
                                    stx,
                                    &sc.data_type,
                                );
                            }
                        }
                    }
                }
                for sid in direct_sources {
                    let cols = self
                        .nodes
                        .get(sid.as_str())
                        .map(|n| n.columns.clone())
                        .unwrap_or_default();
                    for sc in cols {
                        record(
                            self,
                            &mut output_cols,
                            &mut col_origins,
                            &mut seen_cols,
                            &sc.name,
                            sid,
                            &sc.name,
                            "direct",
                            &sc.data_type,
                        );
                    }
                }
                continue;
            }
            if item.len() == 3 && item[0].is_ident() && item[1].is_sym(".") && item[2].is_sym("*") {
                let ak = item[0].lower();
                if let Some((scols, sorig)) = subquery_outputs.get(&ak) {
                    for sc in scols {
                        if let Some(origins) = sorig.get(&sc.name.to_lowercase()) {
                            for (sid, scol, stx) in origins {
                                record(
                                    self,
                                    &mut output_cols,
                                    &mut col_origins,
                                    &mut seen_cols,
                                    &sc.name,
                                    sid,
                                    scol,
                                    stx,
                                    &sc.data_type,
                                );
                            }
                        }
                    }
                } else if let Some(sid) = alias_map.get(&ak) {
                    let cols = self
                        .nodes
                        .get(sid.as_str())
                        .map(|n| n.columns.clone())
                        .unwrap_or_default();
                    for sc in cols {
                        record(
                            self,
                            &mut output_cols,
                            &mut col_origins,
                            &mut seen_cols,
                            &sc.name,
                            sid,
                            &sc.name,
                            "direct",
                            &sc.data_type,
                        );
                    }
                }
                continue;
            }

            let mut expr_toks: &[VqlToken] = &item;
            let mut out_name = String::new();
            let mut as_pos: Option<usize> = None;
            let mut depth = 0usize;
            for (k, tok) in item.iter().enumerate() {
                if tok.is_sym("(") {
                    depth += 1;
                } else if tok.is_sym(")") {
                    depth = depth.saturating_sub(1);
                } else if depth == 0 && tok.is_kw("AS") {
                    as_pos = Some(k);
                }
            }
            if let Some(ap) = as_pos {
                if ap + 1 < item.len() && item[ap + 1].is_ident() {
                    out_name = item[ap + 1].value.clone();
                    expr_toks = &item[..ap];
                }
            } else if item.len() >= 2
                && item[item.len() - 1].is_ident()
                && (matches!(
                    item[item.len() - 2].kind,
                    TokKind::Word | TokKind::Quoted | TokKind::Number | TokKind::StringLit
                ) || item[item.len() - 2].is_sym(")"))
                && !item[item.len() - 2].is_sym(".")
                && !matches!(item[item.len() - 1].lower().as_str(), "end" | "null" | "true" | "false")
                && !(item.len() == 3 && item[1].is_sym("."))
            {
                out_name = item[item.len() - 1].value.clone();
                expr_toks = &item[..item.len() - 1];
            }

            if expr_toks.len() == 1
                && expr_toks[0].is_ident()
                && !SQL_KEYWORDS_SKIP.contains(&expr_toks[0].lower().as_str())
            {
                let src_col = &expr_toks[0].value;
                let col_out = if out_name.is_empty() {
                    src_col.clone()
                } else {
                    out_name
                };
                let hits = resolve_col(self, "", src_col, "direct");
                if seen_cols.insert(col_out.to_lowercase()) {
                    output_cols.push(ColumnInfo {
                        name: col_out.clone(),
                        data_type: String::new(),
                        is_pk: false,
                        is_fk: false,
                        description: String::new(),
                    });
                }
                for (sid, scol, tx) in hits {
                    record(
                        self,
                        &mut output_cols,
                        &mut col_origins,
                        &mut seen_cols,
                        &col_out,
                        &sid,
                        &scol,
                        &tx,
                        "",
                    );
                }
                continue;
            }

            if expr_toks.len() == 3
                && expr_toks[0].is_ident()
                && expr_toks[1].is_sym(".")
                && expr_toks[2].is_ident()
            {
                let ak = expr_toks[0].lower();
                let src_col = &expr_toks[2].value;
                let col_out = if out_name.is_empty() {
                    src_col.clone()
                } else {
                    out_name
                };
                let hits = resolve_col(self, &ak, src_col, "direct");
                if seen_cols.insert(col_out.to_lowercase()) {
                    output_cols.push(ColumnInfo {
                        name: col_out.clone(),
                        data_type: String::new(),
                        is_pk: false,
                        is_fk: false,
                        description: String::new(),
                    });
                }
                for (sid, scol, tx) in hits {
                    record(
                        self,
                        &mut output_cols,
                        &mut col_origins,
                        &mut seen_cols,
                        &col_out,
                        &sid,
                        &scol,
                        &tx,
                        "",
                    );
                }
                continue;
            }

            if out_name.is_empty() {
                continue;
            }
            let has_agg = expr_toks.iter().enumerate().any(|(k, t)| {
                AGG_FUNC_NAMES.contains(&t.lower().as_str())
                    && k + 1 < expr_toks.len()
                    && expr_toks[k + 1].is_sym("(")
            });
            let tx = if has_agg { "aggregation" } else { "expression" };
            if seen_cols.insert(out_name.to_lowercase()) {
                output_cols.push(ColumnInfo {
                    name: out_name.clone(),
                    data_type: String::new(),
                    is_pk: false,
                    is_fk: false,
                    description: String::new(),
                });
            }

            let mut t_i = 0;
            while t_i < expr_toks.len() {
                let tok = &expr_toks[t_i];
                if tok.is_ident() {
                    if t_i + 1 < expr_toks.len() && expr_toks[t_i + 1].is_sym("(") {
                        t_i += 1;
                        continue;
                    }
                    if t_i + 2 < expr_toks.len()
                        && expr_toks[t_i + 1].is_sym(".")
                        && expr_toks[t_i + 2].is_ident()
                    {
                        for (sid, scol, stx) in
                            resolve_col(self, &tok.lower(), &expr_toks[t_i + 2].value, tx)
                        {
                            record(
                                self,
                                &mut output_cols,
                                &mut col_origins,
                                &mut seen_cols,
                                &out_name,
                                &sid,
                                &scol,
                                &stx,
                                "",
                            );
                        }
                        t_i += 3;
                        continue;
                    }
                    let low = tok.lower();
                    if !SQL_KEYWORDS_SKIP.contains(&low.as_str())
                        && !matches!(
                            low.as_str(),
                            "case" | "when" | "then" | "else" | "end" | "and" | "or" | "not" | "is" | "in" | "between" | "like" | "distinct" | "cast"
                        )
                    {
                        for (sid, scol, stx) in resolve_col(self, "", &tok.value, tx) {
                            record(
                                self,
                                &mut output_cols,
                                &mut col_origins,
                                &mut seen_cols,
                                &out_name,
                                &sid,
                                &scol,
                                &stx,
                                "",
                            );
                        }
                    }
                }
                t_i += 1;
            }
        }

        (output_cols, col_origins)
    }

    fn extract_kv_string(&self, tokens: &[VqlToken], key: &str) -> Vec<String> {
        let mut vals = Vec::new();
        let mut i = 0;
        while i + 2 < tokens.len() {
            if tokens[i].is_kw(key) && tokens[i + 1].is_sym("=") && tokens[i + 2].kind == TokKind::StringLit {
                vals.push(tokens[i + 2].value.clone());
                i += 3;
                continue;
            }
            i += 1;
        }
        vals
    }

    fn extract_kv_ident(&self, tokens: &[VqlToken], key: &str) -> Vec<String> {
        let mut vals = Vec::new();
        let mut i = 0;
        while i + 2 < tokens.len() {
            if tokens[i].is_kw(key) && tokens[i + 1].is_sym("=") {
                let (parts, next_i) = read_dotted_ident(tokens, i + 2);
                if !parts.is_empty() {
                    vals.push(parts.join("."));
                    i = next_i;
                    continue;
                }
                if tokens[i + 2].kind == TokKind::StringLit {
                    vals.push(tokens[i + 2].value.clone());
                    i += 3;
                    continue;
                }
            }
            i += 1;
        }
        vals
    }

    fn process_statement(&mut self, tokens: &[VqlToken], raw_stmt: &str) {
        static DESC_SRC_RE: OnceLock<Regex> = OnceLock::new();
        let desc_src_re = DESC_SRC_RE.get_or_init(|| Regex::new(r"(?is)source>>(.*?)<<source").unwrap());

        if tokens.is_empty() {
            return;
        }
        let n = tokens.len();

        if tokens[0].is_kw("CONNECT") && n >= 3 && tokens[1].is_kw("DATABASE") {
            self.current_db = clean_ident(&tokens[2].value);
            return;
        }

        if !tokens[0].is_kw("CREATE") && !tokens[0].is_kw("ALTER") {
            return;
        }

        let is_alter = tokens[0].is_kw("ALTER");
        let mut pos = 1;
        if !is_alter && pos + 1 < n && tokens[pos].is_kw("OR") && tokens[pos + 1].is_kw("REPLACE") {
            pos += 2;
        }
        if pos >= n {
            return;
        }

        if !is_alter && tokens[pos].is_kw("DATABASE") && pos + 1 < n {
            self.current_db = clean_ident(&tokens[pos + 1].value);
            return;
        }

        if is_alter {
            if tokens[pos].is_kw("INTERFACE") {
                pos += 1;
            }
            if pos >= n || (!tokens[pos].is_kw("VIEW") && !tokens[pos].is_kw("TABLE")) {
                return;
            }
            let is_view = tokens[pos].is_kw("VIEW");
            pos += 1;
            let (parts, next_pos) = read_dotted_ident(tokens, pos);
            if parts.is_empty() {
                return;
            }
            let target_id = self.register_node(
                &parts.join("."),
                if is_view { NodeType::View } else { NodeType::Table },
                true,
                Some(raw_stmt.to_string()),
                String::new(),
                String::new(),
                Vec::new(),
                true,
            );
            let target_db = self
                .nodes
                .get(&target_id)
                .map(|nd| nd.database.clone())
                .unwrap_or_else(|| self.current_db.clone());
            for k in next_pos..n.saturating_sub(2) {
                if tokens[k].is_kw("SET") && tokens[k + 1].is_kw("IMPLEMENTATION") {
                    let (impl_parts, _) = read_dotted_ident(tokens, k + 2);
                    if !impl_parts.is_empty() {
                        let impl_id = self.resolve_dependency(&impl_parts, &target_db, Some(NodeType::View));
                        self.add_edge(&impl_id, &target_id, EdgeKind::Implementation, Vec::new());
                    }
                }
            }
            return;
        }

        if tokens[pos].is_kw("DATASOURCE") {
            pos += 1;
            if pos < n && tokens[pos].kind == TokKind::Word {
                pos += 1;
            }
            let (parts, _) = read_dotted_ident(tokens, pos);
            if parts.is_empty() {
                return;
            }
            let folders = self.extract_kv_string(tokens, "FOLDER");
            let descs = self.extract_kv_string(tokens, "DESCRIPTION");
            self.register_node(
                &parts.join("."),
                NodeType::Datasource,
                false,
                Some(raw_stmt.to_string()),
                folders.last().map(|s| s.trim().to_string()).unwrap_or_default(),
                descs.last().map(|s| s.trim().to_string()).unwrap_or_default(),
                Vec::new(),
                true,
            );
            return;
        }

        if tokens[pos].is_kw("WRAPPER") {
            pos += 1;
            if pos < n && tokens[pos].kind == TokKind::Word {
                pos += 1;
            }
            let (parts, _) = read_dotted_ident(tokens, pos);
            if parts.is_empty() {
                return;
            }
            let folders = self.extract_kv_string(tokens, "FOLDER");
            let descs = self.extract_kv_string(tokens, "DESCRIPTION");
            let mut cols = Vec::new();
            for k in 0..n.saturating_sub(1) {
                if tokens[k].is_kw("OUTPUTSCHEMA") && tokens[k + 1].is_sym("(") {
                    if let Some(end_p) = match_paren_tokens(tokens, k + 1) {
                        cols = parse_vql_columns(&tokens[k + 2..end_p]);
                        break;
                    }
                }
            }
            let wrapper_id = self.register_node(
                &parts.join("."),
                NodeType::Wrapper,
                false,
                Some(raw_stmt.to_string()),
                folders.last().map(|s| s.trim().to_string()).unwrap_or_default(),
                descs.last().map(|s| s.trim().to_string()).unwrap_or_default(),
                cols,
                true,
            );
            let wrapper_db = self
                .nodes
                .get(&wrapper_id)
                .map(|nd| nd.database.clone())
                .unwrap_or_else(|| self.current_db.clone());
            for ds_name in self.extract_kv_ident(tokens, "DATASOURCENAME") {
                let ds_parts: Vec<String> = ds_name.split('.').filter(|s| !s.is_empty()).map(String::from).collect();
                let ds_id = self.resolve_dependency(&ds_parts, &wrapper_db, Some(NodeType::Datasource));
                self.add_edge(&ds_id, &wrapper_id, EdgeKind::WrapperSource, Vec::new());
            }
            return;
        }

        if tokens[pos].is_kw("ASSOCIATION") {
            pos += 1;
            let (assoc_parts, _) = read_dotted_ident(tokens, pos);
            let mut endpoints: Vec<Vec<String>> = Vec::new();
            let mut k = 0;
            while k < n {
                if tokens[k].is_kw("ENDPOINT") {
                    let (p1, np1) = read_dotted_ident(tokens, k + 1);
                    if !p1.is_empty() {
                        let (p2, np2) = read_dotted_ident(tokens, np1);
                        if !p2.is_empty()
                            && np1 < n
                            && !matches!(tokens[np1].lower().as_str(), "description" | "preconditions" | "add" | "alter")
                        {
                            endpoints.push(p2);
                            k = np2;
                            continue;
                        }
                        endpoints.push(p1);
                        k = np1;
                        continue;
                    }
                } else if tokens[k].is_kw("ROLE") && k > 2 {
                    let (p1, np1) = read_dotted_ident(tokens, k + 1);
                    let (p2, np2) = read_dotted_ident(tokens, np1);
                    if !p1.is_empty() && !p2.is_empty() {
                        endpoints.push(p2);
                        k = np2;
                        continue;
                    }
                }
                k += 1;
            }
            if endpoints.len() >= 2 {
                let assoc_db = if assoc_parts.len() > 1 {
                    assoc_parts[0].clone()
                } else {
                    self.current_db.clone()
                };
                let ep1_id = self.resolve_dependency(&endpoints[0], &assoc_db, Some(NodeType::View));
                let ep2_id = self.resolve_dependency(&endpoints[1], &assoc_db, Some(NodeType::View));
                self.add_edge(&ep1_id, &ep2_id, EdgeKind::Association, Vec::new());
            }
            return;
        }

        // CREATE [OR REPLACE] [VQL] PROCEDURE <name> ...
        if tokens[pos].is_kw("VQL") && pos + 1 < n && tokens[pos + 1].is_kw("PROCEDURE") {
            pos += 1;
        }
        if tokens[pos].is_kw("PROCEDURE") {
            pos += 1;
            let (parts, mut header_end) = read_dotted_ident(tokens, pos);
            if parts.is_empty() {
                return;
            }
            if header_end < n && tokens[header_end].is_sym("(") {
                if let Some(end_p) = match_paren_tokens(tokens, header_end) {
                    header_end = end_p + 1;
                }
            }
            let folders = self.extract_kv_string(tokens, "FOLDER");
            let descs = self.extract_kv_string(tokens, "DESCRIPTION");
            let proc_id = self.register_node(
                &parts.join("."),
                NodeType::Procedure,
                false,
                Some(raw_stmt.to_string()),
                folders.last().map(|s| s.trim().to_string()).unwrap_or_default(),
                descs.last().map(|s| s.trim().to_string()).unwrap_or_default(),
                Vec::new(),
                true,
            );
            let proc_db = self
                .nodes
                .get(&proc_id)
                .map(|nd| nd.database.clone())
                .unwrap_or_default();
            if let Some(nd) = self.nodes.get_mut(&proc_id) {
                nd.metadata
                    .insert("materialized".to_string(), serde_json::Value::String("procedure".to_string()));
            }
            for k in header_end..n {
                if tokens[k].is_kw("SELECT") {
                    let _ = self.parse_query_tokens(&tokens[k..], &proc_id, &proc_db, &HashMap::new(), true);
                    break;
                }
            }
            return;
        }

        let mut is_view = false;
        let mut is_table = false;
        let mut is_summary = false;
        let mut mat_mod = String::new();
        if tokens[pos].is_kw("SUMMARY") {
            is_summary = true;
            mat_mod = "summary".to_string();
            pos += 1;
        } else if tokens[pos].is_kw("INTERFACE") {
            pos += 1;
            if pos < n && tokens[pos].is_kw("VIEW") {
                is_view = true;
                mat_mod = "interface_view".to_string();
                pos += 1;
            }
        } else if pos < n && tokens[pos].is_kw("VIEW") {
            is_view = true;
            mat_mod = "view".to_string();
            pos += 1;
        } else {
            while pos < n && matches!(tokens[pos].lower().as_str(), "materialized" | "external" | "temporary" | "temp" | "remote") {
                match tokens[pos].lower().as_str() {
                    "materialized" => mat_mod = "materialized_table".to_string(),
                    "external" => mat_mod = "external_table".to_string(),
                    "temporary" | "temp" => mat_mod = "temp_table".to_string(),
                    "remote" => mat_mod = "remote_table".to_string(),
                    _ => {}
                }
                pos += 1;
            }
            if pos < n && tokens[pos].is_kw("TABLE") {
                is_table = true;
                pos += 1;
            }
        }
        if !is_view && !is_table && !is_summary {
            return;
        }

        let (name_parts, mut header_end) = read_dotted_ident(tokens, pos);
        if name_parts.is_empty() {
            return;
        }
        let raw_target_name = name_parts.join(".");
        let target_base_lower = name_parts.last().unwrap().to_lowercase();

        let mut schema_scan = header_end;
        if schema_scan + 1 < n && tokens[schema_scan].is_kw("I18N") {
            schema_scan += 2;
        }
        let mut declared_cols = Vec::new();
        if schema_scan < n && tokens[schema_scan].is_sym("(") {
            if let Some(end_p) = match_paren_tokens(tokens, schema_scan) {
                declared_cols = parse_vql_columns(&tokens[schema_scan + 1..end_p]);
                header_end = end_p + 1;
            }
        }

        let folders = self.extract_kv_string(tokens, "FOLDER");
        let folder = folders.last().map(|s| s.trim().to_string()).unwrap_or_default();
        let descs = self.extract_kv_string(tokens, "DESCRIPTION");
        let description = descs.last().map(|s| s.trim().to_string()).unwrap_or_default();
        let dlq_vals = self.extract_kv_string(tokens, "DATA_LOAD_QUERY");

        let mut wrapper_refs: Vec<Vec<String>> = Vec::new();
        for k in header_end..n.saturating_sub(3) {
            if tokens[k].is_kw("WRAPPER") && tokens[k + 1].is_sym("(") {
                if let Some(w_end) = match_paren_tokens(tokens, k + 1) {
                    let inner_pos = k + 2;
                    if inner_pos < w_end && tokens[inner_pos].kind == TokKind::Word {
                        let (p_first, np_first) = read_dotted_ident(tokens, inner_pos);
                        let (p_second, _) = read_dotted_ident(tokens, np_first);
                        if !p_second.is_empty() {
                            wrapper_refs.push(p_second);
                        } else if !p_first.is_empty()
                            && !matches!(
                                tokens[inner_pos].lower().as_str(),
                                "jdbc" | "df" | "json" | "ws" | "xml" | "odbc" | "custom"
                            )
                        {
                            wrapper_refs.push(p_first);
                        }
                    }
                }
            }
        }

        let distinct_wrappers: Vec<Vec<String>> = wrapper_refs
            .into_iter()
            .filter(|w| {
                w.last().unwrap().to_lowercase() != target_base_lower
                    || self.id_lookup.contains_key(&w.join(".").to_lowercase())
            })
            .collect();

        let target_type = if is_summary {
            NodeType::DynamicTable
        } else if is_view {
            NodeType::View
        } else if mat_mod.is_empty() && !distinct_wrappers.is_empty() && dlq_vals.is_empty() {
            NodeType::BaseView
        } else {
            NodeType::Table
        };

        let target_id = self.register_node(
            &raw_target_name,
            target_type,
            false,
            Some(raw_stmt.to_string()),
            folder,
            description,
            declared_cols,
            true,
        );
        if target_id.is_empty() {
            return;
        }
        let eff_mat = if !mat_mod.is_empty() {
            mat_mod.as_str()
        } else if target_type == NodeType::BaseView {
            "base_view"
        } else {
            ""
        };
        if !eff_mat.is_empty() {
            if let Some(nd) = self.nodes.get_mut(&target_id) {
                nd.metadata
                    .insert("materialized".to_string(), serde_json::Value::String(eff_mat.to_string()));
            }
        }
        // Detect active CACHE FULL / CACHE PARTIAL (skipping CACHE OFF / INVALIDATE)
        let mut cache_mode = "";
        for k in header_end..n.saturating_sub(1) {
            if tokens[k].is_kw("CACHE") {
                if tokens[k + 1].is_kw("FULL") {
                    cache_mode = "full";
                } else if tokens[k + 1].is_kw("PARTIAL") {
                    cache_mode = "partial";
                }
            }
        }
        if !cache_mode.is_empty() {
            if let Some(nd) = self.nodes.get_mut(&target_id) {
                nd.metadata
                    .insert("cache_mode".to_string(), serde_json::Value::String(cache_mode.to_string()));
            }
        }
        let target_db = self
            .nodes
            .get(&target_id)
            .map(|nd| nd.database.clone())
            .unwrap_or_default();

        for w_parts in &distinct_wrappers {
            let w_id = self.resolve_dependency(w_parts, &target_db, Some(NodeType::Wrapper));
            if w_id != target_id {
                self.add_edge(&w_id, &target_id, EdgeKind::WrapperSource, Vec::new());
            }
        }

        if is_view {
            for k in header_end..n.saturating_sub(2) {
                if tokens[k].is_kw("SET") && tokens[k + 1].is_kw("IMPLEMENTATION") {
                    let (impl_parts, _) = read_dotted_ident(tokens, k + 2);
                    if !impl_parts.is_empty() {
                        let impl_id = self.resolve_dependency(&impl_parts, &target_db, Some(NodeType::View));
                        self.add_edge(&impl_id, &target_id, EdgeKind::Implementation, Vec::new());
                    }
                }
            }
        }

        for desc_raw in &descs {
            for cap in desc_src_re.captures_iter(desc_raw) {
                let src_parts: Vec<String> = clean_ident(&cap[1])
                    .split('.')
                    .filter(|s| !s.is_empty())
                    .map(String::from)
                    .collect();
                if !src_parts.is_empty() {
                    let src_id = self.resolve_dependency(&src_parts, &target_db, None);
                    self.add_edge(&src_id, &target_id, EdgeKind::Description, Vec::new());
                }
            }
        }

        let mut query_slice: &[VqlToken] = &[];
        let mut depth: usize = 0;
        for (k, tok) in tokens.iter().enumerate().skip(header_end) {
            if tok.is_sym("(") {
                depth += 1;
            } else if tok.is_sym(")") {
                depth = depth.saturating_sub(1);
            } else if depth == 0 && tok.is_kw("AS") {
                query_slice = &tokens[k + 1..];
                break;
            }
        }

        if !query_slice.is_empty() {
            let (out_cols, _) = self.parse_query_tokens(query_slice, &target_id, &target_db, &HashMap::new(), true);
            if !out_cols.is_empty() {
                if let Some(nd) = self.nodes.get_mut(&target_id) {
                    nd.columns = merge_columns(&nd.columns, &out_cols);
                }
            }
        } else if !is_view {
            for dlq in dlq_vals {
                let dlq_tokens = tokenize_vql(&dlq);
                let (out_cols, _) = self.parse_query_tokens(&dlq_tokens, &target_id, &target_db, &HashMap::new(), true);
                if !out_cols.is_empty() {
                    if let Some(nd) = self.nodes.get_mut(&target_id) {
                        nd.columns = merge_columns(&nd.columns, &out_cols);
                    }
                }
            }
        }
    }

    fn parse(mut self, content: &str) -> Result<DataFlowGraph, String> {
        static VALID_KW: OnceLock<Regex> = OnceLock::new();
        let valid_kw = VALID_KW.get_or_init(|| {
            Regex::new(
                r"(?i)\b(CREATE|SELECT|FROM|JOIN|VIEW|TABLE|DATASOURCE|WRAPPER|ASSOCIATION|CONNECT|INSERT|UPDATE|DELETE|DROP|ALTER|WITH)\b",
            )
            .unwrap()
        });
        if content.trim().is_empty() || !valid_kw.is_match(content) {
            return Err("Invalid SQL/VQL: content is empty or contains no SQL keywords.".to_string());
        }

        let tokens = tokenize_vql(content);
        for (stmt_toks, raw_stmt) in split_token_statements(&tokens, content) {
            self.process_statement(&stmt_toks, &raw_stmt);
        }

        for ((src_id, tgt_id, kind), mappings) in &mut self.edges {
            if *kind != EdgeKind::Implementation || !mappings.is_empty() {
                continue;
            }
            let (Some(src_node), Some(tgt_node)) = (self.nodes.get(src_id), self.nodes.get(tgt_id)) else {
                continue;
            };
            if src_node.columns.is_empty() || tgt_node.columns.is_empty() {
                continue;
            }
            let mut inferred = Vec::new();
            for tgt_col in &tgt_node.columns {
                if tgt_col.name.is_empty() {
                    continue;
                }
                if let Some(src_col) = src_node
                    .columns
                    .iter()
                    .find(|c| !c.name.is_empty() && c.name.eq_ignore_ascii_case(&tgt_col.name))
                {
                    inferred.push(ColumnMapping {
                        source_column: src_col.name.clone(),
                        target_column: tgt_col.name.clone(),
                        transform: "direct".to_string(),
                    });
                }
            }
            if !inferred.is_empty() {
                *mappings = merge_column_mappings(mappings, &inferred);
            }
        }

        let mut nodes: Vec<Node> = self.nodes.into_values().collect();
        nodes.sort_by(|a, b| a.id.cmp(&b.id));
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
            source: self.source,
            dialect: Dialect::Denodo,
            nodes,
            edges,
            warnings: self.warnings,
            stats: GraphStats::default(),
        };
        graph.stats = compute_stats(&graph);
        Ok(graph)
    }
}

pub fn parse_denodo(content: &str, source: &str) -> Result<DataFlowGraph, String> {
    DenodoParser::new(source.to_string()).parse(content)
}
