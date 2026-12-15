// Run with Bun after building WASM and syncing the adjacent generator checkout.
import { wasmParseSqlText, wasmGenerateDropScript } from "../src/lib/wasmEngine";
import { computeDropScript } from "../src/lib/graphUtils";
import { DIALECT_OPTIONS, type DataFlowGraph, type Dialect } from "../src/types/graph";
import { compareSnapshots, parseSnapshot } from "../src/lib/snapshots";
import { deepStrictEqual } from "node:assert";
import { resolve } from "node:path";

const generator = resolve(process.argv[2] ?? "../dataflow-generator");
const cli = resolve(
  generator,
  ".venv",
  process.platform === "win32" ? "Scripts/dataflow.exe" : "bin/dataflow",
);
const moduleFile = Bun.file("public/dataflow_wasm.wasm");
globalThis.fetch = async () =>
  new Response(moduleFile, { headers: { "Content-Type": "application/wasm" } });
const signature = (g: DataFlowGraph) => ({
  dialect: g.dialect,
  nodes: g.nodes.map((n) => [n.id, n.type, n.columns.map((c) => c.name).sort()]).sort(),
  edges: g.edges
    .map((e) => [
      e.source,
      e.target,
      e.kind,
      (e.column_lineage ?? []).map((m) => [m.source_column, m.target_column, m.transform]).sort(),
    ])
    .sort(),
});
function parseWithCli(path: string, dialect: Dialect): DataFlowGraph {
  const result = Bun.spawnSync([cli, "build", path, "--dialect", dialect, "--format", "json", "-o", "-"]);
  if (!result.success) throw Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString());
}

let failures = 0;
for (const name of ["snowflake_medallion.sql", "bigquery_clickstream.sql", "denodo_enterprise.vql"]) {
  const path = resolve(generator, "examples", name);
  const graph = await wasmParseSqlText(await Bun.file(path).text(), "auto", name);
  const python = parseWithCli(path, "auto");
  console.log(name, graph.dialect, graph.nodes.length, graph.edges.length);
  try {
    deepStrictEqual(signature(graph), signature(python));
    const changes = compareSnapshots(parseSnapshot(python), parseSnapshot(graph));
    deepStrictEqual(
      changes.map((c) => [c.node.id, c.details]),
      [],
    );
    if (graph.dialect === "snowflake") {
      const targets = ["gold.mv_daily_gmv"];
      const opts = { includeDependents: false };
      const statements = (s: string) => s.split("\n").filter((line) => line.startsWith("DROP "));
      const expected = ["DROP MATERIALIZED VIEW IF EXISTS gold.mv_daily_gmv;"];
      deepStrictEqual(statements(await wasmGenerateDropScript(graph, targets, opts)), expected);
      deepStrictEqual(statements(computeDropScript(graph, targets, opts)), expected);
    }
  } catch (error) {
    console.error(error);
    failures++;
  }
}

// Check a common SQL subset in every dialect. Independently assert the two
// mappings a reviewer follows so identical omissions cannot pass as parity.
const fixture = resolve(import.meta.dir, "fixtures/regional_sales.sql");
const sql = await Bun.file(fixture).text();
for (const { value: dialect } of DIALECT_OPTIONS) {
  if (dialect === "auto" || dialect === "dbt" || dialect === "denodo") continue;
  try {
    const app = await wasmParseSqlText(sql, dialect, "regional_sales.sql");
    const python = parseWithCli(fixture, dialect);
    deepStrictEqual(signature(app), signature(python));
    deepStrictEqual(
      compareSnapshots(parseSnapshot(python), parseSnapshot(app)).map((c) => [c.node.id, c.details]),
      [],
    );
    deepStrictEqual([app.dialect, app.nodes.length, app.edges.length], [dialect, 4, 3]);
    for (const [from, to, source_column, target_column, transform] of [
      ["invoices", "regional_sales", "amount", "revenue", "aggregation"],
      ["regional_sales", "results", "revenue", "sales", "direct"],
    ]) {
      const edge = app.edges.find((e) => e.source === from && e.target === to);
      const mapping = edge?.column_lineage?.find((m) => m.target_column === target_column);
      deepStrictEqual(mapping, { source_column, target_column, transform });
    }
    console.log("Regional sales", dialect, "passed");
  } catch (error) {
    console.error(dialect, error);
    failures++;
  }
}
// The desktop app also reads project folders. Test the complete serialized graph
// (including warnings and metric metadata), beyond the browser's SQL comparisons.
const orders = resolve(import.meta.dir, "../examples/dbt_orders");
for (const path of [orders, ...process.argv.slice(3).map((p) => resolve(p))]) {
  const result = Bun.spawnSync([
    "cargo", "run", "--quiet", "--locked", "--manifest-path", "src-tauri/Cargo.toml",
    "-p", "dataflow-core", "--example", "parse_project", "--", path,
  ]);
  if (!result.success) throw Error(result.stderr.toString());
  const app: DataFlowGraph = JSON.parse(result.stdout.toString());
  const python = parseWithCli(path, "auto");
  deepStrictEqual(app, python);
  const metrics = app.nodes.filter((node) => node.type === "dbt_metric").length;
  const mappings = app.edges.reduce((count, edge) => count + (edge.column_lineage?.length ?? 0), 0);
  if (path === orders) {
    deepStrictEqual([app.nodes.length, app.edges.length, mappings, app.warnings], [12, 13, 31, []]);
    const weekly = app.nodes.find((node) => node.id === "metric.shop.weekly_sales");
    deepStrictEqual(weekly?.metadata.window, "1 week");
  }
  console.log("Project", path, app.nodes.length, "objects,", app.edges.length, "links,", metrics, "metrics,", mappings, "mappings passed");
}
if (failures) process.exit(1);
