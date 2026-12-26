use crate::models::SampleDataset;

pub fn get_samples() -> Vec<SampleDataset> {
    vec![
        SampleDataset {
            id: "denodo_enterprise".to_string(),
            name: "Denodo VQL Enterprise Platform".to_string(),
            dialect: "denodo".to_string(),
            description: "Full 4-layer Denodo VQL architecture: DataSources, Wrappers, Base Views, CTE Derived Views, Interface Views, Associations & column lineage".to_string(),
            content: r#"CONNECT DATABASE enterprise;

CREATE OR REPLACE DATASOURCE JDBC raw_erp.ds_postgres_erp
FOLDER = '/00_sources/erp'
DRIVERCLASSNAME = 'org.postgresql.Driver';

CREATE OR REPLACE DATASOURCE DF raw_crm.ds_crm_events
FOLDER = '/00_sources/crm';

CREATE OR REPLACE WRAPPER JDBC raw_erp.w_customers
FOLDER = '/00_wrappers/erp'
DATASOURCENAME = raw_erp.ds_postgres_erp;

CREATE OR REPLACE WRAPPER JDBC raw_erp.w_orders
FOLDER = '/00_wrappers/erp'
DATASOURCENAME = raw_erp.ds_postgres_erp;

CREATE OR REPLACE WRAPPER DF raw_crm.w_events
FOLDER = '/00_wrappers/crm'
DATASOURCENAME = raw_crm.ds_crm_events;

CREATE OR REPLACE TABLE raw_erp.t_customers (id:long, email:text, country_code:text)
FOLDER = '/01_base/erp'
DESCRIPTION = 'Customer master base view from ERP'
ADD SEARCHMETHOD raw_erp.t_customers (
    OUTPUTLIST (id, email, country_code)
    WRAPPER (jdbc raw_erp.w_customers)
);

CREATE OR REPLACE TABLE raw_erp.t_orders (id:long, customer_id:long, total:decimal, created_at:timestamp)
FOLDER = '/01_base/erp'
ADD SEARCHMETHOD raw_erp.t_orders (
    OUTPUTLIST (id, customer_id, total, created_at)
    WRAPPER (jdbc raw_erp.w_orders)
);

CREATE OR REPLACE TABLE raw_crm.t_events (event_id:text, customer_id:long, event_type:text)
FOLDER = '/01_base/crm'
ADD SEARCHMETHOD raw_crm.t_events (
    OUTPUTLIST (event_id, customer_id, event_type)
    WRAPPER (df raw_crm.w_events)
);

CREATE OR REPLACE ASSOCIATION a_customer_orders REFERENTIAL CONSTRAINT
ENDPOINT customers raw_erp.t_customers
ENDPOINT orders raw_erp.t_orders;

CREATE OR REPLACE VIEW stg_core.v_active_customers (id:long, email:text, order_cnt:long)
FOLDER = '/02_staging/customers'
DESCRIPTION = 'Active customers enriched with ERP profile; source>>raw_crm.t_events<<source'
CACHE FULL
AS
WITH recent_orders AS (
    SELECT customer_id, count(*) AS order_cnt
    FROM raw_erp.t_orders
    GROUP BY customer_id
)
SELECT c.id, c.email, ro.order_cnt
FROM raw_erp.t_customers c
LEFT JOIN recent_orders ro ON c.id = ro.customer_id;

CREATE OR REPLACE MATERIALIZED TABLE stg_core.mt_customer_cache (id:long, email:text, order_cnt:long)
FOLDER = '/02_staging/customers'
AS
SELECT id, email, order_cnt FROM stg_core.v_active_customers;

CREATE OR REPLACE INTERFACE VIEW int_sales.iv_order_metrics (id:long, email:text, total:decimal)
FOLDER = '/03_integration/sales';

ALTER INTERFACE VIEW int_sales.iv_order_metrics
SET IMPLEMENTATION int_sales.v_order_metrics_impl;

CREATE OR REPLACE VIEW int_sales.v_order_metrics_impl (id:long, email:text, total:decimal)
FOLDER = '/03_integration/sales'
AS
SELECT o.id, c.email, o.total
FROM raw_erp.t_orders o
JOIN stg_core.v_active_customers c ON o.customer_id = c.id;

CREATE OR REPLACE SUMMARY data_market.sm_order_revenue (total_orders:long, gross_revenue:decimal)
FOLDER = '/04_marts/executive'
AS
SELECT count(m.id) AS total_orders, sum(m.total) AS gross_revenue
FROM int_sales.iv_order_metrics m;

CREATE OR REPLACE VQL PROCEDURE data_market.sp_refresh_kpi_summary ()
FOLDER = '/04_marts/executive'
DESCRIPTION = 'Refreshes executive KPI summary cache'
AS (
    SELECT total_orders, gross_revenue FROM data_market.sm_order_revenue
);

CREATE OR REPLACE VIEW data_market.dm_executive_kpis (total_orders:long, gross_revenue:decimal)
FOLDER = '/04_marts/executive'
DESCRIPTION = 'Executive KPI summary mart'
AS
WITH customer_rollups AS (
    SELECT count(*) AS total_customers FROM stg_core.v_active_customers
)
SELECT count(m.id) AS total_orders, sum(m.total) AS gross_revenue
FROM int_sales.iv_order_metrics m
CROSS JOIN customer_rollups;"#.to_string(),
        },
        SampleDataset {
            id: "postgres_ecommerce".to_string(),
            name: "PostgreSQL E-Commerce Warehouse".to_string(),
            dialect: "postgres".to_string(),
            description: "PostgreSQL DDL with PK/FK constraints, column comments, materialized views, CTE pipelines & column-level lineage".to_string(),
            content: r#"CREATE TABLE raw.customers (
    id INT PRIMARY KEY,
    email TEXT NOT NULL,
    tier TEXT
);

CREATE TABLE raw.products (
    id INT PRIMARY KEY,
    sku TEXT NOT NULL,
    category TEXT
);

CREATE TABLE raw.orders (
    id INT PRIMARY KEY,
    customer_id INT REFERENCES raw.customers(id),
    product_id INT REFERENCES raw.products(id),
    amount NUMERIC(12, 2),
    created_at TIMESTAMP
);

COMMENT ON COLUMN raw.orders.amount IS 'Gross order amount before tax';

CREATE MATERIALIZED VIEW analytics.mv_daily_sales AS
WITH valid_orders AS (
    SELECT id, customer_id, product_id, amount FROM raw.orders WHERE amount > 0
),
enriched AS (
    SELECT vo.id, vo.amount, c.tier, p.category
    FROM valid_orders vo
    JOIN raw.customers c ON vo.customer_id = c.id
    JOIN raw.products p ON vo.product_id = p.id
)
SELECT category, tier, SUM(amount) AS revenue
FROM enriched
GROUP BY category, tier;

CREATE VIEW reporting.v_executive_summary AS
SELECT category, SUM(revenue) AS total_revenue
FROM analytics.mv_daily_sales
GROUP BY category;"#.to_string(),
        },
        SampleDataset {
            id: "dbt_manifest".to_string(),
            name: "dbt Analytics Project (Manifest)".to_string(),
            dialect: "dbt".to_string(),
            description: "dbt manifest v12 with typed columns, staging/mart SQL column lineage, Semantic Model, Metric & BI Exposure".to_string(),
            content: r#"{
  "metadata": { "dbt_schema_version": "https://schemas.getdbt.com/dbt/manifest/v12.json" },
  "sources": {
    "source.shop.raw.orders": {
      "source_name": "raw",
      "name": "orders",
      "database": "warehouse",
      "schema": "raw_ecom",
      "description": "Raw order stream from payment gateway",
      "tags": ["raw", "pii"],
      "columns": {
        "id": { "name": "id", "data_type": "INT" },
        "customer_id": { "name": "customer_id", "data_type": "INT" },
        "amount_cents": { "name": "amount_cents", "data_type": "BIGINT" }
      }
    },
    "source.shop.raw.customers": {
      "source_name": "raw",
      "name": "customers",
      "database": "warehouse",
      "schema": "raw_ecom",
      "description": "CRM customer records",
      "tags": ["raw"],
      "columns": {
        "id": { "name": "id", "data_type": "INT" },
        "country": { "name": "country", "data_type": "TEXT" }
      }
    }
  },
  "nodes": {
    "seed.shop.country_codes": {
      "resource_type": "seed",
      "name": "country_codes",
      "database": "warehouse",
      "schema": "seeds",
      "fqn": ["shop", "seeds", "country_codes"],
      "columns": {
        "code": { "name": "code", "data_type": "TEXT" },
        "region": { "name": "region", "data_type": "TEXT" }
      },
      "depends_on": { "nodes": [] }
    },
    "model.shop.stg_orders": {
      "resource_type": "model",
      "name": "stg_orders",
      "database": "warehouse",
      "schema": "staging",
      "fqn": ["shop", "staging", "stg_orders"],
      "raw_code": "SELECT id, customer_id, amount_cents / 100.0 AS amount\nFROM {{ source('raw', 'orders') }}",
      "config": { "materialized": "view" },
      "depends_on": { "nodes": ["source.shop.raw.orders"] }
    },
    "model.shop.stg_customers": {
      "resource_type": "model",
      "name": "stg_customers",
      "database": "warehouse",
      "schema": "staging",
      "fqn": ["shop", "staging", "stg_customers"],
      "raw_code": "SELECT c.id, c.country, cc.region\nFROM {{ source('raw', 'customers') }} c\nLEFT JOIN {{ ref('country_codes') }} cc ON c.country = cc.code",
      "config": { "materialized": "view" },
      "depends_on": { "nodes": ["source.shop.raw.customers", "seed.shop.country_codes"] }
    },
    "model.shop.fct_customer_ltv": {
      "resource_type": "model",
      "name": "fct_customer_ltv",
      "database": "warehouse",
      "schema": "marts",
      "fqn": ["shop", "marts", "fct_customer_ltv"],
      "raw_code": "SELECT c.id, c.region, SUM(o.amount) AS ltv\nFROM {{ ref('stg_customers') }} c\nJOIN {{ ref('stg_orders') }} o ON c.id = o.customer_id\nGROUP BY 1, 2",
      "config": { "materialized": "table" },
      "tags": ["finance", "core"],
      "depends_on": { "nodes": ["model.shop.stg_customers", "model.shop.stg_orders"] }
    }
  },
  "semantic_models": {
    "semantic_model.shop.customer_ltv_sm": {
      "name": "customer_ltv_sm",
      "description": "MetricFlow semantic model over fct_customer_ltv",
      "entities": [{ "name": "id", "type": "primary" }],
      "dimensions": [{ "name": "region", "type": "categorical" }],
      "measures": [{ "name": "total_ltv", "agg": "sum" }],
      "depends_on": { "nodes": ["model.shop.fct_customer_ltv"] }
    }
  },
  "metrics": {
    "metric.shop.enterprise_ltv": {
      "name": "enterprise_ltv",
      "type": "simple",
      "description": "Enterprise customer lifetime value KPI",
      "tags": ["executive"],
      "depends_on": { "nodes": ["semantic_model.shop.customer_ltv_sm"] }
    }
  },
  "exposures": {
    "exposure.shop.revenue_dashboard": {
      "name": "revenue_dashboard",
      "type": "dashboard",
      "description": "Board executive revenue & LTV BI dashboard",
      "depends_on": { "nodes": ["metric.shop.enterprise_ltv", "model.shop.fct_customer_ltv"] }
    }
  }
}"#.to_string(),
        },
        SampleDataset {
            id: "dbt_nordic_bank_scale".to_string(),
            name: "Enterprise dbt Banking Warehouse (180 Objects)".to_string(),
            dialect: "dbt".to_string(),
            description: "180-object Nordic banking dbt manifest across 6 domains (Data Vault 2.0 Hubs/Links/Satellites, rv_likviditet_seg_aggr, Business Vault, Intermediate, Dimensional Marts, Snapshots, Semantic Layer & Regulatory Exposures)".to_string(),
            content: build_nordic_bank_dbt_manifest(),
        },
        SampleDataset {
            id: "snowflake_medallion".to_string(),
            name: "Snowflake Medallion Lakehouse".to_string(),
            dialect: "snowflake".to_string(),
            description: "18-object Bronze -> Silver -> Gold Snowflake architecture with raw ingestion tables, conformal views, dynamic/CTAS intermediates, dimensional stars, and materialized executive KPIs".to_string(),
            content: SNOWFLAKE_MEDALLION_SAMPLE.to_string(),
        },
        SampleDataset {
            id: "bigquery_clickstream".to_string(),
            name: "BigQuery Clickstream & Funnel".to_string(),
            dialect: "bigquery".to_string(),
            description: "16-object BigQuery event pipeline spanning raw_events, analytics_stg, and analytics_mart datasets with sessionization, multi-touch attribution, and funnel conversion metrics".to_string(),
            content: BIGQUERY_CLICKSTREAM_SAMPLE.to_string(),
        },
    ]
}

fn col_map(cols: &[(&str, &str)]) -> serde_json::Value {
    let mut map = serde_json::Map::new();
    for (name, dtype) in cols {
        map.insert(
            (*name).to_string(),
            serde_json::json!({ "name": name, "data_type": dtype }),
        );
    }
    serde_json::Value::Object(map)
}

type ColSpec<'a> = (&'a str, &'a str);
type SourceSpec<'a> = (&'a str, &'a str, &'a str, &'a [ColSpec<'a>]);
type MatModelRow<'a> = (&'a str, &'a str, &'a str, &'a [&'a str], &'a str, &'a [ColSpec<'a>]);
type SimpleModelRow<'a> = (&'a str, &'a str, &'a [&'a str], &'a str, &'a [ColSpec<'a>]);

struct ManifestModelSpec<'a> {
    name: &'a str,
    schema: &'a str,
    fqn_parts: &'a [&'a str],
    materialized: &'a str,
    deps: &'a [&'a str],
    raw_code: &'a str,
    cols: &'a [ColSpec<'a>],
    tags: &'a [&'a str],
}

fn domain_owner(domain: &str) -> &'static str {
    match domain {
        "liquidity" | "treasury" => "treasury-platform",
        "customers" => "crm-data",
        "lending" => "risk-analytics",
        "payments" => "payments-core",
        "regulatory" => "regulatory-reporting",
        _ => "data-platform",
    }
}

fn schema_access(schema: &str) -> &'static str {
    match schema {
        "staging" | "intermediate" => "private",
        "raw_vault" | "business_vault" | "snapshots" => "protected",
        _ => "public",
    }
}

fn manifest_model(spec: ManifestModelSpec<'_>) -> (String, serde_json::Value) {
    let uid = format!("model.nordic_bank.{}", spec.name);
    let fqn: Vec<&str> = std::iter::once("nordic_bank")
        .chain(spec.fqn_parts.iter().copied())
        .chain(std::iter::once(spec.name))
        .collect();
    let domain = spec.fqn_parts.last().copied().unwrap_or("core");
    let owner = domain_owner(domain);
    let access = schema_access(spec.schema);
    let mut all_tags: Vec<String> = spec.tags.iter().map(|s| (*s).to_string()).collect();
    if matches!(domain, "regulatory" | "liquidity") && !all_tags.iter().any(|t| t == "regulatory") {
        all_tags.push("regulatory".to_string());
    }
    if domain == "customers" && !all_tags.iter().any(|t| t == "pii") {
        all_tags.push("pii".to_string());
    }
    if matches!(spec.schema, "marts" | "dwh_fct" | "dwh_dim")
        && !all_tags.iter().any(|t| t == "tier1")
    {
        all_tags.push("tier1".to_string());
    }
    if !all_tags.iter().any(|t| t == "daily") {
        all_tags.push("daily".to_string());
    }
    let val = serde_json::json!({
        "resource_type": "model",
        "package_name": "nordic_bank",
        "name": spec.name,
        "database": "dwh_nordic",
        "schema": spec.schema,
        "group": domain,
        "access": access,
        "meta": { "owner": owner },
        "fqn": fqn,
        "config": { "materialized": spec.materialized, "access": access, "group": domain },
        "tags": all_tags,
        "columns": col_map(spec.cols),
        "raw_code": spec.raw_code,
        "depends_on": { "nodes": spec.deps }
    });
    (uid, val)
}

fn build_nordic_bank_dbt_manifest() -> String {
    let mut sources = serde_json::Map::new();
    let mut nodes = serde_json::Map::new();
    let mut semantic_models = serde_json::Map::new();
    let mut metrics = serde_json::Map::new();
    let mut exposures = serde_json::Map::new();

    // 36 Sources across 6 source systems and 6 domains -> 36 1:1 Staging views
    let source_specs: &[SourceSpec<'_>] = &[
        ("core_bank", "account_balances", "liquidity", &[("account_id", "STRING"), ("customer_id", "STRING"), ("year_month", "STRING"), ("balance_nok", "NUMERIC"), ("currency_code", "STRING")]),
        ("core_bank", "deposit_accounts", "liquidity", &[("account_id", "STRING"), ("customer_id", "STRING"), ("product_code", "STRING"), ("opened_date", "DATE")]),
        ("core_bank", "gl_ledger_entries", "liquidity", &[("entry_id", "STRING"), ("account_id", "STRING"), ("year_month", "STRING"), ("posted_nok", "NUMERIC")]),
        ("core_bank", "intraday_cashflows", "liquidity", &[("flow_id", "STRING"), ("account_id", "STRING"), ("value_ts", "TIMESTAMP"), ("inflow_nok", "NUMERIC")]),
        ("core_bank", "nostro_positions", "liquidity", &[("nostro_id", "STRING"), ("currency_code", "STRING"), ("closing_nok", "NUMERIC"), ("as_of_date", "DATE")]),
        ("core_bank", "facility_limits", "liquidity", &[("facility_id", "STRING"), ("customer_id", "STRING"), ("limit_nok", "NUMERIC"), ("expiry_date", "DATE")]),
        ("crm_nordic", "customer_demographics", "customers", &[("customer_id", "STRING"), ("aldersgruppe", "STRING"), ("kommune_code", "STRING"), ("lonnsniva", "STRING"), ("gjeldsgrad", "NUMERIC")]),
        ("crm_nordic", "household_segments", "customers", &[("household_id", "STRING"), ("customer_id", "STRING"), ("segment_code", "STRING"), ("tier_name", "STRING")]),
        ("crm_nordic", "income_tiers", "customers", &[("customer_id", "STRING"), ("annual_income_nok", "NUMERIC"), ("verified_year", "INT")]),
        ("crm_nordic", "advisor_assignments", "customers", &[("assignment_id", "STRING"), ("customer_id", "STRING"), ("advisor_id", "STRING"), ("branch_code", "STRING")]),
        ("crm_nordic", "kyc_profiles", "customers", &[("customer_id", "STRING"), ("risk_class", "STRING"), ("review_date", "DATE")]),
        ("crm_nordic", "geo_municipalities", "customers", &[("kommune_code", "STRING"), ("kommune_name", "STRING"), ("fylke_name", "STRING")]),
        ("bureau_credit", "loan_contracts", "lending", &[("loan_id", "STRING"), ("customer_id", "STRING"), ("product_code", "STRING"), ("principal_nok", "NUMERIC")]),
        ("bureau_credit", "collateral_valuations", "lending", &[("collateral_id", "STRING"), ("loan_id", "STRING"), ("appraised_nok", "NUMERIC"), ("valuation_date", "DATE")]),
        ("bureau_credit", "repayment_schedules", "lending", &[("schedule_id", "STRING"), ("loan_id", "STRING"), ("due_date", "DATE"), ("installment_nok", "NUMERIC")]),
        ("bureau_credit", "credit_scores", "lending", &[("score_id", "STRING"), ("customer_id", "STRING"), ("pd_score", "NUMERIC"), ("scored_at", "TIMESTAMP")]),
        ("bureau_credit", "arrears_events", "lending", &[("event_id", "STRING"), ("loan_id", "STRING"), ("days_past_due", "INT"), ("overdue_nok", "NUMERIC")]),
        ("bureau_credit", "guarantor_links", "lending", &[("loan_id", "STRING"), ("customer_id", "STRING"), ("guarantee_pct", "NUMERIC")]),
        ("swift_payments", "wire_transfers", "payments", &[("payment_id", "STRING"), ("account_id", "STRING"), ("currency_code", "STRING"), ("amount_nok", "NUMERIC")]),
        ("swift_payments", "sepa_batches", "payments", &[("batch_id", "STRING"), ("payment_id", "STRING"), ("settled_at", "TIMESTAMP"), ("tx_count", "INT")]),
        ("swift_payments", "instant_payments", "payments", &[("tx_id", "STRING"), ("account_id", "STRING"), ("amount_nok", "NUMERIC"), ("latency_ms", "INT")]),
        ("swift_payments", "fx_settlements", "payments", &[("settlement_id", "STRING"), ("currency_code", "STRING"), ("notional_nok", "NUMERIC"), ("trade_date", "DATE")]),
        ("swift_payments", "correspondent_banks", "payments", &[("bic_code", "STRING"), ("bank_name", "STRING"), ("country_code", "STRING")]),
        ("swift_payments", "payment_reversals", "payments", &[("reversal_id", "STRING"), ("payment_id", "STRING"), ("reason_code", "STRING"), ("reversed_nok", "NUMERIC")]),
        ("market_data", "yield_curves", "treasury", &[("curve_id", "STRING"), ("tenor_months", "INT"), ("zero_rate_bps", "NUMERIC"), ("curve_date", "DATE")]),
        ("market_data", "bond_positions", "treasury", &[("isin", "STRING"), ("desk_id", "STRING"), ("market_val_nok", "NUMERIC"), ("hqla_level", "STRING")]),
        ("market_data", "repo_trades", "treasury", &[("trade_id", "STRING"), ("isin", "STRING"), ("counterparty_id", "STRING"), ("cash_nok", "NUMERIC")]),
        ("market_data", "swap_contracts", "treasury", &[("swap_id", "STRING"), ("curve_id", "STRING"), ("mtm_nok", "NUMERIC"), ("maturity_date", "DATE")]),
        ("market_data", "liquidity_buffers", "treasury", &[("buffer_id", "STRING"), ("isin", "STRING"), ("hqla_buffer_nok", "NUMERIC"), ("as_of_date", "DATE")]),
        ("market_data", "central_bank_ops", "treasury", &[("op_id", "STRING"), ("facility_type", "STRING"), ("allotted_nok", "NUMERIC"), ("op_date", "DATE")]),
        ("card_network", "card_authorizations", "regulatory", &[("auth_id", "STRING"), ("customer_id", "STRING"), ("merchant_cat", "STRING"), ("amount_nok", "NUMERIC")]),
        ("card_network", "chargeback_claims", "regulatory", &[("claim_id", "STRING"), ("auth_id", "STRING"), ("disputed_nok", "NUMERIC"), ("status", "STRING")]),
        ("card_network", "aml_alerts", "regulatory", &[("alert_id", "STRING"), ("customer_id", "STRING"), ("severity", "STRING"), ("triggered_at", "TIMESTAMP")]),
        ("card_network", "sanctions_hits", "regulatory", &[("hit_id", "STRING"), ("alert_id", "STRING"), ("list_name", "STRING"), ("match_score", "NUMERIC")]),
        ("card_network", "fraud_signals", "regulatory", &[("signal_id", "STRING"), ("auth_id", "STRING"), ("risk_score", "NUMERIC"), ("blocked_flag", "BOOLEAN")]),
        ("card_network", "basel_exposures", "regulatory", &[("exposure_id", "STRING"), ("loan_id", "STRING"), ("asset_class", "STRING"), ("ead_nok", "NUMERIC")]),
    ];

    for (sys, tbl, domain, cols) in source_specs {
        let suid = format!("source.nordic_bank.{sys}.{tbl}");
        let mut src_tags = vec![*domain, "source", "daily"];
        if *domain == "customers" {
            src_tags.push("pii");
        }
        if *domain == "regulatory" || *domain == "liquidity" {
            src_tags.push("regulatory");
        }
        sources.insert(
            suid.clone(),
            serde_json::json!({
                "resource_type": "source",
                "package_name": "nordic_bank",
                "source_name": sys,
                "name": tbl,
                "database": "raw_nordic",
                "schema": sys,
                "group": domain,
                "access": "public",
                "meta": { "owner": domain_owner(domain) },
                "tags": src_tags,
                "columns": col_map(cols),
            }),
        );
        let stg_name = format!("stg_{tbl}");
        let proj = cols
            .iter()
            .map(|(c, _)| *c)
            .collect::<Vec<_>>()
            .join(", ");
        let raw_code = format!("SELECT {proj}\nFROM {{{{ source('{sys}', '{tbl}') }}}}");
        let (muid, mval) = manifest_model(ManifestModelSpec {
            name: &stg_name,
            schema: "staging",
            fqn_parts: &["staging", domain],
            materialized: "view",
            deps: &[&suid],
            raw_code: &raw_code,
            cols,
            tags: &[domain, "staging"],
        });
        nodes.insert(muid, mval);
    }

    // 4 Seeds
    let seed_specs: &[(&str, &str, &[ColSpec<'_>])] = &[
        ("seed_fylke_kommune", "liquidity", &[("kommune_code", "STRING"), ("kommune", "STRING"), ("fylke", "STRING"), ("region", "STRING")]),
        ("seed_product_mapping", "lending", &[("product_code", "STRING"), ("product_group", "STRING"), ("risk_bucket", "STRING")]),
        ("seed_fx_rates", "payments", &[("currency_code", "STRING"), ("rate_to_nok", "NUMERIC"), ("effective_date", "DATE")]),
        ("seed_risk_weights", "regulatory", &[("asset_class", "STRING"), ("risk_weight_pct", "NUMERIC"), ("basel_tier", "STRING")]),
    ];
    for (sname, domain, cols) in seed_specs {
        let uid = format!("seed.nordic_bank.{sname}");
        nodes.insert(
            uid,
            serde_json::json!({
                "resource_type": "seed",
                "package_name": "nordic_bank",
                "name": sname,
                "database": "dwh_nordic",
                "schema": "seeds",
                "group": domain,
                "access": "public",
                "meta": { "owner": domain_owner(domain) },
                "tags": [domain, "seed", "static"],
                "fqn": ["nordic_bank", "seeds", sname],
                "columns": col_map(cols),
                "depends_on": { "nodes": [] }
            }),
        );
    }

    // Helper for concise downstream model registration
    let mut add_m = |name: &str,
                     schema: &str,
                     fqn: &[&str],
                     mat: &str,
                     dep_ids: &[String],
                     sql: &str,
                     cols: &[ColSpec<'_>],
                     tags: &[&str]| {
        let dep_refs: Vec<&str> = dep_ids.iter().map(String::as_str).collect();
        let (uid, val) = manifest_model(ManifestModelSpec {
            name,
            schema,
            fqn_parts: fqn,
            materialized: mat,
            deps: &dep_refs,
            raw_code: sql,
            cols,
            tags,
        });
        nodes.insert(uid, val);
    };

    // 32 Raw Vault models (6 Hubs + 6 Links + 19 Satellites + rv_likviditet_seg_aggr)
    let rv_models: &[MatModelRow<'_>] = &[
        ("hub_account", "liquidity", "table", &["model.nordic_bank.stg_deposit_accounts", "model.nordic_bank.stg_account_balances"],
         "SELECT d.account_id, d.customer_id, d.product_code FROM {{ ref('stg_deposit_accounts') }} d JOIN {{ ref('stg_account_balances') }} b ON d.account_id = b.account_id",
         &[("account_id", "STRING"), ("customer_id", "STRING"), ("product_code", "STRING")]),
        ("hub_customer", "customers", "table", &["model.nordic_bank.stg_customer_demographics", "model.nordic_bank.stg_kyc_profiles"],
         "SELECT c.customer_id, k.risk_class FROM {{ ref('stg_customer_demographics') }} c JOIN {{ ref('stg_kyc_profiles') }} k ON c.customer_id = k.customer_id",
         &[("customer_id", "STRING"), ("risk_class", "STRING")]),
        ("hub_loan", "lending", "table", &["model.nordic_bank.stg_loan_contracts", "model.nordic_bank.stg_collateral_valuations"],
         "SELECT l.loan_id, l.customer_id, l.product_code, c.appraised_nok FROM {{ ref('stg_loan_contracts') }} l JOIN {{ ref('stg_collateral_valuations') }} c ON l.loan_id = c.loan_id",
         &[("loan_id", "STRING"), ("customer_id", "STRING"), ("product_code", "STRING"), ("appraised_nok", "NUMERIC")]),
        ("hub_payment", "payments", "table", &["model.nordic_bank.stg_wire_transfers", "model.nordic_bank.stg_instant_payments"],
         "SELECT w.payment_id, w.account_id, w.amount_nok FROM {{ ref('stg_wire_transfers') }} w LEFT JOIN {{ ref('stg_instant_payments') }} i ON w.account_id = i.account_id",
         &[("payment_id", "STRING"), ("account_id", "STRING"), ("amount_nok", "NUMERIC")]),
        ("hub_security", "treasury", "table", &["model.nordic_bank.stg_bond_positions", "model.nordic_bank.stg_repo_trades"],
         "SELECT b.isin, b.desk_id, r.trade_id FROM {{ ref('stg_bond_positions') }} b LEFT JOIN {{ ref('stg_repo_trades') }} r ON b.isin = r.isin",
         &[("isin", "STRING"), ("desk_id", "STRING"), ("trade_id", "STRING")]),
        ("hub_alert", "regulatory", "table", &["model.nordic_bank.stg_aml_alerts", "model.nordic_bank.stg_fraud_signals"],
         "SELECT a.alert_id, a.customer_id, a.severity FROM {{ ref('stg_aml_alerts') }} a LEFT JOIN {{ ref('stg_fraud_signals') }} f ON a.alert_id = f.signal_id",
         &[("alert_id", "STRING"), ("customer_id", "STRING"), ("severity", "STRING")]),
        ("lnk_customer_account", "customers", "table", &["model.nordic_bank.hub_customer", "model.nordic_bank.hub_account"],
         "SELECT c.customer_id, a.account_id FROM {{ ref('hub_customer') }} c JOIN {{ ref('hub_account') }} a ON c.customer_id = a.customer_id",
         &[("customer_id", "STRING"), ("account_id", "STRING")]),
        ("lnk_customer_loan", "lending", "table", &["model.nordic_bank.hub_customer", "model.nordic_bank.hub_loan", "model.nordic_bank.stg_guarantor_links"],
         "SELECT l.loan_id, c.customer_id, g.guarantee_pct FROM {{ ref('hub_loan') }} l JOIN {{ ref('hub_customer') }} c ON l.customer_id = c.customer_id LEFT JOIN {{ ref('stg_guarantor_links') }} g ON l.loan_id = g.loan_id",
         &[("loan_id", "STRING"), ("customer_id", "STRING"), ("guarantee_pct", "NUMERIC")]),
        ("lnk_account_payment", "payments", "table", &["model.nordic_bank.hub_account", "model.nordic_bank.hub_payment"],
         "SELECT a.account_id, p.payment_id, p.amount_nok FROM {{ ref('hub_account') }} a JOIN {{ ref('hub_payment') }} p ON a.account_id = p.account_id",
         &[("account_id", "STRING"), ("payment_id", "STRING"), ("amount_nok", "NUMERIC")]),
        ("lnk_treasury_facility", "treasury", "table", &["model.nordic_bank.hub_security", "model.nordic_bank.hub_account", "model.nordic_bank.stg_facility_limits"],
         "SELECT s.isin, a.account_id, f.limit_nok FROM {{ ref('hub_security') }} s JOIN {{ ref('hub_account') }} a ON s.desk_id = a.product_code LEFT JOIN {{ ref('stg_facility_limits') }} f ON a.customer_id = f.customer_id",
         &[("isin", "STRING"), ("account_id", "STRING"), ("limit_nok", "NUMERIC")]),
        ("lnk_customer_card_alert", "regulatory", "table", &["model.nordic_bank.hub_customer", "model.nordic_bank.hub_alert", "model.nordic_bank.stg_card_authorizations"],
         "SELECT al.alert_id, c.customer_id, ca.amount_nok FROM {{ ref('hub_alert') }} al JOIN {{ ref('hub_customer') }} c ON al.customer_id = c.customer_id JOIN {{ ref('stg_card_authorizations') }} ca ON c.customer_id = ca.customer_id",
         &[("alert_id", "STRING"), ("customer_id", "STRING"), ("amount_nok", "NUMERIC")]),
        ("lnk_collateral_exposure", "regulatory", "table", &["model.nordic_bank.hub_loan", "model.nordic_bank.hub_security", "model.nordic_bank.stg_basel_exposures"],
         "SELECT e.exposure_id, l.loan_id, e.asset_class, e.ead_nok FROM {{ ref('stg_basel_exposures') }} e JOIN {{ ref('hub_loan') }} l ON e.loan_id = l.loan_id LEFT JOIN {{ ref('hub_security') }} s ON e.asset_class = s.desk_id",
         &[("exposure_id", "STRING"), ("loan_id", "STRING"), ("asset_class", "STRING"), ("ead_nok", "NUMERIC")]),
        ("sat_account_balances", "liquidity", "incremental", &["model.nordic_bank.hub_account", "model.nordic_bank.stg_account_balances"],
         "SELECT h.account_id, s.year_month, s.balance_nok, s.currency_code FROM {{ ref('hub_account') }} h JOIN {{ ref('stg_account_balances') }} s ON h.account_id = s.account_id",
         &[("account_id", "STRING"), ("year_month", "STRING"), ("balance_nok", "NUMERIC"), ("currency_code", "STRING")]),
        ("sat_gl_ledger", "liquidity", "incremental", &["model.nordic_bank.stg_gl_ledger_entries"],
         "SELECT entry_id, account_id, year_month, posted_nok FROM {{ ref('stg_gl_ledger_entries') }}",
         &[("entry_id", "STRING"), ("account_id", "STRING"), ("year_month", "STRING"), ("posted_nok", "NUMERIC")]),
        ("sat_intraday_cashflows", "liquidity", "incremental", &["model.nordic_bank.stg_intraday_cashflows"],
         "SELECT flow_id, account_id, value_ts, inflow_nok FROM {{ ref('stg_intraday_cashflows') }}",
         &[("flow_id", "STRING"), ("account_id", "STRING"), ("value_ts", "TIMESTAMP"), ("inflow_nok", "NUMERIC")]),
        ("sat_nostro_positions", "liquidity", "incremental", &["model.nordic_bank.stg_nostro_positions"],
         "SELECT nostro_id, currency_code, closing_nok, as_of_date FROM {{ ref('stg_nostro_positions') }}",
         &[("nostro_id", "STRING"), ("currency_code", "STRING"), ("closing_nok", "NUMERIC"), ("as_of_date", "DATE")]),
        ("sat_customer_demographics", "customers", "incremental", &["model.nordic_bank.hub_customer", "model.nordic_bank.stg_customer_demographics"],
         "SELECT h.customer_id, d.aldersgruppe, d.kommune_code, d.lonnsniva, d.gjeldsgrad FROM {{ ref('hub_customer') }} h JOIN {{ ref('stg_customer_demographics') }} d ON h.customer_id = d.customer_id",
         &[("customer_id", "STRING"), ("aldersgruppe", "STRING"), ("kommune_code", "STRING"), ("lonnsniva", "STRING"), ("gjeldsgrad", "NUMERIC")]),
        ("sat_household_segments", "customers", "incremental", &["model.nordic_bank.stg_household_segments"],
         "SELECT household_id, customer_id, segment_code, tier_name FROM {{ ref('stg_household_segments') }}",
         &[("household_id", "STRING"), ("customer_id", "STRING"), ("segment_code", "STRING"), ("tier_name", "STRING")]),
        ("sat_income_tiers", "customers", "incremental", &["model.nordic_bank.stg_income_tiers"],
         "SELECT customer_id, annual_income_nok, verified_year FROM {{ ref('stg_income_tiers') }}",
         &[("customer_id", "STRING"), ("annual_income_nok", "NUMERIC"), ("verified_year", "INT")]),
        ("sat_advisor_assignments", "customers", "incremental", &["model.nordic_bank.stg_advisor_assignments", "model.nordic_bank.stg_geo_municipalities"],
         "SELECT a.assignment_id, a.customer_id, a.advisor_id, g.fylke_name FROM {{ ref('stg_advisor_assignments') }} a LEFT JOIN {{ ref('stg_geo_municipalities') }} g ON a.branch_code = g.kommune_code",
         &[("assignment_id", "STRING"), ("customer_id", "STRING"), ("advisor_id", "STRING"), ("fylke_name", "STRING")]),
        ("sat_loan_terms", "lending", "incremental", &["model.nordic_bank.hub_loan", "model.nordic_bank.stg_loan_contracts"],
         "SELECT h.loan_id, l.principal_nok, l.product_code FROM {{ ref('hub_loan') }} h JOIN {{ ref('stg_loan_contracts') }} l ON h.loan_id = l.loan_id",
         &[("loan_id", "STRING"), ("principal_nok", "NUMERIC"), ("product_code", "STRING")]),
        ("sat_repayment_status", "lending", "incremental", &["model.nordic_bank.stg_repayment_schedules"],
         "SELECT schedule_id, loan_id, due_date, installment_nok FROM {{ ref('stg_repayment_schedules') }}",
         &[("schedule_id", "STRING"), ("loan_id", "STRING"), ("due_date", "DATE"), ("installment_nok", "NUMERIC")]),
        ("sat_credit_scores", "lending", "incremental", &["model.nordic_bank.stg_credit_scores"],
         "SELECT score_id, customer_id, pd_score, scored_at FROM {{ ref('stg_credit_scores') }}",
         &[("score_id", "STRING"), ("customer_id", "STRING"), ("pd_score", "NUMERIC"), ("scored_at", "TIMESTAMP")]),
        ("sat_arrears", "lending", "incremental", &["model.nordic_bank.stg_arrears_events"],
         "SELECT event_id, loan_id, days_past_due, overdue_nok FROM {{ ref('stg_arrears_events') }}",
         &[("event_id", "STRING"), ("loan_id", "STRING"), ("days_past_due", "INT"), ("overdue_nok", "NUMERIC")]),
        ("sat_sepa_batches", "payments", "incremental", &["model.nordic_bank.stg_sepa_batches"],
         "SELECT batch_id, payment_id, settled_at, tx_count FROM {{ ref('stg_sepa_batches') }}",
         &[("batch_id", "STRING"), ("payment_id", "STRING"), ("settled_at", "TIMESTAMP"), ("tx_count", "INT")]),
        ("sat_fx_settlements", "payments", "incremental", &["model.nordic_bank.stg_fx_settlements"],
         "SELECT settlement_id, currency_code, notional_nok, trade_date FROM {{ ref('stg_fx_settlements') }}",
         &[("settlement_id", "STRING"), ("currency_code", "STRING"), ("notional_nok", "NUMERIC"), ("trade_date", "DATE")]),
        ("sat_payment_reversals", "payments", "incremental", &["model.nordic_bank.stg_payment_reversals", "model.nordic_bank.stg_chargeback_claims"],
         "SELECT r.reversal_id, r.payment_id, r.reversed_nok, c.disputed_nok FROM {{ ref('stg_payment_reversals') }} r LEFT JOIN {{ ref('stg_chargeback_claims') }} c ON r.payment_id = c.claim_id",
         &[("reversal_id", "STRING"), ("payment_id", "STRING"), ("reversed_nok", "NUMERIC"), ("disputed_nok", "NUMERIC")]),
        ("sat_yield_curves", "treasury", "incremental", &["model.nordic_bank.stg_yield_curves"],
         "SELECT curve_id, tenor_months, zero_rate_bps, curve_date FROM {{ ref('stg_yield_curves') }}",
         &[("curve_id", "STRING"), ("tenor_months", "INT"), ("zero_rate_bps", "NUMERIC"), ("curve_date", "DATE")]),
        ("sat_swap_mtm", "treasury", "incremental", &["model.nordic_bank.stg_swap_contracts"],
         "SELECT swap_id, curve_id, mtm_nok, maturity_date FROM {{ ref('stg_swap_contracts') }}",
         &[("swap_id", "STRING"), ("curve_id", "STRING"), ("mtm_nok", "NUMERIC"), ("maturity_date", "DATE")]),
        ("sat_liquidity_buffers", "treasury", "incremental", &["model.nordic_bank.stg_liquidity_buffers", "model.nordic_bank.stg_central_bank_ops"],
         "SELECT b.buffer_id, b.isin, b.hqla_buffer_nok, c.allotted_nok FROM {{ ref('stg_liquidity_buffers') }} b LEFT JOIN {{ ref('stg_central_bank_ops') }} c ON b.buffer_id = c.op_id",
         &[("buffer_id", "STRING"), ("isin", "STRING"), ("hqla_buffer_nok", "NUMERIC"), ("allotted_nok", "NUMERIC")]),
        ("sat_sanctions_hits", "regulatory", "incremental", &["model.nordic_bank.stg_sanctions_hits"],
         "SELECT hit_id, alert_id, list_name, match_score FROM {{ ref('stg_sanctions_hits') }}",
         &[("hit_id", "STRING"), ("alert_id", "STRING"), ("list_name", "STRING"), ("match_score", "NUMERIC")]),
        // Featured model requested by user: rv_likviditet_seg_aggr
        ("rv_likviditet_seg_aggr", "liquidity", "table", &["model.nordic_bank.stg_account_balances", "model.nordic_bank.stg_customer_demographics", "seed.nordic_bank.seed_fylke_kommune"],
         "SELECT b.year_month AS year_month, c.aldersgruppe AS aldersgruppe, fk.fylke AS fylke, fk.kommune AS kommune, c.lonnsniva AS lonnsniva, c.gjeldsgrad AS gjeldsgrad, COUNT(DISTINCT b.customer_id) AS antall_kunder_totalt, SUM(b.balance_nok) AS total_balance_nok, AVG(b.balance_nok) AS avg_liquidity_ratio FROM {{ ref('stg_account_balances') }} b JOIN {{ ref('stg_customer_demographics') }} c ON b.customer_id = c.customer_id LEFT JOIN {{ ref('seed_fylke_kommune') }} fk ON c.kommune_code = fk.kommune_code GROUP BY b.year_month, c.aldersgruppe, fk.fylke, fk.kommune, c.lonnsniva, c.gjeldsgrad",
         &[("year_month", "STRING"), ("aldersgruppe", "STRING"), ("fylke", "STRING"), ("kommune", "STRING"), ("lonnsniva", "STRING"), ("gjeldsgrad", "NUMERIC"), ("antall_kunder_totalt", "BIGINT"), ("total_balance_nok", "NUMERIC"), ("avg_liquidity_ratio", "NUMERIC")]),
    ];

    for (name, domain, mat, deps, sql, cols) in rv_models {
        let dep_vec: Vec<String> = deps.iter().map(|s| (*s).to_string()).collect();
        add_m(
            name,
            "raw_vault",
            &["raw_vault", domain],
            mat,
            &dep_vec,
            sql,
            cols,
            &[domain, "raw_vault", "data_vault"],
        );
    }

    // 14 Business Vault models
    let bv_models: &[MatModelRow<'_>] = &[
        ("bv_liquidity_coverage", "liquidity", "incremental", &["model.nordic_bank.rv_likviditet_seg_aggr", "model.nordic_bank.sat_liquidity_buffers"],
         "SELECT r.year_month, r.fylke, SUM(r.total_balance_nok) AS total_balance_nok, SUM(s.hqla_buffer_nok) AS hqla_buffer_nok, SUM(s.hqla_buffer_nok) / NULLIF(SUM(r.total_balance_nok), 0) AS lcr_ratio FROM {{ ref('rv_likviditet_seg_aggr') }} r LEFT JOIN {{ ref('sat_liquidity_buffers') }} s ON r.fylke = s.isin GROUP BY r.year_month, r.fylke",
         &[("year_month", "STRING"), ("fylke", "STRING"), ("total_balance_nok", "NUMERIC"), ("hqla_buffer_nok", "NUMERIC"), ("lcr_ratio", "NUMERIC")]),
        ("pit_customer_balance", "liquidity", "table", &["model.nordic_bank.hub_customer", "model.nordic_bank.sat_account_balances"],
         "SELECT c.customer_id, b.year_month, SUM(b.balance_nok) AS total_nok FROM {{ ref('hub_customer') }} c JOIN {{ ref('sat_account_balances') }} b ON c.customer_id = b.account_id GROUP BY c.customer_id, b.year_month",
         &[("customer_id", "STRING"), ("year_month", "STRING"), ("total_nok", "NUMERIC")]),
        ("bv_intraday_netting", "liquidity", "incremental", &["model.nordic_bank.sat_intraday_cashflows", "model.nordic_bank.sat_nostro_positions"],
         "SELECT i.account_id, i.inflow_nok + COALESCE(n.closing_nok, 0) AS net_position_nok FROM {{ ref('sat_intraday_cashflows') }} i LEFT JOIN {{ ref('sat_nostro_positions') }} n ON i.flow_id = n.nostro_id",
         &[("account_id", "STRING"), ("net_position_nok", "NUMERIC")]),
        ("pit_customer_profile", "customers", "table", &["model.nordic_bank.hub_customer", "model.nordic_bank.sat_customer_demographics", "model.nordic_bank.sat_household_segments"],
         "SELECT h.customer_id, d.aldersgruppe, d.gjeldsgrad, s.segment_code FROM {{ ref('hub_customer') }} h JOIN {{ ref('sat_customer_demographics') }} d ON h.customer_id = d.customer_id LEFT JOIN {{ ref('sat_household_segments') }} s ON h.customer_id = s.customer_id",
         &[("customer_id", "STRING"), ("aldersgruppe", "STRING"), ("gjeldsgrad", "NUMERIC"), ("segment_code", "STRING")]),
        ("brg_household_accounts", "customers", "table", &["model.nordic_bank.lnk_customer_account", "model.nordic_bank.sat_income_tiers"],
         "SELECT l.customer_id, l.account_id, i.annual_income_nok FROM {{ ref('lnk_customer_account') }} l LEFT JOIN {{ ref('sat_income_tiers') }} i ON l.customer_id = i.customer_id",
         &[("customer_id", "STRING"), ("account_id", "STRING"), ("annual_income_nok", "NUMERIC")]),
        ("bv_loan_loss_reserve", "lending", "incremental", &["model.nordic_bank.lnk_customer_loan", "model.nordic_bank.sat_credit_scores", "model.nordic_bank.sat_arrears"],
         "SELECT l.loan_id, l.customer_id, s.pd_score, a.overdue_nok FROM {{ ref('lnk_customer_loan') }} l JOIN {{ ref('sat_credit_scores') }} s ON l.customer_id = s.customer_id LEFT JOIN {{ ref('sat_arrears') }} a ON l.loan_id = a.loan_id",
         &[("loan_id", "STRING"), ("customer_id", "STRING"), ("pd_score", "NUMERIC"), ("overdue_nok", "NUMERIC")]),
        ("pit_loan_collateral", "lending", "table", &["model.nordic_bank.hub_loan", "model.nordic_bank.lnk_collateral_exposure", "model.nordic_bank.sat_loan_terms"],
         "SELECT l.loan_id, t.principal_nok, l.appraised_nok, e.ead_nok FROM {{ ref('hub_loan') }} l JOIN {{ ref('sat_loan_terms') }} t ON l.loan_id = t.loan_id LEFT JOIN {{ ref('lnk_collateral_exposure') }} e ON l.loan_id = e.loan_id",
         &[("loan_id", "STRING"), ("principal_nok", "NUMERIC"), ("appraised_nok", "NUMERIC"), ("ead_nok", "NUMERIC")]),
        ("bv_payment_velocity", "payments", "incremental", &["model.nordic_bank.lnk_account_payment", "model.nordic_bank.sat_sepa_batches", "model.nordic_bank.sat_payment_reversals"],
         "SELECT p.payment_id, p.amount_nok, b.tx_count, r.reversed_nok FROM {{ ref('lnk_account_payment') }} p LEFT JOIN {{ ref('sat_sepa_batches') }} b ON p.payment_id = b.payment_id LEFT JOIN {{ ref('sat_payment_reversals') }} r ON p.payment_id = r.payment_id",
         &[("payment_id", "STRING"), ("amount_nok", "NUMERIC"), ("tx_count", "INT"), ("reversed_nok", "NUMERIC")]),
        ("bv_fx_hedged_flows", "payments", "table", &["model.nordic_bank.sat_fx_settlements", "seed.nordic_bank.seed_fx_rates"],
         "SELECT s.settlement_id, s.currency_code, s.notional_nok * r.rate_to_nok AS hedged_nok FROM {{ ref('sat_fx_settlements') }} s JOIN {{ ref('seed_fx_rates') }} r ON s.currency_code = r.currency_code",
         &[("settlement_id", "STRING"), ("currency_code", "STRING"), ("hedged_nok", "NUMERIC")]),
        ("bv_alm_duration_gap", "treasury", "table", &["model.nordic_bank.lnk_treasury_facility", "model.nordic_bank.sat_yield_curves", "model.nordic_bank.sat_swap_mtm"],
         "SELECT f.isin, y.zero_rate_bps, s.mtm_nok, f.limit_nok FROM {{ ref('lnk_treasury_facility') }} f LEFT JOIN {{ ref('sat_swap_mtm') }} s ON f.isin = s.swap_id LEFT JOIN {{ ref('sat_yield_curves') }} y ON s.curve_id = y.curve_id",
         &[("isin", "STRING"), ("zero_rate_bps", "NUMERIC"), ("mtm_nok", "NUMERIC"), ("limit_nok", "NUMERIC")]),
        ("pit_treasury_positions", "treasury", "table", &["model.nordic_bank.hub_security", "model.nordic_bank.sat_liquidity_buffers"],
         "SELECT s.isin, s.desk_id, b.hqla_buffer_nok FROM {{ ref('hub_security') }} s LEFT JOIN {{ ref('sat_liquidity_buffers') }} b ON s.isin = b.isin",
         &[("isin", "STRING"), ("desk_id", "STRING"), ("hqla_buffer_nok", "NUMERIC")]),
        ("bv_aml_risk_scoring", "regulatory", "incremental", &["model.nordic_bank.lnk_customer_card_alert", "model.nordic_bank.sat_sanctions_hits"],
         "SELECT l.alert_id, l.customer_id, l.amount_nok, h.match_score FROM {{ ref('lnk_customer_card_alert') }} l LEFT JOIN {{ ref('sat_sanctions_hits') }} h ON l.alert_id = h.alert_id",
         &[("alert_id", "STRING"), ("customer_id", "STRING"), ("amount_nok", "NUMERIC"), ("match_score", "NUMERIC")]),
        ("bv_rwa_capital_calc", "regulatory", "table", &["model.nordic_bank.lnk_collateral_exposure", "seed.nordic_bank.seed_risk_weights"],
         "SELECT e.exposure_id, e.loan_id, e.ead_nok * w.risk_weight_pct AS rwa_nok FROM {{ ref('lnk_collateral_exposure') }} e JOIN {{ ref('seed_risk_weights') }} w ON e.asset_class = w.asset_class",
         &[("exposure_id", "STRING"), ("loan_id", "STRING"), ("rwa_nok", "NUMERIC")]),
        ("brg_regulatory_scope", "regulatory", "table", &["model.nordic_bank.hub_customer", "model.nordic_bank.hub_loan", "model.nordic_bank.hub_alert"],
         "SELECT c.customer_id, l.loan_id, a.alert_id FROM {{ ref('hub_customer') }} c LEFT JOIN {{ ref('hub_loan') }} l ON c.customer_id = l.customer_id LEFT JOIN {{ ref('hub_alert') }} a ON c.customer_id = a.customer_id",
         &[("customer_id", "STRING"), ("loan_id", "STRING"), ("alert_id", "STRING")]),
    ];

    for (name, domain, mat, deps, sql, cols) in bv_models {
        let dep_vec: Vec<String> = deps.iter().map(|s| (*s).to_string()).collect();
        add_m(
            name,
            "business_vault",
            &["business_vault", domain],
            mat,
            &dep_vec,
            sql,
            cols,
            &[domain, "business_vault"],
        );
    }

    // 12 Intermediate models (6 ephemeral, 6 view)
    let int_models: &[MatModelRow<'_>] = &[
        ("int_liquidity_buckets", "liquidity", "ephemeral", &["model.nordic_bank.bv_liquidity_coverage", "model.nordic_bank.bv_intraday_netting"],
         "SELECT b.year_month, b.fylke, b.lcr_ratio, n.net_position_nok FROM {{ ref('bv_liquidity_coverage') }} b LEFT JOIN {{ ref('bv_intraday_netting') }} n ON b.fylke = n.account_id",
         &[("year_month", "STRING"), ("fylke", "STRING"), ("lcr_ratio", "NUMERIC"), ("net_position_nok", "NUMERIC")]),
        ("int_deposit_pricing", "liquidity", "view", &["model.nordic_bank.rv_likviditet_seg_aggr", "model.nordic_bank.pit_customer_balance"],
         "SELECT r.year_month, r.aldersgruppe, r.total_balance_nok, p.total_nok FROM {{ ref('rv_likviditet_seg_aggr') }} r LEFT JOIN {{ ref('pit_customer_balance') }} p ON r.year_month = p.year_month",
         &[("year_month", "STRING"), ("aldersgruppe", "STRING"), ("total_balance_nok", "NUMERIC"), ("total_nok", "NUMERIC")]),
        ("int_customer_risk_tier", "customers", "ephemeral", &["model.nordic_bank.pit_customer_profile", "model.nordic_bank.brg_household_accounts"],
         "SELECT p.customer_id, p.aldersgruppe, p.gjeldsgrad, a.annual_income_nok FROM {{ ref('pit_customer_profile') }} p LEFT JOIN {{ ref('brg_household_accounts') }} a ON p.customer_id = a.customer_id",
         &[("customer_id", "STRING"), ("aldersgruppe", "STRING"), ("gjeldsgrad", "NUMERIC"), ("annual_income_nok", "NUMERIC")]),
        ("int_advisor_book", "customers", "view", &["model.nordic_bank.sat_advisor_assignments", "model.nordic_bank.brg_household_accounts"],
         "SELECT s.advisor_id, s.fylke_name, COUNT(a.account_id) AS managed_accounts FROM {{ ref('sat_advisor_assignments') }} s JOIN {{ ref('brg_household_accounts') }} a ON s.customer_id = a.customer_id GROUP BY s.advisor_id, s.fylke_name",
         &[("advisor_id", "STRING"), ("fylke_name", "STRING"), ("managed_accounts", "BIGINT")]),
        ("int_loan_pd_lgd", "lending", "ephemeral", &["model.nordic_bank.bv_loan_loss_reserve", "model.nordic_bank.pit_loan_collateral"],
         "SELECT r.loan_id, r.customer_id, r.pd_score, c.principal_nok FROM {{ ref('bv_loan_loss_reserve') }} r JOIN {{ ref('pit_loan_collateral') }} c ON r.loan_id = c.loan_id",
         &[("loan_id", "STRING"), ("customer_id", "STRING"), ("pd_score", "NUMERIC"), ("principal_nok", "NUMERIC")]),
        ("int_mortgage_ltv", "lending", "view", &["model.nordic_bank.sat_loan_terms", "model.nordic_bank.pit_loan_collateral", "model.nordic_bank.sat_repayment_status"],
         "SELECT p.loan_id, p.principal_nok / NULLIF(p.appraised_nok, 0) AS ltv_ratio, r.installment_nok FROM {{ ref('pit_loan_collateral') }} p LEFT JOIN {{ ref('sat_repayment_status') }} r ON p.loan_id = r.loan_id",
         &[("loan_id", "STRING"), ("ltv_ratio", "NUMERIC"), ("installment_nok", "NUMERIC")]),
        ("int_payment_clearing", "payments", "ephemeral", &["model.nordic_bank.bv_payment_velocity", "model.nordic_bank.bv_fx_hedged_flows"],
         "SELECT p.payment_id, p.amount_nok, f.currency_code, f.hedged_nok FROM {{ ref('bv_payment_velocity') }} p LEFT JOIN {{ ref('bv_fx_hedged_flows') }} f ON p.payment_id = f.settlement_id",
         &[("payment_id", "STRING"), ("amount_nok", "NUMERIC"), ("currency_code", "STRING"), ("hedged_nok", "NUMERIC")]),
        ("int_correspondent_sla", "payments", "view", &["model.nordic_bank.stg_correspondent_banks", "model.nordic_bank.bv_payment_velocity"],
         "SELECT c.bic_code, c.country_code, p.tx_count FROM {{ ref('stg_correspondent_banks') }} c LEFT JOIN {{ ref('bv_payment_velocity') }} p ON c.bic_code = p.payment_id",
         &[("bic_code", "STRING"), ("country_code", "STRING"), ("tx_count", "INT")]),
        ("int_treasury_hedging", "treasury", "ephemeral", &["model.nordic_bank.bv_alm_duration_gap", "model.nordic_bank.pit_treasury_positions"],
         "SELECT d.isin, p.desk_id, d.mtm_nok, p.hqla_buffer_nok FROM {{ ref('bv_alm_duration_gap') }} d JOIN {{ ref('pit_treasury_positions') }} p ON d.isin = p.isin",
         &[("isin", "STRING"), ("desk_id", "STRING"), ("mtm_nok", "NUMERIC"), ("hqla_buffer_nok", "NUMERIC")]),
        ("int_repo_funding", "treasury", "view", &["model.nordic_bank.stg_repo_trades", "model.nordic_bank.sat_liquidity_buffers"],
         "SELECT r.trade_id, r.counterparty_id, r.cash_nok, b.hqla_buffer_nok FROM {{ ref('stg_repo_trades') }} r LEFT JOIN {{ ref('sat_liquidity_buffers') }} b ON r.isin = b.isin",
         &[("trade_id", "STRING"), ("counterparty_id", "STRING"), ("cash_nok", "NUMERIC"), ("hqla_buffer_nok", "NUMERIC")]),
        ("int_aml_case_queue", "regulatory", "ephemeral", &["model.nordic_bank.bv_aml_risk_scoring", "model.nordic_bank.sat_sanctions_hits"],
         "SELECT r.alert_id, r.customer_id, r.amount_nok, s.match_score FROM {{ ref('bv_aml_risk_scoring') }} r LEFT JOIN {{ ref('sat_sanctions_hits') }} s ON r.alert_id = s.alert_id",
         &[("alert_id", "STRING"), ("customer_id", "STRING"), ("amount_nok", "NUMERIC"), ("match_score", "NUMERIC")]),
        ("int_basel_capital_agg", "regulatory", "view", &["model.nordic_bank.bv_rwa_capital_calc", "model.nordic_bank.brg_regulatory_scope"],
         "SELECT s.customer_id, SUM(c.rwa_nok) AS total_rwa_nok FROM {{ ref('brg_regulatory_scope') }} s JOIN {{ ref('bv_rwa_capital_calc') }} c ON s.loan_id = c.loan_id GROUP BY s.customer_id",
         &[("customer_id", "STRING"), ("total_rwa_nok", "NUMERIC")]),
    ];

    for (name, domain, mat, deps, sql, cols) in int_models {
        let dep_vec: Vec<String> = deps.iter().map(|s| (*s).to_string()).collect();
        add_m(
            name,
            "intermediate",
            &["intermediate", domain],
            mat,
            &dep_vec,
            sql,
            cols,
            &[domain, "intermediate"],
        );
    }

    // 12 Dimension models
    let dim_models: &[SimpleModelRow<'_>] = &[
        ("dim_fylke_kommune", "liquidity", &["seed.nordic_bank.seed_fylke_kommune"],
         "SELECT kommune_code, kommune, fylke, region FROM {{ ref('seed_fylke_kommune') }}",
         &[("kommune_code", "STRING"), ("kommune", "STRING"), ("fylke", "STRING"), ("region", "STRING")]),
        ("dim_liquidity_product", "liquidity", &["seed.nordic_bank.seed_product_mapping", "model.nordic_bank.int_deposit_pricing"],
         "SELECT p.product_code, p.product_group, d.year_month FROM {{ ref('seed_product_mapping') }} p LEFT JOIN {{ ref('int_deposit_pricing') }} d ON p.product_code = d.aldersgruppe",
         &[("product_code", "STRING"), ("product_group", "STRING"), ("year_month", "STRING")]),
        ("dim_customer_segment", "customers", &["model.nordic_bank.int_customer_risk_tier"],
         "SELECT customer_id, aldersgruppe, gjeldsgrad, annual_income_nok FROM {{ ref('int_customer_risk_tier') }}",
         &[("customer_id", "STRING"), ("aldersgruppe", "STRING"), ("gjeldsgrad", "NUMERIC"), ("annual_income_nok", "NUMERIC")]),
        ("dim_advisor", "customers", &["model.nordic_bank.int_advisor_book"],
         "SELECT advisor_id, fylke_name, managed_accounts FROM {{ ref('int_advisor_book') }}",
         &[("advisor_id", "STRING"), ("fylke_name", "STRING"), ("managed_accounts", "BIGINT")]),
        ("dim_loan_product", "lending", &["seed.nordic_bank.seed_product_mapping", "model.nordic_bank.pit_loan_collateral"],
         "SELECT p.product_code, p.risk_bucket, l.loan_id FROM {{ ref('seed_product_mapping') }} p LEFT JOIN {{ ref('pit_loan_collateral') }} l ON p.product_code = l.loan_id",
         &[("product_code", "STRING"), ("risk_bucket", "STRING"), ("loan_id", "STRING")]),
        ("dim_collateral_type", "lending", &["model.nordic_bank.stg_collateral_valuations"],
         "SELECT collateral_id, loan_id, appraised_nok FROM {{ ref('stg_collateral_valuations') }}",
         &[("collateral_id", "STRING"), ("loan_id", "STRING"), ("appraised_nok", "NUMERIC")]),
        ("dim_payment_rail", "payments", &["model.nordic_bank.int_correspondent_sla"],
         "SELECT bic_code, country_code, tx_count FROM {{ ref('int_correspondent_sla') }}",
         &[("bic_code", "STRING"), ("country_code", "STRING"), ("tx_count", "INT")]),
        ("dim_currency", "payments", &["seed.nordic_bank.seed_fx_rates"],
         "SELECT currency_code, rate_to_nok, effective_date FROM {{ ref('seed_fx_rates') }}",
         &[("currency_code", "STRING"), ("rate_to_nok", "NUMERIC"), ("effective_date", "DATE")]),
        ("dim_treasury_desk", "treasury", &["model.nordic_bank.pit_treasury_positions"],
         "SELECT DISTINCT desk_id, isin FROM {{ ref('pit_treasury_positions') }}",
         &[("desk_id", "STRING"), ("isin", "STRING")]),
        ("dim_counterparty", "treasury", &["model.nordic_bank.int_repo_funding"],
         "SELECT DISTINCT counterparty_id, trade_id FROM {{ ref('int_repo_funding') }}",
         &[("counterparty_id", "STRING"), ("trade_id", "STRING")]),
        ("dim_risk_classification", "regulatory", &["seed.nordic_bank.seed_risk_weights"],
         "SELECT asset_class, risk_weight_pct, basel_tier FROM {{ ref('seed_risk_weights') }}",
         &[("asset_class", "STRING"), ("risk_weight_pct", "NUMERIC"), ("basel_tier", "STRING")]),
        ("dim_compliance_rule", "regulatory", &["model.nordic_bank.brg_regulatory_scope"],
         "SELECT alert_id, customer_id FROM {{ ref('brg_regulatory_scope') }}",
         &[("alert_id", "STRING"), ("customer_id", "STRING")]),
    ];

    for (name, domain, deps, sql, cols) in dim_models {
        let dep_vec: Vec<String> = deps.iter().map(|s| (*s).to_string()).collect();
        add_m(
            name,
            "dwh_dim",
            &["marts", domain],
            "table",
            &dep_vec,
            sql,
            cols,
            &[domain, "dimension"],
        );
    }

    // 12 Fact models
    let fct_models: &[SimpleModelRow<'_>] = &[
        ("fct_liquidity_daily", "liquidity", &["model.nordic_bank.rv_likviditet_seg_aggr", "model.nordic_bank.bv_liquidity_coverage", "model.nordic_bank.int_liquidity_buckets", "model.nordic_bank.dim_customer_segment"],
         "SELECT s.year_month, s.fylke, c.customer_id, s.total_balance_nok, b.lcr_ratio FROM {{ ref('rv_likviditet_seg_aggr') }} s JOIN {{ ref('bv_liquidity_coverage') }} b ON s.year_month = b.year_month AND s.fylke = b.fylke LEFT JOIN {{ ref('int_liquidity_buckets') }} i ON s.year_month = i.year_month LEFT JOIN {{ ref('dim_customer_segment') }} c ON s.aldersgruppe = c.aldersgruppe",
         &[("year_month", "STRING"), ("fylke", "STRING"), ("customer_id", "STRING"), ("total_balance_nok", "NUMERIC"), ("lcr_ratio", "NUMERIC")]),
        ("fct_gl_balance_sheet", "liquidity", &["model.nordic_bank.sat_gl_ledger", "model.nordic_bank.dim_liquidity_product"],
         "SELECT g.entry_id, g.year_month, p.product_code, g.posted_nok FROM {{ ref('sat_gl_ledger') }} g LEFT JOIN {{ ref('dim_liquidity_product') }} p ON g.year_month = p.year_month",
         &[("entry_id", "STRING"), ("year_month", "STRING"), ("product_code", "STRING"), ("posted_nok", "NUMERIC")]),
        ("fct_customer_profitability", "customers", &["model.nordic_bank.dim_customer_segment", "model.nordic_bank.dim_advisor", "model.nordic_bank.int_deposit_pricing"],
         "SELECT c.customer_id, a.advisor_id, d.total_balance_nok FROM {{ ref('dim_customer_segment') }} c LEFT JOIN {{ ref('dim_advisor') }} a ON c.customer_id = a.advisor_id LEFT JOIN {{ ref('int_deposit_pricing') }} d ON c.aldersgruppe = d.aldersgruppe",
         &[("customer_id", "STRING"), ("advisor_id", "STRING"), ("total_balance_nok", "NUMERIC")]),
        ("fct_household_net_worth", "customers", &["model.nordic_bank.brg_household_accounts", "model.nordic_bank.dim_fylke_kommune"],
         "SELECT h.customer_id, k.fylke, h.annual_income_nok FROM {{ ref('brg_household_accounts') }} h LEFT JOIN {{ ref('dim_fylke_kommune') }} k ON h.customer_id = k.kommune_code",
         &[("customer_id", "STRING"), ("fylke", "STRING"), ("annual_income_nok", "NUMERIC")]),
        ("fct_loan_portfolio", "lending", &["model.nordic_bank.int_loan_pd_lgd", "model.nordic_bank.dim_loan_product", "model.nordic_bank.dim_customer_segment"],
         "SELECT l.loan_id, c.customer_id, p.product_code, l.pd_score, l.principal_nok FROM {{ ref('int_loan_pd_lgd') }} l JOIN {{ ref('dim_customer_segment') }} c ON l.customer_id = c.customer_id LEFT JOIN {{ ref('dim_loan_product') }} p ON l.loan_id = p.loan_id",
         &[("loan_id", "STRING"), ("customer_id", "STRING"), ("product_code", "STRING"), ("pd_score", "NUMERIC"), ("principal_nok", "NUMERIC")]),
        ("fct_mortgage_delinquency", "lending", &["model.nordic_bank.int_mortgage_ltv", "model.nordic_bank.sat_arrears", "model.nordic_bank.dim_collateral_type"],
         "SELECT m.loan_id, m.ltv_ratio, a.days_past_due, c.appraised_nok FROM {{ ref('int_mortgage_ltv') }} m LEFT JOIN {{ ref('sat_arrears') }} a ON m.loan_id = a.loan_id LEFT JOIN {{ ref('dim_collateral_type') }} c ON m.loan_id = c.loan_id",
         &[("loan_id", "STRING"), ("ltv_ratio", "NUMERIC"), ("days_past_due", "INT"), ("appraised_nok", "NUMERIC")]),
        ("fct_payment_settlement", "payments", &["model.nordic_bank.int_payment_clearing", "model.nordic_bank.dim_payment_rail", "model.nordic_bank.dim_currency"],
         "SELECT p.payment_id, c.currency_code, r.bic_code, p.amount_nok, p.hedged_nok FROM {{ ref('int_payment_clearing') }} p LEFT JOIN {{ ref('dim_currency') }} c ON p.currency_code = c.currency_code LEFT JOIN {{ ref('dim_payment_rail') }} r ON p.payment_id = r.bic_code",
         &[("payment_id", "STRING"), ("currency_code", "STRING"), ("bic_code", "STRING"), ("amount_nok", "NUMERIC"), ("hedged_nok", "NUMERIC")]),
        ("fct_fx_exposure", "payments", &["model.nordic_bank.bv_fx_hedged_flows", "model.nordic_bank.dim_currency"],
         "SELECT f.settlement_id, c.currency_code, f.hedged_nok FROM {{ ref('bv_fx_hedged_flows') }} f JOIN {{ ref('dim_currency') }} c ON f.currency_code = c.currency_code",
         &[("settlement_id", "STRING"), ("currency_code", "STRING"), ("hedged_nok", "NUMERIC")]),
        ("fct_treasury_valuation", "treasury", &["model.nordic_bank.int_treasury_hedging", "model.nordic_bank.dim_treasury_desk", "model.nordic_bank.dim_counterparty"],
         "SELECT h.isin, d.desk_id, c.counterparty_id, h.mtm_nok FROM {{ ref('int_treasury_hedging') }} h JOIN {{ ref('dim_treasury_desk') }} d ON h.desk_id = d.desk_id LEFT JOIN {{ ref('dim_counterparty') }} c ON h.isin = c.trade_id",
         &[("isin", "STRING"), ("desk_id", "STRING"), ("counterparty_id", "STRING"), ("mtm_nok", "NUMERIC")]),
        ("fct_funding_liquidity", "treasury", &["model.nordic_bank.int_repo_funding", "model.nordic_bank.dim_counterparty"],
         "SELECT r.trade_id, c.counterparty_id, r.cash_nok, r.hqla_buffer_nok FROM {{ ref('int_repo_funding') }} r JOIN {{ ref('dim_counterparty') }} c ON r.counterparty_id = c.counterparty_id",
         &[("trade_id", "STRING"), ("counterparty_id", "STRING"), ("cash_nok", "NUMERIC"), ("hqla_buffer_nok", "NUMERIC")]),
        ("fct_aml_incidents", "regulatory", &["model.nordic_bank.int_aml_case_queue", "model.nordic_bank.dim_compliance_rule", "model.nordic_bank.dim_customer_segment"],
         "SELECT q.alert_id, c.customer_id, q.amount_nok, q.match_score FROM {{ ref('int_aml_case_queue') }} q JOIN {{ ref('dim_customer_segment') }} c ON q.customer_id = c.customer_id LEFT JOIN {{ ref('dim_compliance_rule') }} r ON q.alert_id = r.alert_id",
         &[("alert_id", "STRING"), ("customer_id", "STRING"), ("amount_nok", "NUMERIC"), ("match_score", "NUMERIC")]),
        ("fct_basel_capital", "regulatory", &["model.nordic_bank.int_basel_capital_agg", "model.nordic_bank.dim_risk_classification"],
         "SELECT a.customer_id, r.asset_class, a.total_rwa_nok FROM {{ ref('int_basel_capital_agg') }} a LEFT JOIN {{ ref('dim_risk_classification') }} r ON a.customer_id = r.asset_class",
         &[("customer_id", "STRING"), ("asset_class", "STRING"), ("total_rwa_nok", "NUMERIC")]),
    ];

    for (name, domain, deps, sql, cols) in fct_models {
        let dep_vec: Vec<String> = deps.iter().map(|s| (*s).to_string()).collect();
        add_m(
            name,
            "dwh_fct",
            &["marts", domain],
            "incremental",
            &dep_vec,
            sql,
            cols,
            &[domain, "fact"],
        );
    }

    // 8 Mart models
    let mart_models: &[MatModelRow<'_>] = &[
        ("mart_liquidity_executive", "liquidity", "materialized_view", &["model.nordic_bank.fct_liquidity_daily", "model.nordic_bank.dim_fylke_kommune"],
         "SELECT f.year_month, k.fylke, SUM(f.total_balance_nok) AS total_balance_nok, AVG(f.lcr_ratio) AS lcr_ratio FROM {{ ref('fct_liquidity_daily') }} f LEFT JOIN {{ ref('dim_fylke_kommune') }} k ON f.fylke = k.fylke GROUP BY f.year_month, k.fylke",
         &[("year_month", "STRING"), ("fylke", "STRING"), ("total_balance_nok", "NUMERIC"), ("lcr_ratio", "NUMERIC")]),
        ("mart_deposit_retention", "liquidity", "table", &["model.nordic_bank.fct_gl_balance_sheet", "model.nordic_bank.fct_customer_profitability"],
         "SELECT b.year_month, COUNT(c.customer_id) AS active_customers, SUM(b.posted_nok) AS net_deposits_nok FROM {{ ref('fct_gl_balance_sheet') }} b LEFT JOIN {{ ref('fct_customer_profitability') }} c ON b.entry_id = c.customer_id GROUP BY b.year_month",
         &[("year_month", "STRING"), ("active_customers", "BIGINT"), ("net_deposits_nok", "NUMERIC")]),
        ("mart_customer_360", "customers", "table", &["model.nordic_bank.fct_customer_profitability", "model.nordic_bank.fct_household_net_worth", "model.nordic_bank.dim_customer_segment"],
         "SELECT c.customer_id, c.aldersgruppe, p.total_balance_nok, h.annual_income_nok FROM {{ ref('dim_customer_segment') }} c LEFT JOIN {{ ref('fct_customer_profitability') }} p ON c.customer_id = p.customer_id LEFT JOIN {{ ref('fct_household_net_worth') }} h ON c.customer_id = h.customer_id",
         &[("customer_id", "STRING"), ("aldersgruppe", "STRING"), ("total_balance_nok", "NUMERIC"), ("annual_income_nok", "NUMERIC")]),
        ("mart_credit_risk_board", "lending", "materialized_view", &["model.nordic_bank.fct_loan_portfolio", "model.nordic_bank.fct_mortgage_delinquency"],
         "SELECT l.product_code, AVG(l.pd_score) AS avg_pd_score, SUM(l.principal_nok) AS exposure_nok, AVG(m.ltv_ratio) AS avg_ltv FROM {{ ref('fct_loan_portfolio') }} l LEFT JOIN {{ ref('fct_mortgage_delinquency') }} m ON l.loan_id = m.loan_id GROUP BY l.product_code",
         &[("product_code", "STRING"), ("avg_pd_score", "NUMERIC"), ("exposure_nok", "NUMERIC"), ("avg_ltv", "NUMERIC")]),
        ("mart_payment_ops", "payments", "view", &["model.nordic_bank.fct_payment_settlement", "model.nordic_bank.fct_fx_exposure"],
         "SELECT s.currency_code, COUNT(s.payment_id) AS payment_count, SUM(s.amount_nok) AS total_volume_nok, SUM(fx.hedged_nok) AS hedged_nok FROM {{ ref('fct_payment_settlement') }} s LEFT JOIN {{ ref('fct_fx_exposure') }} fx ON s.currency_code = fx.currency_code GROUP BY s.currency_code",
         &[("currency_code", "STRING"), ("payment_count", "BIGINT"), ("total_volume_nok", "NUMERIC"), ("hedged_nok", "NUMERIC")]),
        ("mart_treasury_alm", "treasury", "table", &["model.nordic_bank.fct_treasury_valuation", "model.nordic_bank.fct_funding_liquidity"],
         "SELECT t.desk_id, SUM(t.mtm_nok) AS total_mtm_nok, SUM(f.cash_nok) AS total_repo_nok FROM {{ ref('fct_treasury_valuation') }} t LEFT JOIN {{ ref('fct_funding_liquidity') }} f ON t.counterparty_id = f.counterparty_id GROUP BY t.desk_id",
         &[("desk_id", "STRING"), ("total_mtm_nok", "NUMERIC"), ("total_repo_nok", "NUMERIC")]),
        ("rpt_finanstilsynet_lcr", "regulatory", "view", &["model.nordic_bank.mart_liquidity_executive", "model.nordic_bank.fct_basel_capital"],
         "SELECT m.year_month, m.fylke, m.lcr_ratio, SUM(b.total_rwa_nok) AS total_rwa_nok FROM {{ ref('mart_liquidity_executive') }} m LEFT JOIN {{ ref('fct_basel_capital') }} b ON m.fylke = b.customer_id GROUP BY m.year_month, m.fylke, m.lcr_ratio",
         &[("year_month", "STRING"), ("fylke", "STRING"), ("lcr_ratio", "NUMERIC"), ("total_rwa_nok", "NUMERIC")]),
        ("rpt_aml_supervisory", "regulatory", "view", &["model.nordic_bank.fct_aml_incidents", "model.nordic_bank.mart_customer_360", "source.nordic_bank.card_network.sanctions_hits"],
         "SELECT c.aldersgruppe, COUNT(a.alert_id) AS alert_count, SUM(a.amount_nok) AS flagged_nok, MAX(s.match_score) AS max_sanctions_score FROM {{ ref('fct_aml_incidents') }} a JOIN {{ ref('mart_customer_360') }} c ON a.customer_id = c.customer_id LEFT JOIN {{ source('card_network', 'sanctions_hits') }} s ON a.alert_id = s.alert_id GROUP BY c.aldersgruppe",
         &[("aldersgruppe", "STRING"), ("alert_count", "BIGINT"), ("flagged_nok", "NUMERIC"), ("max_sanctions_score", "NUMERIC")]),
    ];

    for (name, domain, mat, deps, sql, cols) in mart_models {
        let dep_vec: Vec<String> = deps.iter().map(|s| (*s).to_string()).collect();
        add_m(
            name,
            "marts",
            &["marts", domain],
            mat,
            &dep_vec,
            sql,
            cols,
            &[domain, "mart"],
        );
    }

    // 3 Snapshots
    let snap_specs = [
        ("snap_customer_tier", "customers", "model.nordic_bank.stg_customer_demographics", "SELECT customer_id, aldersgruppe, gjeldsgrad FROM {{ ref('stg_customer_demographics') }}"),
        ("snap_loan_collateral", "lending", "model.nordic_bank.stg_collateral_valuations", "SELECT collateral_id, loan_id, appraised_nok FROM {{ ref('stg_collateral_valuations') }}"),
        ("snap_credit_limits", "liquidity", "model.nordic_bank.stg_facility_limits", "SELECT facility_id, customer_id, limit_nok FROM {{ ref('stg_facility_limits') }}"),
    ];
    for (sname, domain, dep, sql) in snap_specs {
        let uid = format!("snapshot.nordic_bank.{sname}");
        nodes.insert(
            uid,
            serde_json::json!({
                "resource_type": "snapshot",
                "package_name": "nordic_bank",
                "name": sname,
                "database": "dwh_nordic",
                "schema": "snapshots",
                "group": domain,
                "access": "protected",
                "meta": { "owner": domain_owner(domain) },
                "tags": [domain, "snapshot", "daily"],
                "fqn": ["nordic_bank", "snapshots", sname],
                "config": { "materialized": "snapshot", "strategy": "timestamp", "access": "protected", "group": domain },
                "raw_code": sql,
                "depends_on": { "nodes": [dep] }
            }),
        );
    }

    // Enrich incremental fact models with realistic execution strategies & unique keys
    let fact_strategies = [
        ("fct_liquidity_daily", "merge", "account_id, year_month"),
        ("fct_gl_balance_sheet", "merge", "entry_id"),
        ("fct_customer_profitability", "delete+insert", "customer_id"),
        ("fct_household_net_worth", "merge", "customer_id"),
        ("fct_loan_portfolio", "merge", "loan_id"),
        ("fct_mortgage_delinquency", "delete+insert", "loan_id"),
        ("fct_payment_settlement", "microbatch", "payment_id"),
        ("fct_fx_exposure", "merge", "currency_code"),
        ("fct_treasury_valuation", "merge", "desk_id"),
        ("fct_funding_liquidity", "append", "counterparty_id"),
        ("fct_aml_incidents", "merge", "alert_id"),
        ("fct_basel_capital", "insert_overwrite", "customer_id"),
    ];
    for (fname, strat, uk) in fact_strategies {
        let uid = format!("model.nordic_bank.{fname}");
        if let Some(obj) = nodes.get_mut(&uid).and_then(|v| v.as_object_mut()) {
            if let Some(cfg) = obj.get_mut("config").and_then(|v| v.as_object_mut()) {
                cfg.insert("incremental_strategy".into(), serde_json::json!(strat));
                cfg.insert("unique_key".into(), serde_json::json!(uk));
                cfg.insert("on_schema_change".into(), serde_json::json!("sync_all_columns"));
                if fname == "fct_liquidity_daily" || fname == "fct_loan_portfolio" {
                    cfg.insert("contract".into(), serde_json::json!({ "enforced": true }));
                }
            }
        }
    }

    // Dynamic Table mart (Snowflake target_lag)
    nodes.insert(
        "model.nordic_bank.mart_fraud_realtime_alerts".into(),
        serde_json::json!({
            "resource_type": "model",
            "package_name": "nordic_bank",
            "name": "mart_fraud_realtime_alerts",
            "database": "dwh_nordic",
            "schema": "marts",
            "group": "regulatory",
            "access": "public",
            "language": "sql",
            "meta": { "owner": domain_owner("regulatory") },
            "tags": ["regulatory", "mart", "realtime"],
            "fqn": ["nordic_bank", "marts", "regulatory", "mart_fraud_realtime_alerts"],
            "config": { "materialized": "dynamic_table", "target_lag": "1 minute", "group": "regulatory", "access": "public" },
            "raw_code": "SELECT alert_id, customer_id, SUM(amount_nok) AS flagged_nok FROM {{ ref('fct_aml_incidents') }} GROUP BY 1, 2",
            "columns": {
                "alert_id": { "name": "alert_id", "data_type": "STRING" },
                "customer_id": { "name": "customer_id", "data_type": "STRING" },
                "flagged_nok": { "name": "flagged_nok", "data_type": "NUMERIC" }
            },
            "depends_on": { "nodes": ["model.nordic_bank.fct_aml_incidents"] }
        }),
    );

    // dbt Python model
    nodes.insert(
        "model.nordic_bank.int_credit_pd_scoring".into(),
        serde_json::json!({
            "resource_type": "model",
            "package_name": "nordic_bank",
            "name": "int_credit_pd_scoring",
            "database": "dwh_nordic",
            "schema": "dwh_int",
            "group": "lending",
            "access": "protected",
            "language": "python",
            "meta": { "owner": domain_owner("lending") },
            "tags": ["lending", "ml", "python"],
            "fqn": ["nordic_bank", "intermediate", "lending", "int_credit_pd_scoring"],
            "config": { "materialized": "table", "language": "python", "group": "lending", "access": "protected" },
            "raw_code": "def model(dbt, session):\n    dbt.config(materialized='table')\n    loans = dbt.ref('fct_loan_portfolio').to_pandas()\n    loans['pd_bucket'] = (loans['pd_score'] * 10).round()\n    return session.create_dataframe(loans)\n",
            "columns": {
                "loan_id": { "name": "loan_id", "data_type": "STRING" },
                "pd_bucket": { "name": "pd_bucket", "data_type": "DOUBLE" }
            },
            "depends_on": { "nodes": ["model.nordic_bank.fct_loan_portfolio"] }
        }),
    );

    // dbt Analysis
    nodes.insert(
        "analysis.nordic_bank.adhoc_aml_audit_q4".into(),
        serde_json::json!({
            "resource_type": "analysis",
            "package_name": "nordic_bank",
            "name": "adhoc_aml_audit_q4",
            "database": "dwh_nordic",
            "schema": "analyses",
            "group": "regulatory",
            "access": "private",
            "meta": { "owner": domain_owner("regulatory") },
            "tags": ["regulatory", "audit", "adhoc"],
            "fqn": ["nordic_bank", "analyses", "adhoc_aml_audit_q4"],
            "config": { "materialized": "analysis" },
            "raw_code": "SELECT customer_id, SUM(flagged_nok) AS q4_flagged_nok FROM {{ ref('mart_fraud_realtime_alerts') }} GROUP BY 1",
            "depends_on": { "nodes": ["model.nordic_bank.mart_fraud_realtime_alerts"] }
        }),
    );

    // 3 Semantic Models
    let sm_specs: &[(&str, &str, &str, &str, &str, &str)] = &[
        ("sm_liquidity_metrics", "liquidity", "model.nordic_bank.fct_liquidity_daily", "customer_id", "fylke", "total_balance_nok"),
        ("sm_credit_portfolio", "lending", "model.nordic_bank.fct_loan_portfolio", "loan_id", "product_code", "principal_nok"),
        ("sm_payment_volume", "payments", "model.nordic_bank.fct_payment_settlement", "payment_id", "currency_code", "amount_nok"),
    ];
    for (name, domain, dep, ent, dim, meas) in sm_specs {
        let uid = format!("semantic_model.nordic_bank.{name}");
        semantic_models.insert(
            uid,
            serde_json::json!({
                "package_name": "nordic_bank",
                "name": name,
                "group": domain,
                "access": "public",
                "meta": { "owner": domain_owner(domain) },
                "description": format!("Semantic layer model over {dep}"),
                "entities": [{ "name": ent, "type": "primary" }],
                "dimensions": [{ "name": dim, "type": "categorical" }],
                "measures": [{ "name": meas, "agg": "sum" }],
                "depends_on": { "nodes": [dep] }
            }),
        );
    }

    // 4 Metrics
    let met_specs: &[(&str, &str, &str, &[&str])] = &[
        ("metric_lcr_coverage_ratio", "liquidity", "Liquidity Coverage Ratio (LCR %)", &["semantic_model.nordic_bank.sm_liquidity_metrics"]),
        ("metric_net_interest_margin", "treasury", "Net Interest Margin (NIM bps)", &["semantic_model.nordic_bank.sm_liquidity_metrics", "semantic_model.nordic_bank.sm_credit_portfolio"]),
        ("metric_default_rate_90d", "lending", "90+ Days Past Due Default Rate", &["semantic_model.nordic_bank.sm_credit_portfolio"]),
        ("metric_instant_payment_share", "payments", "Real-Time Instant Payment Share", &["semantic_model.nordic_bank.sm_payment_volume"]),
    ];
    for (name, domain, desc, deps) in met_specs {
        let uid = format!("metric.nordic_bank.{name}");
        metrics.insert(
            uid,
            serde_json::json!({
                "package_name": "nordic_bank",
                "name": name,
                "group": domain,
                "access": "public",
                "meta": { "owner": domain_owner(domain) },
                "type": "derived",
                "description": desc,
                "tags": ["executive", "kpi", domain],
                "depends_on": { "nodes": deps }
            }),
        );
    }

    // 1 Saved Query
    let mut saved_queries = serde_json::Map::new();
    saved_queries.insert(
        "saved_query.nordic_bank.sq_board_kpis_monthly".into(),
        serde_json::json!({
            "package_name": "nordic_bank",
            "name": "sq_board_kpis_monthly",
            "group": "liquidity",
            "access": "public",
            "meta": { "owner": domain_owner("liquidity") },
            "description": "Monthly board pack Semantic Layer export (LCR + NIM)",
            "tags": ["executive", "semantic_layer"],
            "depends_on": { "nodes": ["metric.nordic_bank.metric_lcr_coverage_ratio", "metric.nordic_bank.metric_net_interest_margin"] }
        }),
    );

    // 4 Exposures
    let exp_specs: &[(&str, &str, &str, &str, &[&str])] = &[
        ("powerbi_liquidity_board", "liquidity", "dashboard", "Executive Liquidity & Segment Steering Dashboard", &["metric.nordic_bank.metric_lcr_coverage_ratio", "model.nordic_bank.mart_liquidity_executive"]),
        ("finanstilsynet_lcr_report", "regulatory", "application", "Automated Finanstilsynet LCR Regulatory Submission", &["metric.nordic_bank.metric_lcr_coverage_ratio", "model.nordic_bank.rpt_finanstilsynet_lcr"]),
        ("credit_pd_scoring_ml", "lending", "ml", "IFRS-9 PD / LGD Credit Risk Scoring Pipeline", &["metric.nordic_bank.metric_default_rate_90d", "model.nordic_bank.mart_credit_risk_board"]),
        ("treasury_alm_portal", "treasury", "dashboard", "Treasury Balance Sheet ALM & Hedging Portal", &["metric.nordic_bank.metric_net_interest_margin", "model.nordic_bank.mart_treasury_alm"]),
    ];
    for (name, domain, etype, desc, deps) in exp_specs {
        let uid = format!("exposure.nordic_bank.{name}");
        exposures.insert(
            uid,
            serde_json::json!({
                "package_name": "nordic_bank",
                "name": name,
                "group": domain,
                "access": "public",
                "meta": { "owner": domain_owner(domain) },
                "type": etype,
                "description": desc,
                "tags": ["production", "tier1", domain],
                "depends_on": { "nodes": deps }
            }),
        );
    }

    serde_json::Value::Object({
        let mut root = serde_json::Map::new();
        root.insert(
            "metadata".into(),
            serde_json::json!({ "adapter_type": "postgres", "project_name": "nordic_bank" }),
        );
        root.insert("sources".into(), serde_json::Value::Object(sources));
        root.insert("nodes".into(), serde_json::Value::Object(nodes));
        root.insert(
            "semantic_models".into(),
            serde_json::Value::Object(semantic_models),
        );
        root.insert("metrics".into(), serde_json::Value::Object(metrics));
        root.insert("saved_queries".into(), serde_json::Value::Object(saved_queries));
        root.insert("exposures".into(), serde_json::Value::Object(exposures));
        root
    })
    .to_string()
}

const SNOWFLAKE_MEDALLION_SAMPLE: &str = r#"-- Snowflake Medallion Lakehouse (Bronze -> Silver -> Gold)
CREATE TABLE raw.orders (
    order_id VARCHAR PRIMARY KEY,
    customer_id VARCHAR,
    product_id VARCHAR,
    currency VARCHAR,
    gross_amount NUMBER(14,2),
    order_ts TIMESTAMP_NTZ
);

CREATE TABLE raw.order_items (
    item_id VARCHAR PRIMARY KEY,
    order_id VARCHAR,
    product_id VARCHAR,
    qty INT,
    unit_price NUMBER(12,2)
);

CREATE TABLE raw.customers (
    customer_id VARCHAR PRIMARY KEY,
    account_name VARCHAR,
    tier VARCHAR,
    region VARCHAR
);

CREATE TABLE raw.products (
    product_id VARCHAR PRIMARY KEY,
    sku VARCHAR,
    category VARCHAR,
    cost_usd NUMBER(12,2)
);

CREATE TABLE raw.click_events (
    event_id VARCHAR PRIMARY KEY,
    customer_id VARCHAR,
    channel VARCHAR,
    event_ts TIMESTAMP_NTZ
);

CREATE TABLE raw.fx_rates (
    currency VARCHAR PRIMARY KEY,
    usd_rate NUMBER(10,4),
    rate_date DATE
);

CREATE STAGE raw.s3_events_stage URL = 's3://corp-lakehouse/events/';

COPY INTO raw.click_events FROM @raw.s3_events_stage;

CREATE STREAM raw.orders_cdc_stream ON TABLE raw.orders;

CREATE VIEW silver.stg_orders AS
SELECT o.order_id, o.customer_id, o.currency, o.gross_amount, o.order_ts
FROM raw.orders o;

CREATE VIEW silver.stg_customers AS
SELECT c.customer_id, c.account_name, c.tier, c.region
FROM raw.customers c;

CREATE VIEW silver.stg_order_items AS
SELECT i.item_id, i.order_id, i.product_id, i.qty, i.unit_price
FROM raw.order_items i;

CREATE VIEW silver.stg_products AS
SELECT p.product_id, p.sku, p.category, p.cost_usd
FROM raw.products p;

CREATE TRANSIENT TABLE silver.stg_orders_load AS
SELECT o.order_id, o.customer_id, o.currency, o.gross_amount, o.order_ts
FROM raw.orders_cdc_stream o;

CREATE FUNCTION silver.fn_currency_eur(amount_usd NUMBER)
RETURNS NUMBER
LANGUAGE SQL
AS $$
SELECT amount_usd * fx.usd_rate FROM raw.fx_rates fx WHERE fx.currency = 'EUR'
$$;

CREATE TABLE silver.int_fx_normalized AS
SELECT o.order_id, o.customer_id, o.gross_amount * fx.usd_rate AS amount_usd, o.order_ts
FROM silver.stg_orders o
JOIN raw.fx_rates fx ON o.currency = fx.currency;

CREATE TABLE silver.int_customer_orders AS
SELECT c.customer_id, c.tier, c.region, COUNT(o.order_id) AS total_orders, SUM(o.amount_usd) AS ltv_usd
FROM silver.stg_customers c
LEFT JOIN silver.int_fx_normalized o ON c.customer_id = o.customer_id
GROUP BY c.customer_id, c.tier, c.region;

CREATE VIEW silver.int_product_velocity AS
SELECT i.product_id, p.category, SUM(i.qty) AS units_sold, SUM(i.qty * i.unit_price) AS item_revenue
FROM silver.stg_order_items i
JOIN silver.stg_products p ON i.product_id = p.product_id
GROUP BY i.product_id, p.category;

CREATE TABLE gold.dim_customers AS
SELECT co.customer_id, co.tier, co.region, MAX(e.channel) AS acquisition_channel
FROM silver.int_customer_orders co
LEFT JOIN raw.click_events e ON co.customer_id = e.customer_id
GROUP BY co.customer_id, co.tier, co.region;

CREATE TABLE gold.dim_products AS
SELECT p.product_id, p.sku, p.category, p.cost_usd, v.units_sold
FROM silver.stg_products p
LEFT JOIN silver.int_product_velocity v ON p.product_id = v.product_id;

CREATE TABLE gold.fct_orders AS
SELECT o.order_id, o.customer_id, c.region, o.amount_usd, o.order_ts
FROM silver.int_fx_normalized o
JOIN gold.dim_customers c ON o.customer_id = c.customer_id;

CREATE TASK silver.tsk_merge_orders
SCHEDULE = '5 MINUTE'
WHEN SYSTEM$STREAM_HAS_DATA('raw.orders_cdc_stream')
AS
MERGE INTO gold.fct_orders t
USING silver.int_fx_normalized s
ON t.order_id = s.order_id
WHEN MATCHED THEN UPDATE SET t.amount_usd = s.amount_usd
WHEN NOT MATCHED THEN INSERT (order_id, customer_id, amount_usd, order_ts) VALUES (s.order_id, s.customer_id, s.amount_usd, s.order_ts);

CREATE PROCEDURE gold.sp_refresh_customer_tier()
LANGUAGE SQL
AS $$
MERGE INTO gold.dim_customers t
USING silver.int_customer_orders s
ON t.customer_id = s.customer_id
WHEN MATCHED THEN UPDATE SET t.tier = s.tier;
$$;

CREATE MATERIALIZED VIEW gold.mv_daily_gmv AS
SELECT DATE_TRUNC('DAY', f.order_ts) AS order_day, f.region, SUM(f.amount_usd) AS gmv_usd, COUNT(f.order_id) AS orders_count
FROM gold.fct_orders f
GROUP BY DATE_TRUNC('DAY', f.order_ts), f.region;

CREATE DYNAMIC TABLE gold.dt_revenue_realtime
TARGET_LAG = '1 minute'
AS
SELECT f.region, SUM(f.amount_usd) AS realtime_gmv_usd, COUNT(f.order_id) AS orders_count
FROM gold.fct_orders f
GROUP BY f.region;

CREATE VIEW gold.rpt_executive_kpis AS
SELECT m.region, SUM(m.gmv_usd) AS total_gmv_usd, SUM(m.orders_count) AS total_orders
FROM gold.mv_daily_gmv m
GROUP BY m.region;

CREATE SECURE VIEW gold.v_executive_kpis AS
SELECT r.region, r.realtime_gmv_usd, k.total_orders
FROM gold.dt_revenue_realtime r
JOIN gold.rpt_executive_kpis k ON r.region = k.region;

CREATE VIEW gold.rpt_cohort_retention AS
SELECT dc.tier, dc.region, COUNT(dc.customer_id) AS customers, SUM(co.ltv_usd) AS cohort_ltv_usd
FROM gold.dim_customers dc
JOIN silver.int_customer_orders co ON dc.customer_id = co.customer_id
GROUP BY dc.tier, dc.region;
"#;

const BIGQUERY_CLICKSTREAM_SAMPLE: &str = r#"-- BigQuery Clickstream & Marketing Attribution Funnel
CREATE TABLE raw_events.page_views (
    event_id STRING PRIMARY KEY,
    session_id STRING,
    user_id STRING,
    page_path STRING,
    event_ts TIMESTAMP
);

CREATE TABLE raw_events.add_to_cart_events (
    event_id STRING PRIMARY KEY,
    session_id STRING,
    product_id STRING,
    cart_value_usd FLOAT64,
    event_ts TIMESTAMP
);

CREATE TABLE raw_events.checkout_events (
    order_id STRING PRIMARY KEY,
    session_id STRING,
    user_id STRING,
    revenue_usd FLOAT64,
    checkout_ts TIMESTAMP
);

CREATE TABLE raw_events.user_sessions (
    session_id STRING PRIMARY KEY,
    user_id STRING,
    campaign_id STRING,
    device_type STRING,
    started_ts TIMESTAMP
);

CREATE TABLE raw_events.campaign_utm (
    campaign_id STRING PRIMARY KEY,
    utm_source STRING,
    utm_medium STRING,
    ad_spend_usd FLOAT64
);

CREATE VIEW analytics_stg.stg_page_views AS
SELECT event_id, session_id, user_id, page_path, event_ts
FROM raw_events.page_views;

CREATE VIEW analytics_stg.stg_cart_events AS
SELECT event_id, session_id, product_id, cart_value_usd, event_ts
FROM raw_events.add_to_cart_events;

CREATE VIEW analytics_stg.stg_checkout_events AS
SELECT order_id, session_id, user_id, revenue_usd, checkout_ts
FROM raw_events.checkout_events;

CREATE VIEW analytics_stg.stg_sessions AS
SELECT session_id, user_id, campaign_id, device_type, started_ts
FROM raw_events.user_sessions;

CREATE TABLE analytics_stg.int_session_funnel AS
SELECT s.session_id, s.user_id, s.campaign_id, COUNT(pv.event_id) AS page_views_cnt, SUM(c.cart_value_usd) AS cart_usd, SUM(co.revenue_usd) AS checkout_usd
FROM analytics_stg.stg_sessions s
LEFT JOIN analytics_stg.stg_page_views pv ON s.session_id = pv.session_id
LEFT JOIN analytics_stg.stg_cart_events c ON s.session_id = c.session_id
LEFT JOIN analytics_stg.stg_checkout_events co ON s.session_id = co.session_id
GROUP BY s.session_id, s.user_id, s.campaign_id;

CREATE VIEW analytics_stg.int_attribution AS
SELECT f.session_id, f.campaign_id, u.utm_source, u.utm_medium, f.checkout_usd
FROM analytics_stg.int_session_funnel f
JOIN raw_events.campaign_utm u ON f.campaign_id = u.campaign_id;

CREATE TABLE analytics_mart.dim_campaigns AS
SELECT campaign_id, utm_source, utm_medium, ad_spend_usd
FROM raw_events.campaign_utm;

CREATE TABLE analytics_mart.fct_session_events AS
SELECT s.session_id, s.device_type, f.page_views_cnt, f.cart_usd, f.checkout_usd
FROM analytics_stg.stg_sessions s
JOIN analytics_stg.int_session_funnel f ON s.session_id = f.session_id;

CREATE TABLE analytics_mart.fct_funnel_conversion AS
SELECT a.campaign_id, a.utm_source, COUNT(a.session_id) AS sessions, SUM(a.checkout_usd) AS attributed_revenue_usd
FROM analytics_stg.int_attribution a
GROUP BY a.campaign_id, a.utm_source;

CREATE MATERIALIZED VIEW analytics_mart.mv_hourly_traffic AS
SELECT s.device_type, COUNT(s.session_id) AS session_count, SUM(f.checkout_usd) AS revenue_usd
FROM analytics_mart.fct_session_events f
JOIN analytics_stg.stg_sessions s ON f.session_id = s.session_id
GROUP BY s.device_type;

CREATE VIEW analytics_mart.rpt_marketing_roi AS
SELECT c.utm_source, c.ad_spend_usd, f.attributed_revenue_usd, f.attributed_revenue_usd / NULLIF(c.ad_spend_usd, 0) AS roas
FROM analytics_mart.dim_campaigns c
JOIN analytics_mart.fct_funnel_conversion f ON c.campaign_id = f.campaign_id;
"#;

