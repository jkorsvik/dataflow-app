use crate::graph::compute_stats;
use crate::models::{
    merge_column_mappings, merge_columns, ColumnInfo, ColumnMapping, DataFlowGraph, Dialect, Edge,
    EdgeKind, GraphStats, Node, NodeType,
};
use crate::parsers::sql::extract_dbt_sql_lineage;
use regex::Regex;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::OnceLock;

#[cfg(feature = "fs")]
mod project;
#[cfg(feature = "fs")]
pub use project::parse_dbt_project;
mod metrics;

fn json_str(val: &Value, key: &str) -> String {
    val.get(key)
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

fn json_tags(val: &Value) -> Vec<String> {
    val.get("tags")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default()
}

fn json_nested_str(val: &Value, key: &str, cfg_key: &str) -> String {
    let direct = json_str(val, key);
    if !direct.is_empty() {
        return direct;
    }
    val.get("config")
        .map(|c| json_str(c, cfg_key))
        .unwrap_or_default()
}

fn extract_owner_value(owner_val: Option<&Value>) -> String {
    let Some(ov) = owner_val else {
        return String::new();
    };
    if let Some(s) = ov.as_str() {
        return s.trim().to_string();
    }
    if let Some(obj) = ov.as_object() {
        for k in ["name", "email", "team"] {
            if let Some(s) = obj.get(k).and_then(|v| v.as_str()) {
                let t = s.trim();
                if !t.is_empty() {
                    return t.to_string();
                }
            }
        }
    }
    String::new()
}

fn insert_manifest_governance_meta(item: &Value, node: &mut Node) {
    let pkg = json_str(item, "package_name");
    if !pkg.is_empty() {
        node.metadata
            .insert("package".to_string(), Value::String(pkg));
    }
    let grp = json_nested_str(item, "group", "group");
    if !grp.is_empty() {
        node.metadata
            .insert("group".to_string(), Value::String(grp));
    }
    let acc = json_nested_str(item, "access", "access").to_lowercase();
    if !acc.is_empty() {
        node.metadata
            .insert("access".to_string(), Value::String(acc));
    }
    let owner = [
        item.get("meta").and_then(|m| m.get("owner")),
        item.get("config")
            .and_then(|c| c.get("meta"))
            .and_then(|m| m.get("owner")),
        item.get("owner"),
    ]
    .into_iter()
    .map(extract_owner_value)
    .find(|s| !s.is_empty())
    .unwrap_or_default();
    if !owner.is_empty() {
        node.metadata
            .insert("owner".to_string(), Value::String(owner));
    }
}

fn extract_json_columns(val: &Value) -> Vec<ColumnInfo> {
    let mut cols = Vec::new();
    let Some(obj) = val.get("columns").and_then(|c| c.as_object()) else {
        return cols;
    };
    for (k, cval) in obj {
        let name = json_str(cval, "name");
        let cname = if name.is_empty() { k.clone() } else { name };
        cols.push(ColumnInfo {
            name: cname,
            data_type: json_str(cval, "data_type"),
            description: json_str(cval, "description"),
            ..Default::default()
        });
    }
    cols
}

fn sanitize_ident(s: &str) -> String {
    s.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

struct JinjaSubstituted {
    sql: String,
    unresolved: bool,
    surrogate_to_dbt_id: HashMap<String, String>,
    referenced_nodes: Vec<(String, NodeType, EdgeKind, String)>,
    config_schema: String,
    config_database: String,
    config_alias: String,
    config_materialized: String,
}

fn parse_jinja_vars(raw: &str) -> HashMap<String, String> {
    static SET_RE: OnceLock<Regex> = OnceLock::new();
    let set_re = SET_RE.get_or_init(|| {
        Regex::new(r#"(?s)\{%-?\s*set\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*['"]([^'"]*)['"]\s*-?%\}"#)
            .unwrap()
    });
    let mut vars = HashMap::new();
    for cap in set_re.captures_iter(raw) {
        vars.insert(cap[1].to_lowercase(), cap[2].to_string());
    }
    vars
}

fn resolve_jinja_arg(raw_arg: &str, vars: &HashMap<String, String>) -> String {
    let trimmed = raw_arg.trim();
    if (trimmed.starts_with('\'') && trimmed.ends_with('\'') && trimmed.len() >= 2)
        || (trimmed.starts_with('"') && trimmed.ends_with('"') && trimmed.len() >= 2)
    {
        return trimmed[1..trimmed.len() - 1].trim().to_string();
    }
    vars.get(&trimmed.to_lowercase())
        .cloned()
        .unwrap_or_default()
}

fn split_args_respecting_quotes(raw: &str) -> Vec<(Option<String>, String)> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    for c in raw.chars() {
        match quote {
            Some(q) => {
                cur.push(c);
                if c == q {
                    quote = None;
                }
            }
            None => {
                if c == '\'' || c == '"' {
                    quote = Some(c);
                    cur.push(c);
                } else if c == ',' {
                    if !cur.trim().is_empty() {
                        out.push(split_kwarg(&cur));
                    }
                    cur.clear();
                } else {
                    cur.push(c);
                }
            }
        }
    }
    if !cur.trim().is_empty() {
        out.push(split_kwarg(&cur));
    }
    out
}

fn split_kwarg(piece: &str) -> (Option<String>, String) {
    let mut quote: Option<char> = None;
    for (idx, ch) in piece.char_indices() {
        match quote {
            Some(q) if ch == q => quote = None,
            Some(_) => {}
            None if ch == '\'' || ch == '"' => quote = Some(ch),
            None if ch == '=' => {
                let key = piece[..idx].trim().to_lowercase();
                let val = piece[idx + 1..].trim().to_string();
                return (Some(key), val);
            }
            None => {}
        }
    }
    (None, piece.trim().to_string())
}

fn substitute_jinja_sql(
    raw: &str,
    default_project: &str,
    known_id_by_name: &HashMap<String, String>,
    known_id_by_src: &HashMap<(String, String), String>,
) -> JinjaSubstituted {
    static COMMENT_RE: OnceLock<Regex> = OnceLock::new();
    static CONFIG_RE: OnceLock<Regex> = OnceLock::new();
    static REF_RE: OnceLock<Regex> = OnceLock::new();
    static SOURCE_RE: OnceLock<Regex> = OnceLock::new();
    static TAG_BLOCK_RE: OnceLock<Regex> = OnceLock::new();
    static TAG_EXPR_RE: OnceLock<Regex> = OnceLock::new();

    let comment_re = COMMENT_RE.get_or_init(|| Regex::new(r"(?s)\{#.*?#\}").unwrap());
    let config_re =
        CONFIG_RE.get_or_init(|| Regex::new(r"(?is)\{\{-?\s*config\s*\((.*?)\)\s*-?\}\}").unwrap());
    let ref_re =
        REF_RE.get_or_init(|| Regex::new(r"(?is)\{\{-?\s*ref\s*\((.*?)\)\s*-?\}\}").unwrap());
    let source_re =
        SOURCE_RE.get_or_init(|| Regex::new(r"(?is)\{\{-?\s*source\s*\((.*?)\)\s*-?\}\}").unwrap());
    let tag_block_re = TAG_BLOCK_RE.get_or_init(|| Regex::new(r"(?s)\{%-?.*?-?%\}").unwrap());
    let tag_expr_re = TAG_EXPR_RE.get_or_init(|| Regex::new(r"(?s)\{\{-?.*?-?\}\}").unwrap());

    let cleaned_comments = comment_re.replace_all(raw, " ");
    let vars = parse_jinja_vars(&cleaned_comments);
    // Only substitute literal ref/source assignments. Project code is never run.
    static BIND_RE: OnceLock<Regex> = OnceLock::new();
    static USE_RE: OnceLock<Regex> = OnceLock::new();
    let bind = BIND_RE.get_or_init(|| {
        Regex::new(r"(?is)\{%-?\s*set\s+(\w+)\s*=\s*((?:ref|source)\s*\([^)]*\))\s*-?%\}").unwrap()
    });
    let uses = USE_RE.get_or_init(|| Regex::new(r"\{\{-?\s*(\w+)\s*-?\}\}").unwrap());
    let assignments: HashMap<_, _> = bind
        .captures_iter(&cleaned_comments)
        .map(|c| (c[1].to_lowercase(), format!("{{{{ {} }}}}", &c[2])))
        .collect();
    let without_bindings = bind.replace_all(&cleaned_comments, " ");
    let cleaned_comments = uses.replace_all(&without_bindings, |c: &regex::Captures<'_>| {
        assignments
            .get(&c[1].to_lowercase())
            .cloned()
            .unwrap_or_else(|| c[0].to_string())
    });

    let mut config_schema = String::new();
    let mut config_database = String::new();
    let mut config_alias = String::new();
    let mut config_materialized = String::new();
    for cap in config_re.captures_iter(&cleaned_comments) {
        for (k, v) in split_args_respecting_quotes(&cap[1]) {
            let val = resolve_jinja_arg(&v, &vars);
            match k.as_deref() {
                Some("schema") => config_schema = val,
                Some("database") => config_database = val,
                Some("alias") => config_alias = val,
                Some("materialized") => config_materialized = val,
                _ => {}
            }
        }
    }
    let without_config = config_re.replace_all(&cleaned_comments, " ").to_string();

    let mut surrogate_to_dbt_id = HashMap::new();
    let mut referenced_nodes = Vec::new();
    let mut surr_counter = 0usize;
    let mut unresolved = false;

    let after_ref = ref_re
        .replace_all(&without_config, |caps: &regex::Captures<'_>| {
            let args = split_args_respecting_quotes(&caps[1]);
            let mut pkg = String::new();
            let mut model = String::new();
            let mut pos = Vec::new();
            for (k, v) in args {
                let val = resolve_jinja_arg(&v, &vars);
                match k.as_deref() {
                    Some("package") | Some("project") => pkg = val,
                    Some("model_name") | Some("model") | Some("name") => model = val,
                    None if !val.is_empty() => pos.push(val),
                    _ => {}
                }
            }
            if model.is_empty() {
                if pos.len() >= 2 {
                    pkg = pos[0].clone();
                    model = pos[1].clone();
                } else if let Some(first) = pos.first() {
                    model = first.clone();
                }
            }
            if model.is_empty() {
                unresolved = true;
                return "unknown_ref".to_string();
            }
            let dbt_id = known_id_by_name
                .get(&model.to_lowercase())
                .filter(|id| {
                    pkg.is_empty() || pkg == default_project || id.split('.').nth(1) == Some(&pkg)
                })
                .cloned()
                .unwrap_or_else(|| {
                    let p = if pkg.is_empty() {
                        default_project
                    } else {
                        &pkg
                    };
                    format!("model.{p}.{model}")
                });
            surr_counter += 1;
            let surr = format!("dbt_ref__{}_{surr_counter}", sanitize_ident(&model));
            surrogate_to_dbt_id.insert(surr.clone(), dbt_id.clone());
            let kind = match dbt_id.split('.').next() {
                Some("seed") => NodeType::DbtSeed,
                Some("snapshot") => NodeType::DbtSnapshot,
                _ => NodeType::DbtModel,
            };
            referenced_nodes.push((dbt_id, kind, EdgeKind::DbtRef, model));
            surr
        })
        .to_string();

    let after_source = source_re
        .replace_all(&after_ref, |caps: &regex::Captures<'_>| {
            let args = split_args_respecting_quotes(&caps[1]);
            let mut src_name = String::new();
            let mut tbl_name = String::new();
            let mut pos = Vec::new();
            for (k, v) in args {
                let val = resolve_jinja_arg(&v, &vars);
                match k.as_deref() {
                    Some("source_name") | Some("source") => src_name = val,
                    Some("table_name") | Some("table") | Some("name") => tbl_name = val,
                    None if !val.is_empty() => pos.push(val),
                    _ => {}
                }
            }
            if src_name.is_empty() && !pos.is_empty() {
                src_name = pos[0].clone();
            }
            if tbl_name.is_empty() && pos.len() >= 2 {
                tbl_name = pos[1].clone();
            }
            if src_name.is_empty() || tbl_name.is_empty() {
                unresolved = true;
                return "unknown_source".to_string();
            }
            let dbt_id = known_id_by_src
                .get(&(src_name.to_lowercase(), tbl_name.to_lowercase()))
                .cloned()
                .unwrap_or_else(|| format!("source.{default_project}.{src_name}.{tbl_name}"));
            surr_counter += 1;
            let surr = format!(
                "dbt_src__{}_{}_{surr_counter}",
                sanitize_ident(&src_name),
                sanitize_ident(&tbl_name)
            );
            surrogate_to_dbt_id.insert(surr.clone(), dbt_id.clone());
            referenced_nodes.push((
                dbt_id,
                NodeType::DbtSource,
                EdgeKind::DbtSource,
                format!("{src_name}.{tbl_name}"),
            ));
            surr
        })
        .to_string();

    let after_blocks = tag_block_re.replace_all(&after_source, " ").to_string();
    unresolved |= tag_expr_re.is_match(&after_blocks);
    // A macro can supply the entire query in a CTE. Keep its boundary intact
    // without inventing a field name or allowing the macro to hide later CTEs.
    static CTE_MACRO: OnceLock<Regex> = OnceLock::new();
    let cte_macro =
        CTE_MACRO.get_or_init(|| Regex::new(r"(?is)(\bas\s*\(\s*)\{\{[^{}]*\}\}(\s*\))").unwrap());
    let queries = cte_macro.replace_all(&after_blocks, "${1} SELECT * ${2}");
    let final_sql = tag_expr_re.replace_all(&queries, " 1 ").to_string();

    JinjaSubstituted {
        sql: final_sql,
        unresolved,
        surrogate_to_dbt_id,
        referenced_nodes,
        config_schema,
        config_database,
        config_alias,
        config_materialized,
    }
}

pub fn classify_dbt_layer(
    node_type: NodeType,
    label: &str,
    folder: &str,
    schema: &str,
    tags: &[String],
    materialized: &str,
) -> &'static str {
    match node_type {
        NodeType::DbtSource => return "source",
        NodeType::DbtSeed => return "seed",
        NodeType::DbtSnapshot => return "snapshot",
        NodeType::DbtSemanticModel => return "semantic",
        NodeType::DbtMetric => return "metric",
        NodeType::DbtExposure => return "exposure",
        NodeType::Cte => return "cte",
        NodeType::DbtModel => {}
        _ => return "model",
    }

    let base = label
        .rsplit('.')
        .next()
        .unwrap_or(label)
        .trim()
        .to_lowercase();

    let starts_with_any = |prefixes: &[&str]| prefixes.iter().any(|p| base.starts_with(p));
    if starts_with_any(&["stg_", "stage_", "base_", "src_"]) {
        return "staging";
    }
    if starts_with_any(&[
        "rv_", "hub_", "lnk_", "link_", "sat_", "h_", "l_", "s_", "eff_sat_", "ma_sat_", "tlink_",
    ]) {
        return "raw_vault";
    }
    if starts_with_any(&["bv_", "pit_", "brg_", "bridge_"]) {
        return "business_vault";
    }
    if starts_with_any(&["int_", "prep_", "wrk_", "tmp_"]) {
        return "intermediate";
    }
    if starts_with_any(&["dim_"]) {
        return "dimension";
    }
    if starts_with_any(&["fct_", "fact_"]) {
        return "fact";
    }
    if starts_with_any(&[
        "mart_", "dm_", "rpt_", "rep_", "obt_", "kpi_", "aggr_", "agg_",
    ]) {
        return "mart";
    }

    if materialized.trim().eq_ignore_ascii_case("ephemeral") {
        return "intermediate";
    }

    let classify_text_and_tokens = |raw: &str| -> Option<&'static str> {
        let low = raw.trim().to_lowercase();
        if low.is_empty() {
            return None;
        }
        if low.contains("raw_vault") || low.contains("rawvault") {
            return Some("raw_vault");
        }
        if low.contains("business_vault") || low.contains("businessvault") {
            return Some("business_vault");
        }
        for tok in low
            .split(['/', '\\', '.', '_', '-', ' '])
            .filter(|t| !t.is_empty())
        {
            match tok {
                "raw_vault" | "rawvault" | "vault" | "rv" => return Some("raw_vault"),
                "business_vault" | "businessvault" | "bv" => return Some("business_vault"),
                "staging" | "stage" | "bronze" | "landing" | "raw" => return Some("staging"),
                "intermediate" | "int" | "silver" | "prep" | "core" => return Some("intermediate"),
                "dimensions" | "dimension" | "dim" => return Some("dimension"),
                "facts" | "fact" | "fct" => return Some("fact"),
                "marts" | "mart" | "reporting" | "reports" | "gold" | "presentation"
                | "consumption" | "msmt" | "analytics" => return Some("mart"),
                _ => {}
            }
        }
        None
    };

    if let Some(layer) = classify_text_and_tokens(folder) {
        return layer;
    }
    if let Some(layer) = classify_text_and_tokens(schema) {
        return layer;
    }
    for tag in tags {
        if let Some(layer) = classify_text_and_tokens(tag) {
            return layer;
        }
    }

    "model"
}

pub fn parse_dbt_manifest(content: &str, source: &str) -> Result<DataFlowGraph, String> {
    let manifest: Value =
        serde_json::from_str(content).map_err(|e| format!("Invalid dbt manifest JSON: {e}"))?;
    for key in [
        "nodes",
        "sources",
        "metrics",
        "exposures",
        "semantic_models",
    ] {
        if manifest.get(key).is_some_and(|item| !item.is_object()) {
            return Err(format!("Expected an object for {key} in the dbt manifest."));
        }
    }
    if manifest.get("nodes").is_none() && manifest.get("sources").is_none() {
        return Err("No dbt nodes or sources in this manifest.".to_string());
    }
    let mut nodes: BTreeMap<String, Node> = BTreeMap::new();
    let mut edges: BTreeMap<(String, String, EdgeKind), Vec<ColumnMapping>> = BTreeMap::new();
    let mut warnings: Vec<String> = Vec::new();
    let mut raw_sql_by_id: HashMap<String, String> = HashMap::new();
    let mut depends_by_id: HashMap<String, Vec<String>> = HashMap::new();
    let mut known_id_by_name: HashMap<String, String> = HashMap::new();
    let mut known_id_by_src: HashMap<(String, String), String> = HashMap::new();

    if let Some(sources_obj) = manifest.get("sources").and_then(|s| s.as_object()) {
        for (uid, s) in sources_obj {
            let source_name = json_str(s, "source_name");
            let name = json_str(s, "name");
            let label = if !source_name.is_empty() && !name.is_empty() {
                format!("{source_name}.{name}")
            } else if !name.is_empty() {
                name.clone()
            } else {
                uid.clone()
            };
            let db = json_str(s, "database");
            let schema = json_str(s, "schema");
            let tbl_or_label = if !name.is_empty() {
                name.clone()
            } else {
                label.clone()
            };
            let full_name = [db.as_str(), schema.as_str(), tbl_or_label.as_str()]
                .into_iter()
                .filter(|p| !p.is_empty())
                .collect::<Vec<_>>()
                .join(".");
            let full = if full_name.is_empty() {
                label.clone()
            } else {
                full_name
            };
            let mut node = Node::new(uid.clone(), label.clone(), full, NodeType::DbtSource);
            node.database = db;
            node.schema = schema;
            node.folder = source_name.clone();
            node.description = json_str(s, "description");
            node.tags = json_tags(s);
            node.columns = extract_json_columns(s);
            if !source_name.is_empty() {
                node.metadata.insert(
                    "source_name".to_string(),
                    Value::String(source_name.clone()),
                );
            }
            node.metadata
                .insert("layer".to_string(), Value::String("source".to_string()));
            insert_manifest_governance_meta(s, &mut node);
            if !source_name.is_empty() && !name.is_empty() {
                known_id_by_src.insert(
                    (source_name.to_lowercase(), name.to_lowercase()),
                    uid.clone(),
                );
            }
            known_id_by_name.insert(name.to_lowercase(), uid.clone());
            nodes.insert(uid.clone(), node);
        }
    }

    if let Some(nodes_obj) = manifest.get("nodes").and_then(|n| n.as_object()) {
        for (uid, n) in nodes_obj {
            let rtype = json_str(n, "resource_type").to_lowercase();
            let node_type = match rtype.as_str() {
                "model" | "analysis" => NodeType::DbtModel,
                "seed" => NodeType::DbtSeed,
                "snapshot" => NodeType::DbtSnapshot,
                "source" => NodeType::DbtSource,
                _ => continue,
            };
            let label = {
                let nm = json_str(n, "name");
                if nm.is_empty() {
                    uid.clone()
                } else {
                    nm
                }
            };
            let db = json_str(n, "database");
            let schema = json_str(n, "schema");
            let alias = json_str(n, "alias");
            let obj_name = if !alias.is_empty() {
                alias.as_str()
            } else {
                label.as_str()
            };
            let full_name = [db.as_str(), schema.as_str(), obj_name]
                .into_iter()
                .filter(|p| !p.is_empty())
                .collect::<Vec<_>>()
                .join(".");
            let full = if full_name.is_empty() {
                label.clone()
            } else {
                full_name
            };
            let mut node = Node::new(uid.clone(), label.clone(), full, node_type);
            node.database = db;
            node.schema = schema;
            node.description = json_str(n, "description");
            node.tags = json_tags(n);
            node.columns = extract_json_columns(n);
            if let Some(fqn) = n.get("fqn").and_then(|f| f.as_array()) {
                let parts: Vec<&str> = fqn.iter().filter_map(|p| p.as_str()).collect();
                if parts.len() > 2 {
                    node.folder = parts[1..parts.len() - 1].join("/");
                }
            }
            let materialized = n
                .get("config")
                .and_then(|c| c.get("materialized"))
                .and_then(|m| m.as_str())
                .map(|s| s.trim().to_lowercase())
                .unwrap_or_default();
            if !materialized.is_empty() {
                node.metadata.insert(
                    "materialized".to_string(),
                    Value::String(materialized.clone()),
                );
            }
            let layer = classify_dbt_layer(
                node.node_type,
                &node.label,
                &node.folder,
                &node.schema,
                &node.tags,
                &materialized,
            );
            node.metadata
                .insert("layer".to_string(), Value::String(layer.to_string()));
            insert_manifest_governance_meta(n, &mut node);
            let code = ["compiled_code", "compiled_sql", "raw_code", "raw_sql"]
                .iter()
                .map(|k| json_str(n, k))
                .find(|s| !s.is_empty());
            if let Some(sql_str) = code {
                raw_sql_by_id.insert(uid.clone(), sql_str.clone());
                node.definition = Some(sql_str);
            }
            let deps: Vec<String> = n
                .get("depends_on")
                .and_then(|d| d.get("nodes"))
                .and_then(|arr| arr.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(String::from))
                        .collect()
                })
                .unwrap_or_default();
            depends_by_id.insert(uid.clone(), deps);
            known_id_by_name.insert(label.to_lowercase(), uid.clone());
            nodes.insert(uid.clone(), node);
        }
    }

    for (section, ntype) in [
        ("semantic_models", NodeType::DbtSemanticModel),
        ("metrics", NodeType::DbtMetric),
        ("exposures", NodeType::DbtExposure),
    ] {
        if let Some(sec_obj) = manifest.get(section).and_then(|s| s.as_object()) {
            for (uid, item) in sec_obj {
                let label = {
                    let nm = json_str(item, "name");
                    if nm.is_empty() {
                        uid.clone()
                    } else {
                        nm
                    }
                };
                let mut node = Node::new(uid.clone(), label.clone(), uid.clone(), ntype);
                node.description = json_str(item, "description");
                node.tags = json_tags(item);
                node.columns = extract_json_columns(item);
                if ntype == NodeType::DbtMetric {
                    metrics::annotate(&mut node, item);
                }
                let layer = classify_dbt_layer(node.node_type, &node.label, "", "", &node.tags, "");
                node.metadata
                    .insert("layer".to_string(), Value::String(layer.to_string()));
                insert_manifest_governance_meta(item, &mut node);
                let deps: Vec<String> = item
                    .get("depends_on")
                    .and_then(|d| d.get("nodes"))
                    .and_then(|arr| arr.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|v| v.as_str().map(String::from))
                            .collect()
                    })
                    .unwrap_or_default();
                depends_by_id.insert(uid.clone(), deps);
                nodes.insert(uid.clone(), node);
            }
        }
    }

    let mut add_edge = |src: &str, tgt: &str, kind: EdgeKind, mappings: Vec<ColumnMapping>| {
        if src.is_empty() || tgt.is_empty() || src == tgt {
            return;
        }
        let entry = edges
            .entry((src.to_string(), tgt.to_string(), kind))
            .or_default();
        if !mappings.is_empty() {
            *entry = merge_column_mappings(entry, &mappings);
        }
    };

    for (tgt_id, deps) in &depends_by_id {
        let tgt_is_exposure = nodes
            .get(tgt_id)
            .map(|n| n.node_type == NodeType::DbtExposure)
            .unwrap_or(false);
        for src_id in deps {
            if !nodes.contains_key(src_id) {
                continue;
            }
            let kind = if tgt_is_exposure {
                EdgeKind::DbtExposure
            } else if src_id.starts_with("source.") {
                EdgeKind::DbtSource
            } else {
                EdgeKind::DbtRef
            };
            add_edge(src_id, tgt_id, kind, Vec::new());
        }
    }

    if let Some(parent_map) = manifest.get("parent_map").and_then(|p| p.as_object()) {
        for (tgt_id, arr) in parent_map {
            if !nodes.contains_key(tgt_id) {
                continue;
            }
            let tgt_is_exposure = nodes
                .get(tgt_id)
                .map(|n| n.node_type == NodeType::DbtExposure)
                .unwrap_or(false);
            if let Some(parents) = arr.as_array() {
                for p in parents {
                    let Some(src_id) = p.as_str() else { continue };
                    if !nodes.contains_key(src_id) {
                        continue;
                    }
                    let kind = if tgt_is_exposure {
                        EdgeKind::DbtExposure
                    } else if src_id.starts_with("source.") {
                        EdgeKind::DbtSource
                    } else {
                        EdgeKind::DbtRef
                    };
                    add_edge(src_id, tgt_id, kind, Vec::new());
                }
            }
        }
    }

    // Extract SQL column-level lineage in dependency order (sources -> staging -> marts)
    let mut remaining: Vec<String> = raw_sql_by_id.keys().cloned().collect();
    remaining.sort();
    let mut processed: HashSet<String> = HashSet::new();
    for _pass in 0..=remaining.len() {
        let mut progressed = false;
        let next_batch: Vec<String> = remaining
            .iter()
            .filter(|id| {
                !processed.contains(*id)
                    && depends_by_id
                        .get(*id)
                        .map(|deps| {
                            deps.iter()
                                .all(|d| !raw_sql_by_id.contains_key(d) || processed.contains(d))
                        })
                        .unwrap_or(true)
            })
            .cloned()
            .collect();

        let batch = if next_batch.is_empty() {
            remaining
                .iter()
                .filter(|id| !processed.contains(*id))
                .cloned()
                .collect()
        } else {
            next_batch
        };
        if batch.is_empty() {
            break;
        }
        for uid in batch {
            processed.insert(uid.clone());
            progressed = true;
            let Some(sql_raw) = raw_sql_by_id.get(&uid) else {
                continue;
            };
            let known_cols: HashMap<String, Vec<ColumnInfo>> = nodes
                .iter()
                .map(|(k, v)| (k.clone(), v.columns.clone()))
                .collect();
            let mut local_by_name = known_id_by_name.clone();
            if let Some(deps) = depends_by_id.get(&uid) {
                for d in deps {
                    if let Some(dn) = nodes.get(d) {
                        local_by_name.insert(dn.label.to_lowercase(), d.clone());
                        if !dn.database.is_empty() && !dn.schema.is_empty() {
                            // also index compiled FQN database.schema.name -> uid
                            local_by_name.insert(
                                format!("{}.{}.{}", dn.database, dn.schema, dn.label)
                                    .to_lowercase(),
                                d.clone(),
                            );
                        }
                        local_by_name.insert(
                            format!("{}.{}", dn.schema, dn.label).to_lowercase(),
                            d.clone(),
                        );
                    }
                }
            }
            let mut subst = substitute_jinja_sql(sql_raw, "dbt", &local_by_name, &known_id_by_src);
            // Also register compiled table names matching upstream dependencies
            if let Some(deps) = depends_by_id.get(&uid) {
                for d in deps {
                    if let Some(dn) = nodes.get(d) {
                        if !dn.schema.is_empty() {
                            let bare = dn.label.split('.').next_back().unwrap_or(&dn.label);
                            subst
                                .surrogate_to_dbt_id
                                .entry(format!("{}.{bare}", dn.schema))
                                .or_insert_with(|| d.clone());
                            if !dn.database.is_empty() {
                                subst
                                    .surrogate_to_dbt_id
                                    .entry(format!("{}.{}.{bare}", dn.database, dn.schema))
                                    .or_insert_with(|| d.clone());
                            }
                        }
                    }
                }
            }

            let (out_cols, cte_nodes, sql_edges) = extract_dbt_sql_lineage(
                &subst.sql,
                Dialect::Postgres,
                &uid,
                &subst.surrogate_to_dbt_id,
                &known_cols,
            );
            if !out_cols.is_empty() {
                if let Some(nd) = nodes.get_mut(&uid) {
                    nd.columns = merge_columns(&nd.columns, &out_cols);
                }
            }
            for cn in cte_nodes {
                nodes.entry(cn.id.clone()).or_insert(cn);
            }
            for e in sql_edges {
                let kind = if e.source.contains("::cte::") || e.target.contains("::cte::") {
                    EdgeKind::Dependency
                } else if e.source.starts_with("source.") {
                    EdgeKind::DbtSource
                } else {
                    EdgeKind::DbtRef
                };
                if nodes.contains_key(&e.source) && nodes.contains_key(&e.target) {
                    add_edge(&e.source, &e.target, kind, e.column_lineage);
                }
            }
        }
        if !progressed {
            break;
        }
    }

    if nodes.is_empty() {
        warnings.push("Manifest contained no models, sources, or exposures.".to_string());
    }

    let edge_list: Vec<Edge> = edges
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
        source: source.to_string(),
        dialect: Dialect::Dbt,
        nodes: nodes.into_values().collect(),
        edges: edge_list,
        warnings,
        stats: GraphStats::default(),
    };
    graph.stats = compute_stats(&graph);
    Ok(graph)
}

fn model_node(content: &str, source: &str, project: Option<&str>, is_snapshot: bool) -> Node {
    static SNAPSHOT_RE: OnceLock<Regex> = OnceLock::new();
    let snapshot = SNAPSHOT_RE
        .get_or_init(|| {
            Regex::new(r"(?is)\{%-?\s*snapshot\s+([A-Za-z_][A-Za-z0-9_]*)\s*-?%\}").unwrap()
        })
        .captures(content);
    let (kind, prefix) = if snapshot.is_some() || is_snapshot {
        (NodeType::DbtSnapshot, "snapshot")
    } else {
        (NodeType::DbtModel, "model")
    };
    // Source names may come from a different OS. Never put a parent path in a model ID.
    let name = if let Some(cap) = snapshot {
        cap[1].to_string()
    } else if matches!(source.trim(), "" | "pasted_sql" | "<string>" | "inline") {
        "dbt_model".to_string()
    } else {
        let filename = source.trim().rsplit(['/', '\\']).next().unwrap_or(source);
        filename
            .rsplit_once('.')
            .filter(|(_, ext)| ext.eq_ignore_ascii_case("sql"))
            .map_or(filename, |(stem, _)| stem)
            .to_string()
    };
    let id = match project {
        Some(p) => format!("{prefix}.{p}.{name}"),
        None => format!("{prefix}.{name}"),
    };
    let mut node = Node::new(id, &name, &name, kind);
    node.definition = Some(content.trim().to_owned());
    node
}

fn relation_name(database: &str, schema: &str, identifier: &str) -> String {
    [database, schema, identifier]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(".")
}

/// Use offsets into the original file, so that inspecting a CTE shows the
/// user's Jinja, comments and quoting instead of temporary parser identifiers.
fn cte_definitions(raw: &str) -> HashMap<String, &str> {
    use crate::parsers::denodo::tokenize_vql;
    static JINJA: OnceLock<Regex> = OnceLock::new();
    let tags = JINJA.get_or_init(|| Regex::new(r"(?s)\{(?:\{.*?\}|%.*?%|#.*?#)\}").unwrap());
    let masked = tags.replace_all(raw, |m: &regex::Captures<'_>| " ".repeat(m[0].len()));
    let tokens = tokenize_vql(&masked);
    let mut stack = Vec::new();
    let mut definitions = HashMap::new();
    for (i, token) in tokens.iter().enumerate() {
        if token.is_sym("(") {
            stack.push(i);
        } else if token.is_sym(")") {
            let Some(open) = stack.pop() else { continue };
            if open >= 2 && tokens[open - 1].is_kw("as") && tokens[open - 2].is_ident() {
                let key = tokens[open - 2].value.to_lowercase();
                let value = raw[tokens[open].pos + 1..token.pos].trim();
                definitions
                    .entry(key)
                    .and_modify(|body| *body = "")
                    .or_insert(value);
            }
        }
    }
    definitions
}

#[derive(Default)]
struct DbtGraph {
    nodes: BTreeMap<String, Node>,
    edges: BTreeMap<(String, String, EdgeKind), Vec<ColumnMapping>>,
    warnings: Vec<String>,
}

impl DbtGraph {
    fn add_edge(&mut self, source: &str, target: &str, kind: EdgeKind, cols: &[ColumnMapping]) {
        if source == target || !self.nodes.contains_key(source) || !self.nodes.contains_key(target)
        {
            return;
        }
        let mappings = self
            .edges
            .entry((source.to_owned(), target.to_owned(), kind))
            .or_default();
        *mappings = merge_column_mappings(mappings, cols);
    }

    fn apply_sql(
        &mut self,
        id: &str,
        subst: JinjaSubstituted,
        known_cols: &mut HashMap<String, Vec<ColumnInfo>>,
    ) {
        if subst.unresolved {
            self.warnings.push(format!(
                "{id}: Unexpanded dbt macros can leave gaps in field lineage."
            ));
        }
        for (uid, kind, _, label) in &subst.referenced_nodes {
            self.nodes.entry(uid.clone()).or_insert_with(|| {
                let mut node = Node::new(uid, label, label, *kind);
                if *kind == NodeType::DbtSource {
                    if let Some((src, _)) = label.split_once('.') {
                        node.folder = src.to_owned();
                        node.metadata.insert("source_name".into(), src.into());
                    }
                }
                node
            });
        }

        let (cols, mut ctes, edges) = extract_dbt_sql_lineage(
            &subst.sql,
            Dialect::Postgres,
            id,
            &subst.surrogate_to_dbt_id,
            known_cols,
        );
        let target = self
            .nodes
            .get_mut(id)
            .expect("model is registered before parsing its SQL");
        if !subst.config_schema.is_empty() {
            target.schema = subst.config_schema;
        }
        if !subst.config_database.is_empty() {
            target.database = subst.config_database;
        }
        let alias = if subst.config_alias.is_empty() {
            &target.label
        } else {
            &subst.config_alias
        };
        target.full_name = relation_name(&target.database, &target.schema, alias);
        if !subst.config_materialized.is_empty() {
            target.metadata.insert(
                "materialized".into(),
                subst.config_materialized.to_lowercase().into(),
            );
        }
        target.columns = merge_columns(&target.columns, &cols);
        known_cols.insert(id.to_owned(), target.columns.clone());
        if !ctes.is_empty() {
            let definitions = cte_definitions(target.definition.as_deref().unwrap_or(""));
            for node in &mut ctes {
                node.definition = definitions
                    .get(&node.label.to_lowercase())
                    .filter(|sql| !sql.is_empty())
                    .map(|sql| (*sql).to_owned());
                let parent = node
                    .id
                    .rsplit_once("::cte::")
                    .map_or(id, |(parent, _)| parent);
                node.metadata.insert("parent_id".into(), parent.into());
                let path = node
                    .id
                    .strip_prefix(id)
                    .unwrap_or(&node.label)
                    .replace("::cte::", ".");
                node.full_name = format!("{}{path}", target.full_name);
            }
            for node in ctes {
                self.nodes.insert(node.id.clone(), node);
            }
        }

        let mut connected = HashSet::new();
        for edge in edges {
            if self.nodes.contains_key(&edge.source) && self.nodes.contains_key(&edge.target) {
                self.add_edge(&edge.source, &edge.target, edge.kind, &edge.column_lineage);
                connected.insert(edge.source);
            }
        }
        // Preserve declared dependencies when SQL is incomplete, without bypassing a CTE.
        for (uid, _, kind, _) in &subst.referenced_nodes {
            if !connected.contains(uid) {
                self.add_edge(uid, id, *kind, &[]);
            }
        }
    }

    fn finish(mut self, source: &str) -> DataFlowGraph {
        for node in self.nodes.values_mut() {
            let mat = node
                .metadata
                .get("materialized")
                .and_then(Value::as_str)
                .unwrap_or("");
            let layer = classify_dbt_layer(
                node.node_type,
                &node.label,
                &node.folder,
                &node.schema,
                &node.tags,
                mat,
            );
            node.metadata.insert("layer".into(), layer.into());
        }
        let mut graph = DataFlowGraph {
            version: "2.1".to_owned(),
            source: source.to_owned(),
            dialect: Dialect::Dbt,
            nodes: self.nodes.into_values().collect(),
            edges: self
                .edges
                .into_iter()
                .map(|((source, target, kind), column_lineage)| Edge {
                    source,
                    target,
                    kind,
                    column_lineage,
                })
                .collect(),
            warnings: self.warnings,
            stats: GraphStats::default(),
        };
        graph.stats = compute_stats(&graph);
        graph
    }
}

pub fn parse_dbt_sql(content: &str, source: &str) -> Result<DataFlowGraph, String> {
    if content.trim().is_empty() {
        return Err("Empty dbt SQL input.".to_owned());
    }
    let model = model_node(content, source, None, false);
    let id = model.id.clone();
    let sql = substitute_jinja_sql(content, "dbt", &HashMap::new(), &HashMap::new());
    let mut graph = DbtGraph::default();
    graph.nodes.insert(id.clone(), model);
    graph.apply_sql(&id, sql, &mut HashMap::new());
    Ok(graph.finish(source))
}
