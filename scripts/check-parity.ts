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
if (failures) process.exit(1);
