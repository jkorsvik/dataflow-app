# DataFlow Desktop App

A fast, zero-Python desktop & WebAssembly application for exploring **SQL**, **Denodo VQL**, and **dbt** table and column-level data lineage. Built with **Tauri v2**, a shared **Rust** workspace (`dataflow-core` native & `dataflow-wasm` WebAssembly), **React**, **TypeScript**, a custom **HiDPI Canvas 2D + Compound Sugiyama** layout engine, and **Tailwind CSS v4**.

## Features

- **Unified Native + WebAssembly Rust Engine (`dataflow-core` + `dataflow-wasm`)**: Runs identically inside Tauri desktop and in pure browser mode via `dataflow_wasm.wasm` with zero regex fallbacks or Python sidecars.
- **15 SQL Dialects + Full Denodo VQL + dbt**: PostgreSQL (`pg_dump`), Snowflake, Redshift, BigQuery, DuckDB, Spark/Databricks, ClickHouse, Trino/Presto, MySQL, T-SQL, Oracle, SQLite, ANSI SQL, 4-layer Denodo VQL (`DATASOURCE`, `WRAPPER`, `BASE VIEW`, `VIEW`, `INTERFACE`, `ASSOCIATION`, `DATA_LOAD_QUERY`, `FOLDER`, `DESCRIPTION`), and dbt (`manifest.json`, Semantic Models & Metrics, `dbt_project.yml` directories, YAML/CSV schemas, Jinja `{% set %}`/kwargs).
- **Column-Level Lineage & Path Tracing**: Click any inline card column or Inspector column row to trace multi-hop upstream/downstream transforms (`direct`, `expression`, `aggregation`, `join_key`), or `Shift+Click` two nodes to highlight all directed paths between them.
- **HiDPI Canvas 2D + Compound Sugiyama Studio**:
  - 3-tier semantic zoom, collapsible schema swimlane containers, `LR`/`TB` layout toggle, and interactive minimap navigation
  - `⌘K` / `Ctrl+K` fuzzy search, `F` focus isolation, `0` fit view, and `Ctrl+\` Zen canvas mode
  - 3-tab Inspector (`Overview`, searchable `Columns` with `PK`/`FK` & click-to-trace, syntax-highlighted `SQL`)
  - `DROP` simulation with downstream blast-radius impact and reverse-topological `.sql` generation
  - Single-file zero-CDN [`viewer.html`](src-tauri/templates/viewer.html) built via `vite-plugin-singlefile`, plus exports to Vector SVG, 2× HiDPI PNG, Mermaid, and Schema v2.1 JSON

## Prerequisites

- [Rust](https://www.rust-lang.org/tools/install) (stable, plus `rustup target add wasm32-unknown-unknown`)
- [Bun](https://bun.sh/) (v1.1+)
- Platform Tauri prerequisites (e.g., WebKitGTK + GTK3 on Linux, Xcode CLT on macOS, WebView2 + VS Build Tools on Windows)

## Quick Start

```bash
bun install
bun run build:wasm
bun run tauri dev
```

Or build the desktop bundle in one command:

```bash
bun run build:wasm && bun run build:viewer && cp dist-viewer/viewer.html src-tauri/templates/viewer.html
bun run tauri build
```

Run the frontend studio standalone in a browser (powered by `public/dataflow_wasm.wasm`):

```bash
bun run build:wasm && bun run dev
```

## Verification

```bash
bun run build:wasm
bun run build:viewer
bun run typecheck
bun run test
bun run build
cd src-tauri && cargo test --workspace && cargo clippy --workspace --all-targets -- -D warnings
```
