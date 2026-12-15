//! Read a local dbt project without evaluating project code or following symlinks.
use super::{
    json_str, json_tags, metrics::MetricDefinitions, model_node, parse_dbt_manifest, relation_name,
    substitute_jinja_sql, ColumnInfo, DataFlowGraph, DbtGraph, EdgeKind, HashMap, JinjaSubstituted,
    Node, NodeType, Value,
};
use crate::source_text::read_source;
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

#[derive(Default)]
struct Lookups {
    refs: HashMap<String, String>,
    sources: HashMap<(String, String), String>,
}

impl Lookups {
    fn expression(&self, raw: &str, project: &str) -> Option<String> {
        let text = raw.trim();
        if let Some(id) = self.refs.get(&text.to_lowercase()) {
            return Some(id.clone());
        }
        let statement = if text.starts_with("{{") {
            text.to_owned()
        } else {
            format!("{{{{ {text} }}}}")
        };
        let sql = substitute_jinja_sql(&statement, project, &self.refs, &self.sources);
        sql.referenced_nodes.into_iter().next().map(|r| r.0)
    }
}

fn folder(file: &Path, dir: &Path) -> String {
    file.strip_prefix(dir)
        .unwrap_or(file)
        .parent()
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default()
}

fn header(raw: &str) -> Vec<ColumnInfo> {
    // Only the first CSV record is schema. A quoted field may include a comma or a newline.
    let mut names = Vec::new();
    let mut quoted = false;
    let mut name = String::new();
    let mut chars = raw.chars().chain(['\n']).peekable();
    while let Some(c) = chars.next() {
        match c {
            '"' if quoted && chars.peek() == Some(&'"') => {
                name.push('"');
                chars.next();
            }
            '"' => quoted = !quoted,
            ',' | '\r' | '\n' if !quoted => {
                if !name.trim().is_empty() {
                    names.push(ColumnInfo {
                        name: name.trim().to_owned(),
                        ..Default::default()
                    });
                }
                if c != ',' {
                    break;
                }
                name.clear();
            }
            _ => name.push(c),
        }
    }
    names
}

fn yaml_columns(doc: &Value) -> Vec<ColumnInfo> {
    doc["columns"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|column| {
            let name = json_str(column, "name");
            let test = |key: &str| {
                ["data_tests", "tests"]
                    .iter()
                    .filter_map(|k| column[k].as_array())
                    .flatten()
                    .any(|t| t == key || t.get(key).is_some())
            };
            let entity = json_str(&column["entity"], "type");
            (!name.is_empty()).then(|| ColumnInfo {
                name,
                data_type: json_str(column, "data_type"),
                description: json_str(column, "description"),
                is_pk: entity == "primary" || test("unique"),
                is_fk: entity == "foreign" || test("relationships"),
            })
        })
        .collect()
}

fn read_sources(doc: &Value, project: &str, graph: &mut DbtGraph, lookups: &mut Lookups) {
    for src in doc["sources"].as_array().into_iter().flatten() {
        let name = json_str(src, "name");
        if name.is_empty() {
            continue;
        }
        let mut schema = json_str(src, "schema");
        if schema.is_empty() {
            schema.clone_from(&name);
        }
        let db = json_str(src, "database");
        for table in src["tables"].as_array().into_iter().flatten() {
            let table_name = json_str(table, "name");
            if table_name.is_empty() {
                continue;
            }
            let id = format!("source.{project}.{name}.{table_name}");
            let mut identifier = json_str(table, "identifier");
            if identifier.is_empty() {
                identifier.clone_from(&table_name);
            }
            let mut node = Node::new(
                &id,
                format!("{name}.{table_name}"),
                relation_name(&db, &schema, &identifier),
                NodeType::DbtSource,
            );
            node.database.clone_from(&db);
            node.schema.clone_from(&schema);
            node.folder.clone_from(&name);
            node.description = json_str(table, "description");
            if node.description.is_empty() {
                node.description = json_str(src, "description");
            }
            node.tags = json_tags(table);
            if node.tags.is_empty() {
                node.tags = json_tags(src);
            }
            node.columns = yaml_columns(table);
            node.metadata
                .insert("source_name".into(), name.clone().into());
            lookups
                .sources
                .insert((name.to_lowercase(), table_name.to_lowercase()), id.clone());
            graph.nodes.insert(id, node);
        }
    }
}

// Apply literal folder-level materializations, then model config, then inline config in apply_sql.
fn materialization(
    config: &Value,
    project: &str,
    relative: &Path,
    model: &Value,
) -> Option<String> {
    let mut level = &config["models"];
    let mut value = level["+materialized"].as_str();
    for name in std::iter::once(project).chain(relative.iter().filter_map(|part| part.to_str())) {
        level = &level[name];
        value = level["+materialized"].as_str().or(value);
    }
    model["config"]["materialized"]
        .as_str()
        .or(value)
        .filter(|v| !v.is_empty() && !v.contains('{'))
        .map(|v| v.to_lowercase())
}

fn wire_sql(graph: &mut DbtGraph, lookups: &Lookups, project: &str) {
    let mut pending = BTreeMap::<String, JinjaSubstituted>::new();
    let mut columns = HashMap::new();
    for (id, node) in &graph.nodes {
        if !node.columns.is_empty() {
            columns.insert(id.clone(), node.columns.clone());
        }
        if let Some(sql) = node.definition.as_deref() {
            pending.insert(
                id.clone(),
                substitute_jinja_sql(sql, project, &lookups.refs, &lookups.sources),
            );
        }
    }
    // Process each dependency before any SELECT * consuming it. Cycles stay visible
    // in the graph and cannot prevent unrelated models from receiving columns.
    let mut dependents = HashMap::<String, Vec<String>>::new();
    let mut outstanding = HashMap::new();
    let mut ready = BTreeSet::new();
    for (id, sql) in &pending {
        let deps: BTreeSet<_> = sql
            .referenced_nodes
            .iter()
            .map(|r| &r.0)
            .filter(|uid| pending.contains_key(*uid))
            .collect();
        if deps.is_empty() {
            ready.insert(id.clone());
        }
        outstanding.insert(id.clone(), deps.len());
        for dep in deps {
            dependents.entry(dep.clone()).or_default().push(id.clone());
        }
    }
    while let Some(id) = ready.pop_first() {
        let sql = pending.remove(&id).expect("ready model");
        graph.apply_sql(&id, sql, &mut columns);
        for child in dependents.remove(&id).unwrap_or_default() {
            let count = outstanding.get_mut(&child).expect("pending dependency");
            *count -= 1;
            if *count == 0 {
                ready.insert(child);
            }
        }
    }
    if !pending.is_empty() {
        graph
            .warnings
            .push("Cyclic dbt references can leave gaps in field lineage.".into());
        for (id, sql) in pending {
            graph.apply_sql(&id, sql, &mut columns);
        }
    }
}

pub fn parse_dbt_project(dir: &Path) -> Result<DataFlowGraph, String> {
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

    let mut graph = DbtGraph {
        warnings,
        ..Default::default()
    };
    let mut lookups = Lookups::default();
    let mut docs = HashMap::new();
    let mut metrics = MetricDefinitions::default();
    let mut exposures = Vec::new();
    for yaml_path in yml_files {
        let doc = match read_source(&yaml_path).and_then(|raw| {
            serde_saphyr::from_str::<Value>(&raw)
                .map_err(|_| format!("Could not parse YAML in {}.", yaml_path.display()))
        }) {
            Ok(doc) => doc,
            Err(err) => {
                graph.warnings.push(err);
                continue;
            }
        };
        read_sources(&doc, &project_name, &mut graph, &mut lookups);
        for model in doc["models"].as_array().into_iter().flatten() {
            let name = json_str(model, "name");
            if name.is_empty() {
                continue;
            }
            metrics.collect(model, Some(format!("model.{project_name}.{name}")));
            docs.insert(name.to_lowercase(), model.clone());
        }
        metrics.collect(&doc, None);
        exposures.extend(doc["exposures"].as_array().into_iter().flatten().cloned());
    }
    for path in seed_files {
        let raw = match read_source(&path) {
            Ok(raw) => raw,
            Err(err) => {
                graph.warnings.push(err);
                continue;
            }
        };
        let name = path.file_stem().and_then(|s| s.to_str()).unwrap_or("seed");
        let id = format!("seed.{project_name}.{name}");
        let mut seed = Node::new(&id, name, name, NodeType::DbtSeed);
        seed.folder = folder(&path, dir);
        seed.columns = header(&raw);
        lookups.refs.insert(name.to_lowercase(), id.clone());
        graph.nodes.insert(id, seed);
    }
    for (file, snapshot) in sql_files {
        let raw = match read_source(&file) {
            Ok(raw) if !raw.trim().is_empty() => raw,
            Ok(_) => {
                graph
                    .warnings
                    .push(format!("{}: Empty dbt SQL input.", file.display()));
                continue;
            }
            Err(err) => {
                graph.warnings.push(err);
                continue;
            }
        };
        let mut node = model_node(&raw, &file.to_string_lossy(), Some(&project_name), snapshot);
        node.folder = folder(&file, dir);
        let key = node.label.to_lowercase();
        if node.node_type == NodeType::DbtModel {
            let doc = docs.get(&key).unwrap_or(&Value::Null);
            node.description = json_str(doc, "description");
            node.tags = json_tags(doc);
            node.columns = yaml_columns(doc);
            let relative = models
                .iter()
                .find_map(|base| file.strip_prefix(dir.join(base)).ok())
                .unwrap_or(&file)
                .with_extension("");
            if let Some(value) = materialization(&config, &project_name, &relative, doc) {
                node.metadata.insert("materialized".into(), value.into());
            }
        }
        if graph.nodes.contains_key(&node.id) {
            graph.warnings.push(format!(
                "Duplicate dbt object {}. Keeping the first file.",
                node.id
            ));
            continue;
        }
        lookups.refs.insert(key, node.id.clone());
        graph.nodes.insert(node.id.clone(), node);
    }
    wire_sql(&mut graph, &lookups, &project_name);
    let resolve = |text: &str| lookups.expression(text, &project_name);
    metrics.connect(&project_name, &mut graph, &resolve);
    for doc in exposures {
        let name = json_str(&doc, "name");
        if name.is_empty() {
            continue;
        }
        let uid = format!("exposure.{project_name}.{name}");
        let mut exposure = Node::new(&uid, &name, &name, NodeType::DbtExposure);
        exposure.description = json_str(&doc, "description");
        exposure.tags = json_tags(&doc);
        graph.nodes.insert(uid.clone(), exposure);
        for dep in doc["depends_on"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
        {
            if let Some(source) = resolve(dep).filter(|id| graph.nodes.contains_key(id)) {
                graph.add_edge(&source, &uid, EdgeKind::DbtExposure, &[]);
            } else {
                graph.warnings.push(format!(
                    "Exposure {name} has an unresolved dependency {dep}."
                ));
            }
        }
    }
    if graph.nodes.is_empty() {
        let hint = graph.warnings.first().map(String::as_str).unwrap_or("");
        return Err(format!(
            "No dbt models, sources, or seeds found in {}. {hint}",
            dir.display()
        ));
    }
    Ok(graph.finish(&dir.to_string_lossy()))
}
