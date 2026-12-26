pub mod html_export;

pub use dataflow_core::{dialect, graph, models, parsers, samples};

use dataflow_core::graph::{
    generate_drop_script as build_drop_script, merge_graphs, paths_between as find_paths_between,
    render_mermaid, trace_column_lineage as compute_column_trace,
};
use dataflow_core::models::{
    ColumnTraceResult, DataFlowGraph, Dialect, PathsBetweenResult, SampleDataset,
};
use dataflow_core::parsers::{parse_content, parse_directory, parse_file};
use dataflow_core::samples::get_samples;
use std::path::Path;

#[tauri::command]
fn get_sample_datasets() -> Vec<SampleDataset> {
    get_samples()
}

#[tauri::command]
fn parse_path(path: String, dialect: Option<String>) -> Result<DataFlowGraph, String> {
    let resolved_dialect = dialect
        .as_deref()
        .map(Dialect::from_str_opt)
        .unwrap_or(Dialect::Auto);
    let p = Path::new(&path);
    if p.is_dir() {
        parse_directory(p, resolved_dialect)
    } else {
        parse_file(p, resolved_dialect)
    }
}

#[tauri::command]
fn parse_paths(paths: Vec<String>, dialect: Option<String>) -> Result<DataFlowGraph, String> {
    if paths.is_empty() {
        return Err("No paths provided.".to_string());
    }
    let resolved_dialect = dialect
        .as_deref()
        .map(Dialect::from_str_opt)
        .unwrap_or(Dialect::Auto);
    let mut merged: Option<DataFlowGraph> = None;
    for raw_path in paths {
        let p = Path::new(&raw_path);
        let graph = if p.is_dir() {
            parse_directory(p, resolved_dialect)?
        } else {
            parse_file(p, resolved_dialect)?
        };
        merged = Some(match merged {
            None => graph,
            Some(prev) => merge_graphs(prev, graph),
        });
    }
    merged.ok_or_else(|| "Unable to parse provided paths.".to_string())
}

#[tauri::command]
fn parse_sql_text(
    content: String,
    dialect: Option<String>,
    source_name: Option<String>,
) -> Result<DataFlowGraph, String> {
    let resolved_dialect = dialect
        .as_deref()
        .map(Dialect::from_str_opt)
        .unwrap_or(Dialect::Auto);
    let source = source_name.unwrap_or_else(|| "pasted_sql".to_string());
    parse_content(&content, resolved_dialect, &source)
}

#[tauri::command]
fn export_html(
    graph: DataFlowGraph,
    title: Option<String>,
    theme: Option<String>,
    focus: Option<Vec<String>>,
) -> Result<String, String> {
    html_export::render_html(
        &graph,
        title.as_deref(),
        theme.as_deref(),
        &focus.unwrap_or_default(),
    )
}

#[tauri::command]
fn export_mermaid(graph: DataFlowGraph, direction: Option<String>) -> String {
    render_mermaid(&graph, direction.as_deref().unwrap_or("LR"))
}

#[tauri::command]
fn generate_drop_script(
    graph: DataFlowGraph,
    targets: Vec<String>,
    cascade: Option<bool>,
    include_dependents: Option<bool>,
    dialect: Option<String>,
) -> Result<String, String> {
    let resolved_dialect = dialect.as_deref().map(Dialect::from_str_opt);
    Ok(build_drop_script(
        &graph,
        &targets,
        cascade.unwrap_or(false),
        include_dependents.unwrap_or(true),
        resolved_dialect,
    ))
}

#[tauri::command]
fn trace_column_lineage(
    graph: DataFlowGraph,
    node_id: String,
    column_name: String,
) -> ColumnTraceResult {
    compute_column_trace(&graph, &node_id, &column_name)
}

#[tauri::command]
fn paths_between(
    graph: DataFlowGraph,
    start_id: String,
    end_id: String,
) -> PathsBetweenResult {
    find_paths_between(&graph, &start_id, &end_id)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run(context: tauri::Context) {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_sample_datasets,
            parse_path,
            parse_paths,
            parse_sql_text,
            export_html,
            export_mermaid,
            generate_drop_script,
            trace_column_lineage,
            paths_between,
        ])
        .run(context)
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use dataflow_core::models::{EdgeKind, NodeType};

    #[test]
    fn parses_denodo_four_layer_architecture_and_columns() {
        let samples = get_samples();
        let denodo = samples.iter().find(|s| s.id == "denodo_enterprise").unwrap();
        let g = parse_content(&denodo.content, Dialect::Denodo, "enterprise.vql").unwrap();
        assert_eq!(g.version, "2.1");

        let ds = g.nodes.iter().find(|n| n.id == "raw_erp.ds_postgres_erp").unwrap();
        assert_eq!(ds.node_type, NodeType::Datasource);

        let wrap = g.nodes.iter().find(|n| n.id == "raw_erp.w_customers").unwrap();
        assert_eq!(wrap.node_type, NodeType::Wrapper);

        let bv = g.nodes.iter().find(|n| n.id == "raw_erp.t_customers").unwrap();
        assert_eq!(bv.node_type, NodeType::BaseView);
        assert!(bv.columns.iter().any(|c| c.name == "email"));

        assert!(g
            .edges
            .iter()
            .any(|e| e.source == "raw_erp.w_customers" && e.target == "raw_erp.t_customers" && e.kind == EdgeKind::WrapperSource));
        assert!(g
            .edges
            .iter()
            .any(|e| e.kind == EdgeKind::Association));
        assert!(g
            .edges
            .iter()
            .any(|e| e.kind == EdgeKind::Implementation && !e.column_lineage.is_empty()));

        let trace = compute_column_trace(&g, "data_market.dm_executive_kpis", "gross_revenue");
        assert!(
            trace
                .nodes
                .iter()
                .any(|[nid, col]| nid == "raw_erp.t_orders" && col == "total"),
            "expected gross_revenue trace to reach raw_erp.t_orders.total across interface implementation, got {:?}",
            trace.nodes
        );
    }

    #[test]
    fn traces_postgres_pk_fk_and_column_lineage() {
        let samples = get_samples();
        let pg = samples.iter().find(|s| s.id == "postgres_ecommerce").unwrap();
        let g = parse_content(&pg.content, Dialect::Postgres, "ecom.sql").unwrap();

        let orders = g.nodes.iter().find(|n| n.id == "raw.orders").unwrap();
        let id_col = orders.columns.iter().find(|c| c.name == "id").unwrap();
        assert!(id_col.is_pk);
        let cust_col = orders.columns.iter().find(|c| c.name == "customer_id").unwrap();
        assert!(cust_col.is_fk);
        let amt_col = orders.columns.iter().find(|c| c.name == "amount").unwrap();
        assert_eq!(amt_col.description, "Gross order amount before tax");

        let fk_edge = g
            .edges
            .iter()
            .find(|e| e.source == "raw.customers" && e.target == "raw.orders" && e.kind == EdgeKind::ForeignKey)
            .unwrap();
        assert!(fk_edge
            .column_lineage
            .iter()
            .any(|m| m.source_column == "id" && m.target_column == "customer_id" && m.transform == "join_key"));

        let trace = compute_column_trace(&g, "reporting.v_executive_summary", "total_revenue");
        assert!(trace.nodes.iter().any(|[nid, col]| nid == "raw.orders" && col == "amount"));
        assert!(trace.edges.iter().any(|e| e.transform == "aggregation"));

        let paths = find_paths_between(&g, "raw.orders", "reporting.v_executive_summary");
        assert!(paths.node_ids.contains(&"analytics.mv_daily_sales".to_string()));
    }

    #[test]
    fn tracks_use_and_set_search_path() {
        let sql = r#"
SET search_path TO finance, public;
CREATE TABLE raw_tx (id INT PRIMARY KEY, amount NUMERIC);
CREATE VIEW daily_tx AS SELECT id, SUM(amount) AS total FROM raw_tx GROUP BY id;
"#;
        let g = parse_content(sql, Dialect::Postgres, "session.sql").unwrap();
        assert!(g.nodes.iter().any(|n| n.id == "finance.raw_tx"));
        assert!(g.nodes.iter().any(|n| n.id == "finance.daily_tx"));
    }

    #[test]
    fn parses_dbt_manifest_semantic_layer_and_sql_lineage() {
        let samples = get_samples();
        let dbt = samples.iter().find(|s| s.id == "dbt_manifest").unwrap();
        let g = parse_content(&dbt.content, Dialect::Dbt, "manifest.json").unwrap();

        assert!(g.nodes.iter().any(|n| n.node_type == NodeType::DbtSemanticModel));
        assert!(g.nodes.iter().any(|n| n.node_type == NodeType::DbtMetric));
        assert!(g.nodes.iter().any(|n| n.node_type == NodeType::DbtExposure));

        fn layer_of(nd: &dataflow_core::models::Node) -> &str {
            nd.metadata.get("layer").and_then(|v| v.as_str()).unwrap_or("")
        }
        for nd in &g.nodes {
            match nd.node_type {
                NodeType::DbtSource => assert_eq!(layer_of(nd), "source"),
                NodeType::DbtSeed => assert_eq!(layer_of(nd), "seed"),
                NodeType::DbtSemanticModel => assert_eq!(layer_of(nd), "semantic"),
                NodeType::DbtMetric => assert_eq!(layer_of(nd), "metric"),
                NodeType::DbtExposure => assert_eq!(layer_of(nd), "exposure"),
                _ => {}
            }
        }
        let fct = g
            .nodes
            .iter()
            .find(|n| n.id == "model.shop.fct_customer_ltv")
            .unwrap();
        assert_eq!(layer_of(fct), "fact");

        let trace = compute_column_trace(&g, "model.shop.fct_customer_ltv", "ltv");
        assert!(trace
            .nodes
            .iter()
            .any(|[nid, col]| nid == "source.shop.raw.orders" && col == "amount_cents"));
    }

    #[test]
    fn parses_dbt_sql_jinja_vars_and_kwargs() {
        let sql = r#"
{% set tbl = 'orders' %}
{{ config(materialized='table', schema='marts') }}
WITH base AS (
    SELECT id, amount FROM {{ source('raw', tbl) }}
)
SELECT id, SUM(amount) AS total
FROM base
JOIN {{ ref(model_name='dim_customers') }} c ON base.id = c.order_id
GROUP BY id
"#;
        let g = parse_content(sql, Dialect::Dbt, "marts.sql").unwrap();
        assert!(g.nodes.iter().any(|n| n.id == "source.dbt.raw.orders"));
        assert!(g.nodes.iter().any(|n| n.id == "model.dbt.dim_customers"));
        assert!(g.nodes.iter().any(|n| n.node_type == NodeType::Cte));
        let main = g
            .nodes
            .iter()
            .find(|n| n.node_type == NodeType::DbtModel && n.label == "marts")
            .unwrap();
        assert_eq!(
            main.metadata.get("materialized").and_then(|v| v.as_str()),
            Some("table")
        );
        assert_eq!(
            main.metadata.get("layer").and_then(|v| v.as_str()),
            Some("mart")
        );
    }

    #[test]
    fn classifies_dbt_vault_layers_and_materialized_drop_scripts() {
        use dataflow_core::parsers::dbt::classify_dbt_layer;

        assert_eq!(
            classify_dbt_layer(NodeType::DbtModel, "stg_accounts", "", "", &[], ""),
            "staging"
        );
        assert_eq!(
            classify_dbt_layer(
                NodeType::DbtModel,
                "rv_likviditet_seg_aggr",
                "models/vault",
                "",
                &[],
                "table"
            ),
            "raw_vault"
        );
        assert_eq!(
            classify_dbt_layer(NodeType::DbtModel, "bv_customer_risk", "", "", &[], "incremental"),
            "business_vault"
        );
        assert_eq!(
            classify_dbt_layer(NodeType::DbtModel, "custom_helper", "", "", &[], "ephemeral"),
            "intermediate"
        );
        assert_eq!(
            classify_dbt_layer(NodeType::DbtModel, "dim_account", "", "", &[], "table"),
            "dimension"
        );
        assert_eq!(
            classify_dbt_layer(NodeType::DbtModel, "fct_balances", "", "", &[], "incremental"),
            "fact"
        );
        assert_eq!(
            classify_dbt_layer(NodeType::DbtModel, "mart_liquidity", "", "", &[], "view"),
            "mart"
        );

        let manifest = r#"{
            "metadata": { "adapter_type": "postgres", "project_name": "bank" },
            "sources": {},
            "nodes": {
                "model.bank.rv_likviditet_seg_aggr": {
                    "resource_type": "model",
                    "name": "rv_likviditet_seg_aggr",
                    "schema": "vault",
                    "config": { "materialized": "TABLE" },
                    "depends_on": { "nodes": [] }
                },
                "model.bank.int_positions": {
                    "resource_type": "model",
                    "name": "int_positions",
                    "schema": "prep",
                    "config": { "materialized": "ephemeral" },
                    "depends_on": { "nodes": ["model.bank.rv_likviditet_seg_aggr"] }
                },
                "model.bank.mart_liquidity": {
                    "resource_type": "model",
                    "name": "mart_liquidity",
                    "schema": "mart",
                    "config": { "materialized": "materialized_view" },
                    "depends_on": { "nodes": ["model.bank.int_positions"] }
                },
                "model.bank.v_summary": {
                    "resource_type": "model",
                    "name": "v_summary",
                    "schema": "reporting",
                    "config": { "materialized": "view" },
                    "depends_on": { "nodes": ["model.bank.mart_liquidity"] }
                }
            },
            "semantic_models": {},
            "metrics": {},
            "exposures": {}
        }"#;
        let g = parse_content(manifest, Dialect::Dbt, "manifest.json").unwrap();
        let rv = g
            .nodes
            .iter()
            .find(|n| n.id == "model.bank.rv_likviditet_seg_aggr")
            .unwrap();
        assert_eq!(
            rv.metadata.get("materialized").and_then(|v| v.as_str()),
            Some("table")
        );
        assert_eq!(
            rv.metadata.get("layer").and_then(|v| v.as_str()),
            Some("raw_vault")
        );

        let targets = vec!["model.bank.rv_likviditet_seg_aggr".to_string()];
        let drop_sql = dataflow_core::graph::generate_drop_script(&g, &targets, false, true, None);
        assert!(drop_sql.contains("DROP TABLE IF EXISTS vault.rv_likviditet_seg_aggr;"));
        assert!(drop_sql.contains("DROP MATERIALIZED VIEW IF EXISTS mart.mart_liquidity;"));
        assert!(drop_sql.contains("DROP VIEW IF EXISTS reporting.v_summary;"));
        assert!(!drop_sql.contains("int_positions"));
    }

    #[test]
    fn renders_html_and_mermaid() {
        let samples = get_samples();
        let pg = samples.iter().find(|s| s.id == "postgres_ecommerce").unwrap();
        let g = parse_content(&pg.content, Dialect::Postgres, "pg.sql").unwrap();
        let html = html_export::render_html(&g, Some("Test <App>"), Some("dark"), &[]).unwrap();
        assert!(html.contains("Test &lt;App&gt;"));
        assert!(html.contains(r#"<script id="dataflow-payload" type="application/json">"#));
        assert!(!html.contains("__DATAFLOW_PAYLOAD__"));
        assert!(!html.contains("https://cdn.") && !html.contains("https://unpkg."));

        let mermaid = render_mermaid(&g, "LR");
        assert!(mermaid.starts_with("flowchart LR"));
    }

    #[test]
    fn parses_dbt_nordic_bank_scale_and_new_samples() {
        let samples = get_samples();
        assert_eq!(samples.len(), 6);

        let bank = samples
            .iter()
            .find(|s| s.id == "dbt_nordic_bank_scale")
            .unwrap();
        let bg = parse_content(&bank.content, Dialect::Dbt, "manifest.json").unwrap();
        assert!(
            bg.nodes.len() >= 150,
            "expected >=150 nodes, got {}",
            bg.nodes.len()
        );
        assert!(
            bg.edges.len() >= 200,
            "expected >=200 edges, got {}",
            bg.edges.len()
        );

        let layers: std::collections::HashSet<&str> = bg
            .nodes
            .iter()
            .filter_map(|n| n.metadata.get("layer").and_then(|v| v.as_str()))
            .collect();
        for expected in [
            "source",
            "seed",
            "snapshot",
            "staging",
            "raw_vault",
            "business_vault",
            "intermediate",
            "dimension",
            "fact",
            "mart",
            "semantic",
            "metric",
            "exposure",
            "analysis",
            "saved_query",
        ] {
            assert!(layers.contains(expected), "missing dbt layer: {expected}");
        }
        assert!(bg
            .nodes
            .iter()
            .any(|n| n.id == "model.nordic_bank.mart_fraud_realtime_alerts"
                && n.metadata.get("materialized").and_then(|v| v.as_str())
                    == Some("dynamic_table")));
        assert!(bg
            .nodes
            .iter()
            .any(|n| n.id == "model.nordic_bank.int_credit_pd_scoring"
                && n.metadata.get("language").and_then(|v| v.as_str()) == Some("python")));

        let rv = bg
            .nodes
            .iter()
            .find(|n| n.id == "model.nordic_bank.rv_likviditet_seg_aggr")
            .unwrap();
        assert_eq!(
            rv.metadata.get("layer").and_then(|v| v.as_str()),
            Some("raw_vault")
        );
        assert_eq!(
            rv.metadata.get("materialized").and_then(|v| v.as_str()),
            Some("table")
        );
        assert_eq!(
            rv.metadata.get("package").and_then(|v| v.as_str()),
            Some("nordic_bank")
        );
        assert_eq!(
            rv.metadata.get("group").and_then(|v| v.as_str()),
            Some("liquidity")
        );
        assert_eq!(
            rv.metadata.get("access").and_then(|v| v.as_str()),
            Some("protected")
        );
        assert_eq!(
            rv.metadata.get("owner").and_then(|v| v.as_str()),
            Some("treasury-platform")
        );

        let trace = compute_column_trace(
            &bg,
            "model.nordic_bank.mart_liquidity_executive",
            "total_balance_nok",
        );
        assert!(
            trace.nodes.iter().any(|[nid, col]| {
                nid == "model.nordic_bank.rv_likviditet_seg_aggr" && col == "total_balance_nok"
            }),
            "expected column trace through rv_likviditet_seg_aggr, got {:?}",
            trace.nodes
        );
        assert!(
            trace.nodes.iter().any(|[nid, col]| {
                nid == "source.nordic_bank.core_bank.account_balances" && col == "balance_nok"
            }),
            "expected column trace back to source account_balances, got {:?}",
            trace.nodes
        );

        let sf = samples
            .iter()
            .find(|s| s.id == "snowflake_medallion")
            .unwrap();
        let sg = parse_content(&sf.content, Dialect::Snowflake, "snowflake_medallion.sql").unwrap();
        assert!(sg.nodes.len() >= 25);
        assert!(sg.edges.iter().any(|e| !e.column_lineage.is_empty()));
        assert!(sg.nodes.iter().any(|n| n.node_type == NodeType::Stage));
        assert!(sg.nodes.iter().any(|n| n.node_type == NodeType::Stream));
        assert!(sg.nodes.iter().any(|n| n.node_type == NodeType::Task));
        assert!(sg
            .nodes
            .iter()
            .any(|n| n.node_type == NodeType::DynamicTable));
        assert!(sg.nodes.iter().any(|n| n.node_type == NodeType::Procedure));
        assert!(sg.nodes.iter().any(|n| n.node_type == NodeType::Function));

        let bq = samples
            .iter()
            .find(|s| s.id == "bigquery_clickstream")
            .unwrap();
        let bqg = parse_content(&bq.content, Dialect::Bigquery, "bigquery_clickstream.sql").unwrap();
        assert!(bqg.nodes.len() >= 16);
        assert!(bqg.edges.iter().any(|e| !e.column_lineage.is_empty()));
    }

    #[test]
    fn parses_extended_object_types_and_drop_keywords() {
        let sf_sql = r#"
            CREATE OR REPLACE STAGE raw.s3_stage URL = 's3://corp/raw/';
            CREATE TABLE raw.events (id INT, amt FLOAT);
            COPY INTO raw.events FROM @raw.s3_stage;
            CREATE STREAM raw.events_stm ON TABLE raw.events;
            CREATE TRANSIENT TABLE silver.stg_ev (id INT, amt FLOAT) AS SELECT id, amt FROM raw.events_stm;
            CREATE TASK silver.tsk_merge SCHEDULE = '5 MINUTE'
              WHEN SYSTEM$STREAM_HAS_DATA('raw.events_stm')
              AS MERGE INTO gold.fct_ev AS t USING silver.stg_ev AS s ON t.id = s.id
                 WHEN MATCHED THEN UPDATE SET t.amt = s.amt
                 WHEN NOT MATCHED THEN INSERT (id, amt) VALUES (s.id, s.amt);
            CREATE DYNAMIC TABLE gold.dt_rev TARGET_LAG = '1 minute' AS SELECT id, amt FROM gold.fct_ev;
            CREATE SECURE MATERIALIZED VIEW gold.mv_rev AS SELECT id, amt FROM gold.dt_rev;
            COMMENT ON MATERIALIZED VIEW gold.mv_rev IS 'Fast rev';
        "#;
        let sg = parse_content(sf_sql, Dialect::Snowflake, "sf.sql").unwrap();
        let drop_sf = generate_drop_script(
            sg.clone(),
            vec!["raw.s3_stage".to_string()],
            Some(false),
            Some(true),
            Some("snowflake".to_string()),
        )
        .unwrap();
        assert!(drop_sf.contains("DROP MATERIALIZED VIEW IF EXISTS gold.mv_rev;"));
        assert!(drop_sf.contains("DROP DYNAMIC TABLE IF EXISTS gold.dt_rev;"));
        assert!(drop_sf.contains("DROP TASK IF EXISTS silver.tsk_merge;"));
        assert!(drop_sf.contains("DROP STREAM IF EXISTS raw.events_stm;"));
        assert!(drop_sf.contains("DROP STAGE IF EXISTS raw.s3_stage;"));
        let fct = sg.nodes.iter().find(|n| n.id == "gold.fct_ev").unwrap();
        assert_eq!(
            fct.metadata.get("incremental_strategy").and_then(|v| v.as_str()),
            Some("merge")
        );

        let vql = r#"
            CREATE DATASOURCE JDBC ds1;
            CREATE WRAPPER JDBC w1 DATASOURCENAME = ds1;
            CREATE TABLE raw.bv1 (id:int, amt:double) CACHE FULL ADD SEARCHMETHOD bv1 (WRAPPER (jdbc w1));
            CREATE INTERFACE VIEW dm.iv1 (id:int) AS SELECT id FROM raw.bv1;
            CREATE MATERIALIZED TABLE dm.mt1 (id:int) AS SELECT id FROM raw.bv1;
            CREATE SUMMARY dm.sm1 (id:int, tot:double) AS SELECT id, SUM(amt) AS tot FROM raw.bv1 GROUP BY id;
            CREATE VQL PROCEDURE dm.sp1 () AS (SELECT id FROM dm.sm1);
        "#;
        let vg = parse_content(vql, Dialect::Denodo, "test.vql").unwrap();
        let bv1 = vg.nodes.iter().find(|n| n.id == "raw.bv1").unwrap();
        assert_eq!(bv1.metadata.get("cache_mode").and_then(|v| v.as_str()), Some("full"));
        let drop_vql = generate_drop_script(
            vg,
            vec!["raw.bv1".to_string()],
            Some(false),
            Some(true),
            Some("denodo".to_string()),
        )
        .unwrap();
        assert!(drop_vql.contains("DROP INTERFACE VIEW IF EXISTS dm.iv1;"));
        assert!(drop_vql.contains("DROP MATERIALIZED TABLE IF EXISTS dm.mt1;"));
        assert!(drop_vql.contains("DROP SUMMARY IF EXISTS dm.sm1;"));
        assert!(drop_vql.contains("DROP PROCEDURE IF EXISTS dm.sp1;"));
        assert!(!drop_vql.contains("DROP DATASOURCE"));
    }
}
