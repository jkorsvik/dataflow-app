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

#[test]
fn dbt_metric_trace_follows_both_fields_through_the_ctes() {
    use dataflow_core::graph::trace_column_lineage;
    let project = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../examples/dbt_orders");
    let graph = parse_directory(&project, Dialect::Auto).unwrap();
    assert_eq!((graph.nodes.len(), graph.edges.len()), (12, 13));
    assert!(graph.warnings.is_empty(), "{:?}", graph.warnings);
    let node = |id: &str| graph.nodes.iter().find(|n| n.id == id).unwrap();
    let model = node("model.shop.customer_orders");
    assert_eq!(model.metadata["materialized"], "table");
    assert_eq!(model.full_name, "orders_for_reporting");
    assert!(model.columns[0].is_pk && model.columns[1].is_fk);
    let source = "source.shop.sales.orders";
    assert_eq!(node(source).full_name, "landing.raw_orders");
    let incoming = "model.shop.stg_sales::cte::incoming";
    assert_eq!(
        node(incoming).definition.as_deref(),
        Some("select * from {{ sales }}")
    );
    assert!(graph
        .edges
        .iter()
        .filter(|e| e.source == source)
        .all(|e| e.target == incoming));
    let fields = |column: &str| {
        graph
            .edges
            .iter()
            .filter(|e| e.source == incoming)
            .flat_map(|e| &e.column_lineage)
            .filter(|m| m.target_column == column)
            .map(|m| m.source_column.as_str())
            .collect::<std::collections::BTreeSet<_>>()
    };
    assert_eq!(fields("order_number"), ["customer_id", "ordered_at"].into());
    assert_eq!(fields("order_date"), ["ordered_at"].into());
    let id = "metric.shop.weekly_sales";
    assert_eq!(node(id).metadata["window"], "1 week");
    let trace = trace_column_lineage(&graph, id, "weekly_sales");
    for column in ["amount", "discount"] {
        assert!(
            trace.nodes.contains(&[source.into(), column.into()]),
            "{column}"
        );
    }
    assert!(trace
        .nodes
        .contains(&["metric.shop.net_sales".into(), "net_sales".into()]));
    let count = graph
        .edges
        .iter()
        .find(|e| e.target == "metric.shop.order_count")
        .unwrap();
    assert!(count.column_lineage.is_empty());
    let ratio = graph
        .edges
        .iter()
        .filter(|e| e.target == "metric.shop.discount_rate")
        .map(|e| e.source.as_str())
        .collect::<Vec<_>>();
    assert_eq!(ratio, ["metric.shop.discount", "metric.shop.gross_sales"]);
}

#[test]
fn macro_ctes_and_qualified_references_retain_their_identity() {
    let sql = r#"{# {{ ref('ignored') }} #}
        WITH dates AS ({{ calendar('Å') }}),
        totals AS (SELECT a."partition" + b.cost AS value
                   FROM {{- ref('vendors', 'stock') -}} a
                   JOIN {{ ref(model_name='stock') }} b ON a.id=b.id)
        SELECT * FROM totals"#;
    let graph = parse_content(sql, Dialect::Dbt, r"C:\work\Å\stats.SQL").unwrap();
    let ids: Vec<_> = graph.nodes.iter().map(|n| n.id.as_str()).collect();
    assert_eq!(
        ids,
        [
            "model.dbt.stock",
            "model.stats",
            "model.stats::cte::dates",
            "model.stats::cte::totals",
            "model.vendors.stock"
        ]
    );
    let dates = &graph.nodes[2];
    assert_eq!(dates.definition.as_deref(), Some("{{ calendar('Å') }}"));
    assert!(dates.columns.is_empty());
    assert_eq!(graph.warnings.len(), 1);
    assert!(graph.warnings[0].contains("Unexpanded"));
    assert_eq!(
        graph
            .edges
            .iter()
            .filter(|e| e.target.ends_with("::totals"))
            .count(),
        2
    );
}

#[test]
fn legacy_measures_and_unresolved_references() {
    use dataflow_core::graph::trace_column_lineage;
    let project = TempDir::new("measure");
    fs::write(project.0.join("dbt_project.yml"), "name: shop\n").unwrap();
    let models = project.0.join("models");
    fs::create_dir(&models).unwrap();
    fs::write(models.join("sales.sql"), "select 12 as price").unwrap();
    fs::write(
        models.join("schema.yml"),
        r#"
semantic_models:
  - name: sales_sm
    model: ref('sales')
    measures:
      - {name: sales_total, agg: sum, expr: price}
metrics:
  - name: revenue
    type: simple
    type_params: {measure: {name: sales_total}}
  - name: missing
    type: derived
    input_metrics: [unknown, revenue, revenue]
  - name: missing
  - name: dangling
    type_params: {measure: absent}
exposures:
  - name: board
    depends_on: ["ref('unavailable')"]
"#,
    )
    .unwrap();
    let graph = parse_directory(&project.0, Dialect::Dbt).unwrap();
    let trace = trace_column_lineage(&graph, "metric.shop.revenue", "revenue");
    assert!(trace
        .nodes
        .contains(&["model.shop.sales".into(), "price".into()]));
    assert!(trace
        .nodes
        .contains(&["semantic_model.shop.sales_sm".into(), "sales_total".into()]));
    assert_eq!(graph.edges.len(), 3);
    for issue in [
        "unresolved input",
        "Duplicate metric",
        "unresolved measure",
        "unresolved dependency",
    ] {
        assert!(graph.warnings.iter().any(|w| w.contains(issue)), "{issue}");
    }
}

#[test]
fn seed_and_named_snapshot_survive_cycles_elsewhere() {
    let project = TempDir::new("cycle");
    fs::write(project.0.join("dbt_project.yml"), "name: dbt\n").unwrap();
    for folder in ["seeds", "models", "snapshots"] {
        fs::create_dir(project.0.join(folder)).unwrap();
    }
    for (path, text) in [
        ("seeds/items.csv", "id,\"price, USD\"\n1,10\n"),
        (
            "snapshots/history.sql",
            "{% snapshot prices %} select * from {{ ref('items') }} {% endsnapshot %}",
        ),
        ("models/a.sql", "select * from {{ ref('b') }}"),
        ("models/b.sql", "select * from {{ ref('a') }}"),
        ("models/c.sql", "select * from {{ ref('prices') }}"),
    ] {
        fs::write(project.0.join(path), text).unwrap();
    }
    let graph = parse_directory(&project.0, Dialect::Dbt).unwrap();
    assert!(graph.warnings.iter().any(|w| w.contains("Cyclic")));
    let model = graph.nodes.iter().find(|n| n.id == "model.dbt.c").unwrap();
    assert_eq!(
        model
            .columns
            .iter()
            .map(|c| c.name.as_str())
            .collect::<Vec<_>>(),
        ["id", "price, USD"]
    );
    assert_eq!(
        graph
            .edges
            .iter()
            .map(|e| e.source.as_str())
            .collect::<Vec<_>>(),
        [
            "model.dbt.a",
            "model.dbt.b",
            "seed.dbt.items",
            "snapshot.dbt.prices"
        ]
    );
}
