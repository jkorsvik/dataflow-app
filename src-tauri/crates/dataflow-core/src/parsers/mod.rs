pub mod dbt;
pub mod denodo;
pub mod sql;

use crate::dialect::{detect_dialect, is_dbt_manifest};
use crate::models::{DataFlowGraph, Dialect};
use std::path::Path;

pub fn parse_content(
    content: &str,
    dialect: Dialect,
    source_name: &str,
) -> Result<DataFlowGraph, String> {
    let content = content.strip_prefix('\u{feff}').unwrap_or(content);
    if content.trim().is_empty() {
        return Err("Input SQL/VQL/dbt content is empty.".to_string());
    }
    let trimmed = content.trim_start();
    // Avoid classifying a Jinja dbt model as JSON.
    let json_file = source_name.to_ascii_lowercase().ends_with(".json");
    if json_file
        || trimmed
            .strip_prefix('{')
            .is_some_and(|s| s.trim_start().starts_with('"'))
    {
        if is_dbt_manifest(content) {
            return dbt::parse_dbt_manifest(content, source_name);
        }
        return parse_snapshot(content);
    }

    let resolved = if dialect == Dialect::Auto {
        detect_dialect(
            if source_name.is_empty() {
                None
            } else {
                Some(Path::new(source_name))
            },
            Some(content),
        )
    } else {
        dialect
    };

    match resolved {
        Dialect::Denodo => denodo::parse_denodo(content, source_name),
        Dialect::Dbt => dbt::parse_dbt_sql(content, source_name),
        other => sql::parse_sql_ast(content, other, source_name),
    }
}

fn parse_snapshot(content: &str) -> Result<DataFlowGraph, String> {
    let mut graph: DataFlowGraph = serde_json::from_str(content)
        .map_err(|_| "Choose a valid DataFlow graph or dbt manifest JSON file.".to_string())?;
    if !matches!(graph.version.as_str(), "2.0" | "2.1") {
        return Err("Choose a DataFlow graph using schema 2.0 or 2.1.".to_string());
    }
    let mut ids = std::collections::HashSet::new();
    for node in &graph.nodes {
        if node.id.trim().is_empty() || !ids.insert(&node.id) {
            return Err("The graph contains a missing or duplicate object ID.".to_string());
        }
        if node.columns.iter().any(|c| c.name.trim().is_empty()) {
            return Err("The graph contains an invalid column.".to_string());
        }
    }
    for edge in &graph.edges {
        if !ids.contains(&edge.source)
            || !ids.contains(&edge.target)
            || edge.column_lineage.iter().any(|m| {
                m.source_column.trim().is_empty()
                    || m.target_column.trim().is_empty()
                    || m.transform.trim().is_empty()
            })
        {
            return Err("The graph contains an invalid link or column mapping.".to_string());
        }
    }
    graph.stats = crate::graph::compute_stats(&graph);
    Ok(graph)
}

#[cfg(feature = "fs")]
pub fn parse_file(path: &Path, dialect: Dialect) -> Result<DataFlowGraph, String> {
    if !path.is_file() {
        return Err(format!("File not found: {}", path.display()));
    }
    let content = crate::source_text::read_source(path)?;
    let source = path.to_string_lossy().to_string();
    parse_content(&content, dialect, &source)
}

#[cfg(feature = "fs")]
pub fn parse_directory(dir: &Path, dialect: Dialect) -> Result<DataFlowGraph, String> {
    use crate::graph::merge_graphs;

    if !dir.is_dir() {
        return Err(format!("Directory not found: {}", dir.display()));
    }
    if dialect == Dialect::Dbt
        || (dialect == Dialect::Auto
            && (dir.join("dbt_project.yml").is_file()
                || dir.join("target").join("manifest.json").is_file()))
    {
        return dbt::parse_dbt_project(dir);
    }

    let mut skipped = Vec::new();
    let mut files: Vec<_> = walkdir::WalkDir::new(dir)
        .into_iter()
        .filter_map(|entry| entry.map_err(|e| skipped.push(e.to_string())).ok())
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| {
            let p = e.path().to_path_buf();
            let ext = p.extension()?.to_str()?.to_lowercase();
            if matches!(
                ext.as_str(),
                "sql" | "vql" | "ddl" | "psql" | "pgdump" | "tsql" | "ora" | "bq" | "hql" | "ch"
            ) {
                Some(p)
            } else {
                None
            }
        })
        .collect();
    files.sort();

    if files.is_empty() {
        return Err(format!("No SQL/VQL files found in {}", dir.display()));
    }

    let mut merged: Option<DataFlowGraph> = None;
    for f in files {
        match parse_file(&f, dialect) {
            Ok(g) => {
                merged = Some(match merged {
                    None => g,
                    Some(prev) => merge_graphs(prev, g),
                });
            }
            Err(err) => {
                let name = f.strip_prefix(dir).unwrap_or(&f);
                skipped.push(format!("{}: {err}", name.display()));
            }
        }
    }

    let mut result = merged.ok_or_else(|| {
        format!(
            "No valid SQL/VQL statements parsed from {}. {}",
            dir.display(),
            skipped.first().map(String::as_str).unwrap_or("")
        )
    })?;
    result.warnings.extend(skipped);
    result.source = dir.to_string_lossy().to_string();
    Ok(result)
}

#[cfg(feature = "fs")]
pub fn parse_path(path: &Path, dialect: Dialect) -> Result<DataFlowGraph, String> {
    if path.is_dir() {
        parse_directory(path, dialect)
    } else {
        parse_file(path, dialect)
    }
}
