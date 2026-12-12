pub mod dbt;
pub mod denodo;
pub mod sql;

use crate::dialect::{detect_dialect, is_dbt_manifest};
use crate::models::{DataFlowGraph, Dialect};
use std::path::Path;

pub fn parse_content(content: &str, dialect: Dialect, source_name: &str) -> Result<DataFlowGraph, String> {
    if content.trim().is_empty() {
        return Err("Input SQL/VQL/dbt content is empty.".to_string());
    }
    let trimmed = content.trim_start();
    if trimmed.starts_with('{') {
        if let Ok(graph) = serde_json::from_str::<DataFlowGraph>(content) {
            if matches!(graph.version.as_str(), "2.0" | "2.1") {
                return Ok(graph);
            }
        }
        if is_dbt_manifest(content) {
            return dbt::parse_dbt_manifest(content, source_name);
        }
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

#[cfg(feature = "fs")]
pub fn parse_file(path: &Path, dialect: Dialect) -> Result<DataFlowGraph, String> {
    if !path.is_file() {
        return Err(format!("File not found: {}", path.display()));
    }
    let content = std::fs::read_to_string(path)
        .map_err(|e| format!("Failed to read {}: {e}", path.display()))?;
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

    let mut files: Vec<_> = walkdir::WalkDir::new(dir)
        .into_iter()
        .flatten()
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
                if let Some(m) = &mut merged {
                    let fname = f.file_name().and_then(|s| s.to_str()).unwrap_or("file");
                    m.warnings.push(format!("{fname}: {err}"));
                }
            }
        }
    }

    let mut result = merged.ok_or_else(|| {
        format!("No valid SQL/VQL statements parsed from {}", dir.display())
    })?;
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
