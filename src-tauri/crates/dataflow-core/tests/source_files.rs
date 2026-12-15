#![cfg(feature = "fs")]

use dataflow_core::{
    models::Dialect,
    parsers::{parse_content, parse_directory, parse_file},
};
use std::fs;
use std::path::PathBuf;

struct TempDir(PathBuf);
impl TempDir {
    fn new(label: &str) -> Self {
        let id = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path =
            std::env::temp_dir().join(format!("DataFlow Å {label} {}-{id}", std::process::id()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
}
impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn windows_text(text: &str) -> Vec<u8> {
    format!("\u{feff}{text}")
        .encode_utf16()
        .flat_map(u16::to_le_bytes)
        .collect()
}

#[test]
fn sql_server_export_and_directory_diagnostics() {
    let dir = TempDir::new("sql");
    let file = dir.0.join("Årsrapport.sql");
    fs::write(&file, windows_text("-- Microsoft SQL Server\r\nCREATE TABLE orders([beløp] INT);\r\nCREATE VIEW totals AS SELECT [beløp] FROM orders;")).unwrap();
    let graph = parse_file(&file, Dialect::Auto).unwrap();
    assert_eq!(graph.dialect, Dialect::Tsql);
    assert_eq!(graph.edges[0].column_lineage[0].source_column, "beløp");

    fs::write(dir.0.join("00_invalid.sql"), [0xff]).unwrap();
    fs::write(dir.0.join("ø_empty.sql"), "").unwrap();
    let folder = parse_directory(&dir.0, Dialect::Auto).unwrap();
    assert_eq!(folder.stats.node_count, 2);
    for file in ["00_invalid.sql", "ø_empty.sql"] {
        assert!(folder.warnings.iter().any(|w| w.contains(file)));
    }
}

#[test]
fn custom_dbt_folders_and_mixed_encodings() {
    let dir = TempDir::new("dbt");
    let project = dir.0.join("project");
    let models = project.join("warehouse");
    let other = dir.0.join("unrelated");
    fs::create_dir_all(&models).unwrap();
    fs::create_dir_all(&other).unwrap();
    fs::write(other.join("private.sql"), "select 1 as x").unwrap();
    fs::write(
        project.join("dbt_project.yml"),
        windows_text("name: finance\nmodel-paths: [warehouse, ../unrelated]\n"),
    )
    .unwrap();
    fs::create_dir(project.join("target")).unwrap();
    fs::write(project.join("target/manifest.json"), "{").unwrap();
    fs::write(models.join("total.SQL"), windows_text("select 1 as amount")).unwrap();
    fs::write(
        models.join("schema.yml"),
        "\u{feff}models:\n  - name: total\n    description: Beløp\n",
    )
    .unwrap();
    fs::write(models.join("incomplete.sql"), [0xff, 0xfe, 0x01]).unwrap();
    let graph = parse_directory(&project, Dialect::Auto).unwrap();
    assert_eq!(graph.nodes.len(), 1);
    assert_eq!(graph.nodes[0].id, "model.finance.total");
    assert_eq!(graph.nodes[0].description, "Beløp");
    assert_eq!(
        graph.nodes[0].definition.as_deref(),
        Some("select 1 as amount")
    );
    for hint in [
        "manifest.json",
        "incomplete.sql",
        "outside the selected project",
    ] {
        assert!(graph.warnings.iter().any(|w| w.contains(hint)), "{hint}");
    }
}

#[test]
fn legacy_snapshot_recalculates_counts_and_rejects_damaged_links() {
    let raw = serde_json::json!({
        "version":"2.0", "dialect":"postgres",
        "nodes":[
            {"id":"a","label":"a","full_name":"a","type":"table"},
            {"id":"b","label":"b","full_name":"b","type":"view"}
        ],
        "edges":[{"source":"a","target":"b"}]
    });
    let parse =
        |value: &serde_json::Value| parse_content(&value.to_string(), Dialect::Auto, "saved.json");
    let mut graph = parse(&raw).unwrap();
    assert_eq!(graph.stats.node_count, 2);
    graph.stats.node_count = 999;
    assert_eq!(
        parse(&serde_json::to_value(graph).unwrap())
            .unwrap()
            .stats
            .node_count,
        2
    );
    let mut invalid = raw.clone();
    invalid["edges"][0]["target"] = "absent".into();
    assert!(parse(&invalid).unwrap_err().contains("link"));
    let mut duplicate = raw;
    duplicate["nodes"][0]["id"] = "b".into();
    assert!(parse(&duplicate).unwrap_err().contains("duplicate"));
}
