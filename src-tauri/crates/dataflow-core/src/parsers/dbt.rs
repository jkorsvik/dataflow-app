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
use std::path::Path;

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
        node.metadata.insert("package".to_string(), Value::String(pkg));
    }
    let grp = json_nested_str(item, "group", "group");
    if !grp.is_empty() {
        node.metadata.insert("group".to_string(), Value::String(grp));
    }
    let acc = json_nested_str(item, "access", "access").to_lowercase();
    if !acc.is_empty() {
        node.metadata.insert("access".to_string(), Value::String(acc));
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
        node.metadata.insert("owner".to_string(), Value::String(owner));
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
    let config_re = CONFIG_RE.get_or_init(|| {
        Regex::new(r"(?is)\{\{-?\s*config\s*\((.*?)\)\s*-?\}\}").unwrap()
    });
    let ref_re = REF_RE.get_or_init(|| {
        Regex::new(r"(?is)\{\{-?\s*ref\s*\((.*?)\)\s*-?\}\}").unwrap()
    });
    let source_re = SOURCE_RE.get_or_init(|| {
        Regex::new(r"(?is)\{\{-?\s*source\s*\((.*?)\)\s*-?\}\}").unwrap()
    });
    let tag_block_re = TAG_BLOCK_RE.get_or_init(|| Regex::new(r"(?s)\{%-?.*?-?%\}").unwrap());
    let tag_expr_re = TAG_EXPR_RE.get_or_init(|| Regex::new(r"(?s)\{\{-?.*?-?\}\}").unwrap());

    let vars = parse_jinja_vars(raw);
    let cleaned_comments = comment_re.replace_all(raw, " ").to_string();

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
                return "unknown_ref".to_string();
            }
            let dbt_id = known_id_by_name
                .get(&model.to_lowercase())
                .cloned()
                .unwrap_or_else(|| {
                    let p = if pkg.is_empty() { default_project } else { &pkg };
                    format!("model.{p}.{model}")
                });
            surr_counter += 1;
            let surr = format!("dbt_ref__{}_{surr_counter}", sanitize_ident(&model));
            surrogate_to_dbt_id.insert(surr.clone(), dbt_id.clone());
            referenced_nodes.push((dbt_id, NodeType::DbtModel, EdgeKind::DbtRef, model));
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
    let final_sql = tag_expr_re.replace_all(&after_blocks, " 1 ").to_string();

    JinjaSubstituted {
        sql: final_sql,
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
    if starts_with_any(&["mart_", "dm_", "rpt_", "rep_", "obt_", "kpi_", "aggr_", "agg_"]) {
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
        for tok in low.split(['/', '\\', '.', '_', '-', ' ']).filter(|t| !t.is_empty()) {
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
    for key in ["nodes", "sources", "metrics", "exposures", "semantic_models"] {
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
                node.metadata
                    .insert("source_name".to_string(), Value::String(source_name.clone()));
            }
            node.metadata
                .insert("layer".to_string(), Value::String("source".to_string()));
            insert_manifest_governance_meta(s, &mut node);
            if !source_name.is_empty() && !name.is_empty() {
                known_id_by_src.insert((source_name.to_lowercase(), name.to_lowercase()), uid.clone());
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
                node.metadata
                    .insert("materialized".to_string(), Value::String(materialized.clone()));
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
                                format!("{}.{}.{}", dn.database, dn.schema, dn.label).to_lowercase(),
                                d.clone(),
                            );
                        }
                        local_by_name.insert(format!("{}.{}", dn.schema, dn.label).to_lowercase(), d.clone());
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

fn target_model_identity(source: &str, default_project: &str) -> (String, String) {
    let trimmed = source.trim();
    if trimmed.is_empty()
        || trimmed == "pasted_sql"
        || trimmed == "<string>"
        || trimmed == "inline"
    {
        return ("model.dbt_model".to_string(), "dbt_model".to_string());
    }
    // Source names may come from a different OS. Never put a parent path in a model ID.
    let filename = trimmed.rsplit(['/', '\\']).next().unwrap_or(trimmed);
    let stem = filename
        .rsplit_once('.')
        .filter(|(_, ext)| ext.eq_ignore_ascii_case("sql"))
        .map_or(filename, |(stem, _)| stem);
    let label = stem.to_string();
    let id = if default_project.is_empty() || default_project == "dbt" {
        format!("model.{stem}")
    } else {
        format!("model.{default_project}.{stem}")
    };
    (id, label)
}

pub fn parse_dbt_sql(content: &str, source: &str) -> Result<DataFlowGraph, String> {
    parse_dbt_sql_with_context(content, source, "dbt", NodeType::DbtModel, &HashMap::new())
}

fn parse_dbt_sql_with_context(
    content: &str,
    source: &str,
    project: &str,
    node_type: NodeType,
    known_cols: &HashMap<String, Vec<ColumnInfo>>,
) -> Result<DataFlowGraph, String> {
    static SNAPSHOT_RE: OnceLock<Regex> = OnceLock::new();
    let snapshot_re = SNAPSHOT_RE
        .get_or_init(|| Regex::new(r"(?is)\{%-?\s*snapshot\s+([A-Za-z_][A-Za-z0-9_]*)\s*-?%\}").unwrap());

    if content.trim().is_empty() {
        return Err("Empty dbt SQL input.".to_string());
    }

    let mut nodes: BTreeMap<String, Node> = BTreeMap::new();
    let mut edges: BTreeMap<(String, String, EdgeKind), Vec<ColumnMapping>> = BTreeMap::new();

    let mut target_type = node_type;
    let (mut target_id, mut label) = target_model_identity(source, project);
    if let Some(cap) = snapshot_re.captures(content) {
        let sname = cap[1].to_string();
        target_type = NodeType::DbtSnapshot;
        target_id = if project.is_empty() || project == "dbt" {
            format!("snapshot.{sname}")
        } else {
            format!("snapshot.{project}.{sname}")
        };
        label = sname;
    }

    let subst = substitute_jinja_sql(content, project, &HashMap::new(), &HashMap::new());
    if !subst.config_alias.is_empty() {
        label = subst.config_alias.clone();
    }

    let mut target_node = Node::new(target_id.clone(), label, target_id.clone(), target_type);
    target_node.schema = subst.config_schema;
    target_node.database = subst.config_database;
    target_node.definition = Some(content.to_string());
    let mat_lower = subst.config_materialized.trim().to_lowercase();
    if !mat_lower.is_empty() {
        target_node
            .metadata
            .insert("materialized".to_string(), Value::String(mat_lower.clone()));
    }
    let layer = classify_dbt_layer(
        target_node.node_type,
        &target_node.label,
        &target_node.folder,
        &target_node.schema,
        &target_node.tags,
        &mat_lower,
    );
    target_node
        .metadata
        .insert("layer".to_string(), Value::String(layer.to_string()));

    for (ref_id, ref_type, edge_kind, ref_label) in &subst.referenced_nodes {
        nodes
            .entry(ref_id.clone())
            .or_insert_with(|| Node::new(ref_id.clone(), ref_label.clone(), ref_id.clone(), *ref_type));
        edges
            .entry((ref_id.clone(), target_id.clone(), *edge_kind))
            .or_default();
    }

    let (out_cols, cte_nodes, sql_edges) = extract_dbt_sql_lineage(
        &subst.sql,
        Dialect::Postgres,
        &target_id,
        &subst.surrogate_to_dbt_id,
        known_cols,
    );
    target_node.columns = out_cols;
    nodes.insert(target_id.clone(), target_node);

    for cn in cte_nodes {
        nodes.entry(cn.id.clone()).or_insert(cn);
    }
    for e in sql_edges {
        if nodes.contains_key(&e.source) && nodes.contains_key(&e.target) {
            let entry = edges
                .entry((e.source, e.target, e.kind))
                .or_default();
            *entry = merge_column_mappings(entry, &e.column_lineage);
        }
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
        warnings: Vec::new(),
        stats: GraphStats::default(),
    };
    graph.stats = compute_stats(&graph);
    Ok(graph)
}

#[cfg(feature = "fs")]
pub fn parse_dbt_project(dir: &Path) -> Result<DataFlowGraph, String> {
    use crate::{graph::merge_graphs, source_text::read_source};

    let root = dir.canonicalize().map_err(|e| e.to_string())?;
    let mut warnings = Vec::new();
    let manifest_path = dir.join("target").join("manifest.json");
    if manifest_path.is_file() {
        let manifest = if manifest_path
            .canonicalize()
            .is_ok_and(|p| p.starts_with(&root))
        {
            read_source(&manifest_path)
                .and_then(|content| parse_dbt_manifest(&content, &manifest_path.to_string_lossy()))
        } else {
            Err("Manifest is outside the selected project.".to_string())
        };
        match manifest {
            Ok(graph) => return Ok(graph),
            Err(err) => warnings.push(format!(
                "Could not load target/manifest.json. Scanning project files instead. {err}"
            )),
        }
    }

    let project_file = dir.join("dbt_project.yml");
    let config = if project_file.is_file() {
        if !project_file
            .canonicalize()
            .is_ok_and(|p| p.starts_with(&root))
        {
            return Err("dbt_project.yml is outside the selected project.".to_string());
        }
        let raw = read_source(&project_file)?;
        serde_saphyr::from_str::<Value>(&raw)
            .map_err(|_| "Could not parse dbt_project.yml. Check its YAML syntax.".to_string())?
    } else {
        Value::Null
    };
    let mut project_name = json_str(&config, "name");
    if project_name.is_empty() {
        project_name = dir
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("dbt")
            .to_string();
    }

    let mut folders = |key: &str, default: &str| -> Result<Vec<std::path::PathBuf>, String> {
        let Some(paths) = config.get(key) else {
            return Ok(vec![default.into()]);
        };
        let error = || format!("Expected a list of folders for {key} in dbt_project.yml.");
        let mut result = Vec::new();
        for path in paths.as_array().ok_or_else(error)? {
            let name = path.as_str().ok_or_else(error)?;
            let path = dir.join(name);
            if path.is_dir() {
                let resolved = path.canonicalize().map_err(|e| e.to_string())?;
                match resolved.strip_prefix(&root) {
                    Ok(rel) => result.push(rel.to_path_buf()),
                    Err(_) => warnings.push(format!(
                        "Skipped {key} folder outside the selected project: {name}"
                    )),
                }
            }
        }
        Ok(result)
    };
    let models = folders("model-paths", "models")?;
    let seeds = folders("seed-paths", "seeds")?;
    let snapshots = folders("snapshot-paths", "snapshots")?;

    let mut extra_nodes: BTreeMap<String, Node> = BTreeMap::new();
    let mut extra_edges: Vec<Edge> = Vec::new();
    let mut yml_files = Vec::new();
    let mut sql_files = Vec::new();
    let mut seed_files = Vec::new();

    for entry in walkdir::WalkDir::new(dir).into_iter().filter_entry(|e| {
        e.depth() == 0 || !matches!(e.file_name().to_str(), Some("target" | "dbt_packages"))
    }) {
        let entry = match entry {
            Ok(entry) => entry,
            Err(error) => {
                warnings.push(error.to_string());
                continue;
            }
        };
        if !entry.file_type().is_file() {
            continue;
        }
        let p = entry.path();
        let rel = p.strip_prefix(dir).unwrap_or(p);
        let in_models = models.iter().any(|m| rel.starts_with(m));
        let in_seeds = seeds.iter().any(|m| rel.starts_with(m));
        let in_snapshots = snapshots.iter().any(|m| rel.starts_with(m));
        let ext = p
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        match ext.as_str() {
            "yml" | "yaml" if in_models || in_seeds || in_snapshots => {
                yml_files.push(p.to_path_buf())
            }
            "sql" if in_models || in_snapshots => sql_files.push((p.to_path_buf(), in_snapshots)),
            "csv" if in_seeds => seed_files.push(p.to_path_buf()),
            _ => {}
        }
    }
    yml_files.sort();
    sql_files.sort();
    seed_files.sort();

    for sf in &seed_files {
        let raw = match read_source(sf) {
            Ok(content) => content,
            Err(err) => {
                warnings.push(err);
                continue;
            }
        };
        let stem = sf.file_stem().and_then(|s| s.to_str()).unwrap_or("seed");
        let uid = format!("seed.{project_name}.{stem}");
        let mut nd = Node::new(
            uid.clone(),
            stem.to_string(),
            uid.clone(),
            NodeType::DbtSeed,
        );
        if let Some(header) = raw.lines().next() {
            nd.columns = header
                .split(',')
                .map(|c| c.trim().trim_matches('"').trim_matches('\''))
                .filter(|c| !c.is_empty())
                .map(|c| ColumnInfo {
                    name: c.to_string(),
                    ..Default::default()
                })
                .collect();
        }
        nd.metadata
            .insert("layer".into(), Value::String("seed".into()));
        extra_nodes.insert(uid, nd);
    }

    for yf in &yml_files {
        let raw = match read_source(yf) {
            Ok(content) => content,
            Err(err) => {
                warnings.push(err);
                continue;
            }
        };
        let Ok(doc) = serde_saphyr::from_str::<Value>(&raw) else {
            warnings.push(format!("Could not parse YAML in {}.", yf.display()));
            continue;
        };
        if let Some(sources) = doc.get("sources").and_then(|s| s.as_array()) {
            for src in sources {
                let sname = json_str(src, "name");
                let schema = {
                    let s = json_str(src, "schema");
                    if s.is_empty() {
                        sname.clone()
                    } else {
                        s
                    }
                };
                let db = json_str(src, "database");
                if let Some(tables) = src.get("tables").and_then(|t| t.as_array()) {
                    for tbl in tables {
                        let tname = json_str(tbl, "name");
                        if sname.is_empty() || tname.is_empty() {
                            continue;
                        }
                        let uid = format!("source.{project_name}.{sname}.{tname}");
                        let mut nd = Node::new(
                            uid.clone(),
                            format!("{sname}.{tname}"),
                            uid.clone(),
                            NodeType::DbtSource,
                        );
                        nd.database = db.clone();
                        nd.schema = schema.clone();
                        nd.folder = sname.clone();
                        nd.description = json_str(tbl, "description");
                        nd.metadata
                            .insert("source_name".into(), Value::String(sname.clone()));
                        nd.metadata
                            .insert("layer".into(), Value::String("source".into()));
                        if let Some(cols) = tbl.get("columns").and_then(|c| c.as_array()) {
                            nd.columns = cols
                                .iter()
                                .map(|c| ColumnInfo {
                                    name: json_str(c, "name"),
                                    data_type: json_str(c, "data_type"),
                                    description: json_str(c, "description"),
                                    ..Default::default()
                                })
                                .filter(|c| !c.name.is_empty())
                                .collect();
                        }
                        extra_nodes.insert(uid, nd);
                    }
                }
            }
        }
        if let Some(models) = doc.get("models").and_then(|m| m.as_array()) {
            for m in models {
                let mname = json_str(m, "name");
                if mname.is_empty() {
                    continue;
                }
                let uid = format!("model.{project_name}.{mname}");
                let mut nd = Node::new(uid.clone(), mname, uid.clone(), NodeType::DbtModel);
                nd.description = json_str(m, "description");
                if let Some(cols) = m.get("columns").and_then(|c| c.as_array()) {
                    nd.columns = cols
                        .iter()
                        .map(|c| ColumnInfo {
                            name: json_str(c, "name"),
                            data_type: json_str(c, "data_type"),
                            description: json_str(c, "description"),
                            ..Default::default()
                        })
                        .filter(|c| !c.name.is_empty())
                        .collect();
                }
                let layer = classify_dbt_layer(
                    NodeType::DbtModel,
                    &nd.label,
                    &nd.folder,
                    &nd.schema,
                    &nd.tags,
                    "",
                );
                nd.metadata
                    .insert("layer".into(), Value::String(layer.into()));
                extra_nodes
                    .entry(uid)
                    .and_modify(|prev| prev.merge_from(nd.clone()))
                    .or_insert(nd);
            }
        }
        if let Some(sms) = doc.get("semantic_models").and_then(|s| s.as_array()) {
            for sm in sms {
                let smname = json_str(sm, "name");
                if smname.is_empty() {
                    continue;
                }
                let uid = format!("semantic_model.{project_name}.{smname}");
                let mut nd =
                    Node::new(uid.clone(), smname, uid.clone(), NodeType::DbtSemanticModel);
                nd.description = json_str(sm, "description");
                nd.metadata
                    .insert("layer".into(), Value::String("semantic".into()));
                let model_ref = json_str(sm, "model");
                if !model_ref.is_empty() {
                    let subst = substitute_jinja_sql(
                        &format!("{{{{ {model_ref} }}}}"),
                        &project_name,
                        &HashMap::new(),
                        &HashMap::new(),
                    );
                    for (ref_id, _, _, _) in subst.referenced_nodes {
                        extra_edges.push(Edge {
                            source: ref_id,
                            target: uid.clone(),
                            kind: EdgeKind::DbtRef,
                            column_lineage: Vec::new(),
                        });
                    }
                }
                extra_nodes.insert(uid, nd);
            }
        }
        if let Some(metrics) = doc.get("metrics").and_then(|m| m.as_array()) {
            for met in metrics {
                let mname = json_str(met, "name");
                if mname.is_empty() {
                    continue;
                }
                let uid = format!("metric.{project_name}.{mname}");
                let mut nd = Node::new(uid.clone(), mname, uid.clone(), NodeType::DbtMetric);
                nd.description = json_str(met, "description");
                nd.metadata
                    .insert("layer".into(), Value::String("metric".into()));
                extra_nodes.insert(uid, nd);
            }
        }
        if let Some(exposures) = doc.get("exposures").and_then(|e| e.as_array()) {
            for ex in exposures {
                let ename = json_str(ex, "name");
                if ename.is_empty() {
                    continue;
                }
                let uid = format!("exposure.{project_name}.{ename}");
                let mut nd = Node::new(uid.clone(), ename, uid.clone(), NodeType::DbtExposure);
                nd.description = json_str(ex, "description");
                nd.metadata
                    .insert("layer".into(), Value::String("exposure".into()));
                if let Some(deps) = ex.get("depends_on").and_then(|d| d.as_array()) {
                    for d in deps {
                        if let Some(ds) = d.as_str() {
                            let subst = substitute_jinja_sql(
                                &format!("{{{{ {ds} }}}}"),
                                &project_name,
                                &HashMap::new(),
                                &HashMap::new(),
                            );
                            for (ref_id, _, _, _) in subst.referenced_nodes {
                                extra_edges.push(Edge {
                                    source: ref_id,
                                    target: uid.clone(),
                                    kind: EdgeKind::DbtExposure,
                                    column_lineage: Vec::new(),
                                });
                            }
                        }
                    }
                }
                extra_nodes.insert(uid, nd);
            }
        }
    }

    let known_cols: HashMap<String, Vec<ColumnInfo>> = extra_nodes
        .iter()
        .map(|(k, v)| (k.clone(), v.columns.clone()))
        .collect();

    let mut base_graph = DataFlowGraph {
        version: "2.1".to_string(),
        source: dir.to_string_lossy().to_string(),
        dialect: Dialect::Dbt,
        nodes: extra_nodes.into_values().collect(),
        edges: extra_edges,
        warnings,
        stats: GraphStats::default(),
    };
    base_graph.stats = compute_stats(&base_graph);

    for (sf, is_snapshot) in sql_files {
        let raw = match read_source(&sf) {
            Ok(content) => content,
            Err(err) => {
                base_graph.warnings.push(err);
                continue;
            }
        };
        let rel = sf.strip_prefix(dir).unwrap_or(&sf).to_string_lossy();
        let ntype = if is_snapshot {
            NodeType::DbtSnapshot
        } else {
            NodeType::DbtModel
        };
        match parse_dbt_sql_with_context(
            &raw,
            &sf.to_string_lossy(),
            &project_name,
            ntype,
            &known_cols,
        ) {
            Err(err) => base_graph.warnings.push(format!("{rel}: {err}")),
            Ok(mut g) => {
                let folder = Path::new(&*rel)
                    .parent()
                    .map(|p| p.to_string_lossy().replace('\\', "/"))
                    .filter(|f| !f.is_empty() && f != ".")
                    .unwrap_or_default();
                if !folder.is_empty() {
                    let target_id = format!(
                        "{}.{project_name}.{}",
                        if ntype == NodeType::DbtSnapshot {
                            "snapshot"
                        } else {
                            "model"
                        },
                        sf.file_stem().and_then(|s| s.to_str()).unwrap_or("")
                    );
                    for nd in &mut g.nodes {
                        if nd.id == target_id && nd.folder.is_empty() {
                            nd.folder = folder.clone();
                        }
                    }
                }
                base_graph = merge_graphs(base_graph, g);
            }
        }
    }

    if base_graph.nodes.is_empty() {
        let hint = base_graph
            .warnings
            .first()
            .map(String::as_str)
            .unwrap_or("");
        return Err(format!(
            "No dbt models, sources, or seeds found in {}. {hint}",
            dir.display()
        ));
    }
    for nd in &mut base_graph.nodes {
        let mat = nd
            .metadata
            .get("materialized")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_lowercase();
        if !mat.is_empty() {
            nd.metadata
                .insert("materialized".into(), Value::String(mat.clone()));
        }
        let layer = classify_dbt_layer(
            nd.node_type,
            &nd.label,
            &nd.folder,
            &nd.schema,
            &nd.tags,
            &mat,
        );
        nd.metadata
            .insert("layer".into(), Value::String(layer.into()));
    }
    base_graph.stats = compute_stats(&base_graph);
    Ok(base_graph)
}
