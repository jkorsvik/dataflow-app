# DataFlow

Explore table and column lineage from SQL, Denodo VQL and dbt files. The desktop app runs a Rust parser through Tauri. The browser uses the same core compiled to WebAssembly. Export a self-contained HTML file for a reviewer who needs neither app nor a database connection.

**Have a copy of `DataFlow.html`?** Open it in a modern browser with JavaScript and WebAssembly enabled. It contains the browser app, including the parser, six samples and the report template. You can open a file, paste SQL and export reports offline. An exported report is smaller and opens the graph it contains. Use Graph JSON for a durable snapshot, since storage for local HTML files depends on the browser and file location.

## Take a two-minute tour

1. On the home screen, choose **Trace gmv_usd**. The example opens a real Snowflake graph.
2. Expand the first upstream **Aggregation**. Check `SUM(f.amount_usd)` in the materialized view definition. Choose **Trace from here** to follow a source field.
3. Press `Esc` to return. Select `mv_daily_gmv`, then press `I`. Choose **Upstream**, filter to indirect links and search for `raw`. Four objects match. Follow a path, return to your filters, or export the four rows as CSV.
4. Choose **Export → Graph JSON**. Change the source in your editor, reopen it and choose **Compare**. Select the earlier JSON to distinguish direct changes from possible downstream effects.

[Research and design decisions](docs/lineage-research.md) explains the evidence behind these workflows and where the analysis stops.

## Test the Windows candidate

The home screen displays the app version. For this candidate it should read **v1.2.0-rc.1**. On Windows 10 or 11 x64, download **DataFlow-windows-x64** from the matching [CI run](https://github.com/jkorsvik/dataflow-app/actions/workflows/ci.yml). Extract the ZIP and choose either the setup EXE or the MSI. Both install the same app. It uses Microsoft Edge WebView2. These test packages are unsigned and Windows can warn about an unknown publisher. Check the SHA-256 against the run before installing.

If you have a previous build, export important work as Graph JSON and use a VM or another PC for isolation. The MSI installs for the whole machine. Both formats retain the existing application identifier and can replace a previous installation. Uninstall this candidate before moving to the final release. To test without installing anything, open **DataFlow.html** from **DataFlow-portable**.

CI exercises a clean install and an upgrade from the published 1.1.0 build for each installer format on separate Windows runners. Each path checks the registered version and installed binary, uses Windows UI Automation to trace a field in WebView2 and parse pasted SQL, then checks removal. It uses an isolated WebView profile. These checks do not cover migration of a personal profile. Edge opens the portable HTML and an exported report directly from disk with the browser context offline.

Manual [desktop release runs](https://github.com/jkorsvik/dataflow-app/actions/workflows/release.yml) build test artifacts and a SHA-256 manifest. They do not publish. In addition to Windows, they check Linux packages on x64 and ARM64 and macOS bundles on Intel and Apple silicon. Wait for all checks and match your file against `SHA256SUMS.txt` from the same run. Tag pushes must match the manifest versions and pass verification before creating a release. Candidate tags are marked as prereleases. For a stable version, remove the numeric WiX override used for `rc.1`.

For distribution outside testing, use the [signing and verification guide](docs/signing.md) on trusted hosts. The tag workflow builds its own packages without publisher credentials.

## Open your own project

Save text as UTF-8 or UTF-16 with a byte order mark. Windows SQL Server scripts saved as Unicode are supported. Desktop folder scans report skipped files and read dbt model, seed and snapshot directories within the selected project. Check the warnings if a project falls back from a damaged dbt manifest to source files. Importing Graph JSON validates links and recalculates counts and cycles.

The 13 SQL dialect choices are PostgreSQL, Snowflake, Redshift, BigQuery, DuckDB, Spark / Databricks, ClickHouse, Trino / Presto, MySQL, T-SQL, Oracle, SQLite and ANSI SQL. Denodo VQL and dbt have separate parsing modes. Auto detection is a starting point. Select the dialect explicitly if the result looks wrong.

| Input or task | Desktop | Browser | Downloaded HTML |
| --- | --- | --- | --- |
| SQL, VQL, dbt SQL or a dbt manifest | Open, drop or paste | Open, drop or paste | Embedded graph only |
| Project directory or multiple files | Open locally | Open a single file such as a compiled manifest | Embedded graph only |
| Compare with an earlier version | Source file, saved workspace or Graph JSON | Source file, saved workspace or Graph JSON | Graph JSON |
| Save and share | Local workspace, HTML, JSON, Mermaid, SVG, PNG and report CSV | Same options through browser storage and downloads | JSON, Mermaid, SVG, PNG and report CSV |

A dbt manifest can carry owners, exposures, semantic models, metrics and compiled SQL. A project or template alone may lack the evidence needed to resolve a macro or field. Inspect the coverage count and warnings under **Objects**. “Mapped” means a link has at least one column mapping. It does not guarantee that every expression was resolved.

In the desktop app, open the [orders project](examples/dbt_orders) as a folder. Search for the field `weekly_sales`. Follow the 13 mappings through net sales to the `amount` and `discount` columns of `sales.orders`. The same project ships with the Windows CLI. Scans read simple metrics under models, derived and cumulative inputs, ratios, conversion references and older semantic measures. A row count such as `expr: 1` has a model dependency without an invented input field. The parser never runs Jinja or connects to a warehouse.

## Navigate and review

- **Find** with `Ctrl+K`, `⌘K` or `/`. Search object and column names, SQL, descriptions, owners and tags. Select a field to trace it. Selectors such as `schema:gold` and `owner:finance` narrow the graph.
- **Explore** with the object list, arrow keys on the graph, `+` / `−`, `0` to fit, and `F` to focus a selection. Use `Enter` to expand a selected group, `Shift+Enter` to isolate it, or `Shift+click` a second object to show directed paths. Use `Ctrl+\` to hide panels and `Esc` to leave temporary views.
- **Inspect** the Matrix by schema, database or domain, or check direct links between groups in Coupling. Choose a cell or pair to see the underlying objects. A two-way relationship between groups may involve different objects.
- **Assess impact** with `I`. The report considers the loaded graph, including visually hidden objects. CSV follows the report filters. Column traces follow recorded mappings only.
- **Compare** snapshots by object ID, including definitions, metadata, incoming links, column mappings and column types. A changed ID can appear as an addition and a removal. Downstream impact is an object-level estimate. No row data is queried. SQL comparison is textual.
- **Simulate DROP** by marking an object and reviewing the generated text. DataFlow never runs the statements. Dependents are opt-in. Review identifiers and ordering before use. A CTE can affect the order without receiving a statement. Names outside supported identifier forms are flagged for manual review. Database-side `CASCADE` can affect objects absent from the input.

## Privacy and sharing

Parsing and comparison run locally. Recent projects stay in memory for the session. **Save workspace locally** stores a snapshot with SQL, metadata, filters, view and selection in browser or WebView storage. Simulated edits are excluded. Remove a saved workspace from Home, or reopen the source to pick up changes.

**Full HTML and JSON include hidden objects, available definitions and metadata.** For a smaller disclosure, enable **Structure only** before exporting HTML or JSON. It omits source paths, definitions, descriptions, folders, tags, custom metadata and original warning text. Object and column names, identifiers, types, key flags and relationships remain visible. This is not anonymization. Review images, Mermaid diagrams and CSV files separately. Use the [Python CLI](https://github.com/jkorsvik/dataflow-generator) with `--focus` to share a smaller graph.

## Development

Install Node.js 22.12+ or 24 for the Vite and Vitest commands, [Bun](https://bun.sh), [Rust stable](https://www.rust-lang.org/tools/install) and the WebAssembly target. Desktop builds also require the [Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/). Linux packages are listed in the [CI workflow](.github/workflows/ci.yml).

```sh
rustup target add wasm32-unknown-unknown
bun install --frozen-lockfile
bun run build:wasm
bun run dev --host 127.0.0.1
```

Use `bun run tauri dev` instead of the Vite command to start the desktop app. To rebuild the exported viewer, run the following from this repository. The last two commands assume adjacent checkouts.

```sh
bun run build:viewer
cp dist-viewer/viewer.html src-tauri/templates/viewer.html
cp dist-viewer/viewer.html ../dataflow-generator/src/data_flow_generator/templates/viewer.html
(cd ../dataflow-generator && uv run --locked dataflow build examples/denodo_enterprise.vql -o example/index.html)
```

The viewer embeds its fonts and license notices. The build checks template markers and embedded resources. Rebuild the app and Python package after synchronizing the template. Build the desktop executable with `bun run tauri build --no-bundle` or use `bun run tauri build` for platform installers.

### Single-file browser app

After `bun run build:wasm`, run `bun run build:portable` to produce `dist-portable/DataFlow.html`. It embeds the viewer from `src-tauri/templates/viewer.html`. Refresh that template first when editing the viewer. The browser build served by Vite loads the parser and export template as separate assets.

With Python Playwright and Chromium available, run `python scripts/smoke.py --portable` without starting a server. It loads the file contents with networking disabled, exercises SQL and JSON input, exports a report and reopens it in a fresh browser context. Use `--portable-file` to also check direct file access on a browser that allows local files. Set `BROWSER_CHANNEL=msedge` for Microsoft Edge.

The header, browser tab and desktop icons share `src/brand.svg`. To refresh the desktop assets, run `bun run tauri icon src/brand.svg -o dist-icons` and copy the corresponding desktop files into `src-tauri/icons`. The CLI also generates mobile assets.

## Verification

```sh
bun scripts/check-release.ts
bun run typecheck
bun run test
bun run build
(cd src-tauri && cargo fmt --all --check && cargo test --locked --workspace && cargo clippy --locked --workspace --all-targets -- -D warnings)
```

- Run `VITE_BENCHMARK=1 bun run test` to include timings for five grouping configurations on a synthetic 1,000-object warehouse. This measures layout, excluding parsing and browser painting.
- After `uv sync --locked --dev` in the adjacent generator, run `bun scripts/check-parity.ts ../dataflow-generator`. It compares dialects, typed objects, named columns, typed dependencies, column mappings and snapshot changes on the Snowflake, BigQuery and Denodo examples. A small sales query checks an aggregation and a renamed field across all 13 SQL dialect settings. The final check compares the entire orders project graph from Rust and Python. Pass extra project paths after the generator path to compare your own dbt fixtures. Run locally as differences can include SQL.
- Run `python scripts/smoke.py --built` to test the production browser build on a temporary loopback server. Set `AXE_CORE=node_modules/axe-core/axe.min.js` for accessibility scans.
- With Vite on port 1420 and Python Playwright and Chromium available, run `python scripts/smoke.py ../dataflow-generator/example/index.html`. Set `DATAFLOW_URL` or `CHROMIUM` to override defaults. Set `AXE_CORE` to a local `axe.min.js` to include automated WCAG checks. The script opens downloads with networking disabled and can check additional HTML paths.
