use dataflow_core::{
    graph::generate_drop_script, models::Dialect, parsers::parse_content, samples::get_samples,
};

#[test]
fn unrecognized_mappings_are_not_direct_copies() {
    use dataflow_core::models::{merge_column_mappings, ColumnMapping};
    let mapping = ColumnMapping {
        source_column: "amount".into(),
        target_column: "amount".into(),
        transform: "vendor expression".into(),
    };
    assert_eq!(
        merge_column_mappings(&[], &[mapping])[0].transform,
        "unknown"
    );
}

#[test]
fn snowflake_medallion_contract() {
    let sample = get_samples()
        .into_iter()
        .find(|s| s.id == "snowflake_medallion")
        .unwrap();
    let graph = parse_content(&sample.content, Dialect::Auto, "snowflake_medallion.sql").unwrap();
    assert_eq!(graph.dialect, Dialect::Snowflake);
    assert_eq!((graph.nodes.len(), graph.edges.len()), (19, 20));
    let target = "gold.mv_daily_gmv";
    assert!(graph
        .edges
        .iter()
        .any(|e| e.source == "gold.fct_orders" && e.target == target));
    let targets = [target.to_string()];
    for include in [false, true] {
        let sql = generate_drop_script(&graph, &targets, true, include, None);
        let statements: Vec<_> = sql
            .lines()
            .filter(|line| line.starts_with("DROP "))
            .collect();
        let mut expected = vec!["DROP MATERIALIZED VIEW IF EXISTS gold.mv_daily_gmv;"];
        if include {
            expected.insert(0, "DROP VIEW IF EXISTS gold.rpt_executive_kpis;");
        }
        assert_eq!(statements, expected);
    }
}

#[test]
fn deep_chain_and_disjoint_cycle_groups() {
    use dataflow_core::graph::{compute_stats, find_cycles};
    use dataflow_core::models::{DataFlowGraph, Edge, Node, NodeType};
    let ids: Vec<String> = (0..12_500).map(|i| format!("n{i:05}")).collect();
    let edge = |from: &str, to: &str| Edge {
        source: from.to_owned(),
        target: to.to_owned(),
        kind: Default::default(),
        column_lineage: Vec::new(),
    };
    let mut graph = DataFlowGraph {
        nodes: ids
            .iter()
            .map(|id| Node::new(id, id, id, NodeType::Table))
            .collect(),
        edges: ids.windows(2).map(|p| edge(&p[0], &p[1])).collect(),
        ..Default::default()
    };
    assert!(compute_stats(&graph).cycles.is_empty());
    let last = ids.len() - 1;
    graph.edges.extend([
        edge(&ids[3], &ids[1]),
        edge(&ids[last], &ids[last - 1]),
        edge(&ids[1], &ids[last]),
        edge(&ids[0], &ids[0]),
        edge(&ids[last], "absent"),
    ]);
    let expected = vec![ids[1..4].to_vec(), ids[last - 1..].to_vec()];
    assert_eq!(find_cycles(&graph), expected);
    assert_eq!(compute_stats(&graph).cycles, expected);
}

#[cfg(feature = "fs")]
#[test]
fn dbt_folder_preserves_yaml_metadata_and_excludes_packages_and_backups() {
    use dataflow_core::parsers::parse_directory;
    use std::path::Path;
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/dbt");
    let graph = parse_directory(&folder, Dialect::Auto).unwrap();
    let node = |id: &str| graph.nodes.iter().find(|n| n.id == id).unwrap();
    let source = node("source.finance.raw.orders");
    assert_eq!(source.schema, "landing");
    assert_eq!(source.columns[0].description, "Beløp per ordre");
    let model = node("model.finance.daily");
    assert_eq!(model.description, "Daily amounts");
    let exposure = node("exposure.finance.report");
    assert_eq!(graph.nodes.len(), 3);
    let connects = |from: &str, to: &str| {
        graph
            .edges
            .iter()
            .any(|e| e.source == from && e.target == to)
    };
    assert!(connects(&source.id, &model.id));
    assert!(connects(&model.id, &exposure.id));
}

#[test]
fn script_preview_preserves_order_across_ctes_and_rejects_ambiguous_names() {
    let graph = parse_content(
        "CREATE TABLE z_base(id INT); CREATE VIEW a_view AS WITH pass AS (SELECT * FROM z_base) SELECT * FROM pass;",
        Dialect::Postgres, "path.sql",
    ).unwrap();
    for include in [false, true] {
        let mut targets = vec!["z_base".to_owned()];
        if !include {
            targets.push("a_view".into());
        }
        let preview = generate_drop_script(&graph, &targets, false, include, None);
        assert_eq!(
            preview
                .lines()
                .filter(|l| l.starts_with("DROP "))
                .collect::<Vec<_>>(),
            [
                "DROP VIEW IF EXISTS a_view;",
                "DROP TABLE IF EXISTS z_base;"
            ]
        );
    }
    let graph = parse_content(
        "CREATE TABLE a.total (id INT); CREATE TABLE b.total (id INT);",
        Dialect::Postgres,
        "duplicate.sql",
    )
    .unwrap();
    let preview = generate_drop_script(&graph, &["total".into()], false, false, None);
    assert!(preview.starts_with("-- Ambiguous target"), "{preview}");
}

#[test]
fn script_preview_checks_imported_identifiers_and_keeps_comments_on_one_line() {
    let mut graph = parse_content(
        "CREATE TABLE orders (id INT);",
        Dialect::Postgres,
        "names.sql",
    )
    .unwrap();
    let id = "order\nhistory".to_owned();
    graph.nodes[0].id = id.clone();
    graph.nodes[0].full_name = "reports.Sales reports".into();
    let preview = generate_drop_script(&graph, std::slice::from_ref(&id), false, false, None);
    assert!(
        preview.contains("DROP TABLE IF EXISTS reports.\"Sales reports\";"),
        "{preview}"
    );
    assert_eq!(preview.lines().count(), 3);
    graph.nodes[0].full_name = "incomplete;".into();
    let preview = generate_drop_script(&graph, &[id], false, false, None);
    assert!(preview.lines().all(|l| l.starts_with("-- ")));
    assert!(preview.contains("manual review"));
}
