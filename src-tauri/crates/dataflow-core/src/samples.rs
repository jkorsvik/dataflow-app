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
AS
WITH recent_orders AS (
    SELECT customer_id, count(*) AS order_cnt
    FROM raw_erp.t_orders
    GROUP BY customer_id
)
SELECT c.id, c.email, ro.order_cnt
FROM raw_erp.t_customers c
LEFT JOIN recent_orders ro ON c.id = ro.customer_id;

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
    ]
}
