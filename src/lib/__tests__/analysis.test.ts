import { describe, it, expect } from "vitest";
import type { DataFlowGraph, GraphEdge, GraphNode } from "../../types/graph";
import { searchCatalog } from "../fuzzy";
import { computeBlastRadiusMap, computeGraphStats, findCycles, traceColumnLineage } from "../graphUtils";
import {
  csv,
  filterImpact,
  impactCsv,
  impactPath,
  impactReport,
  mappingLabel,
  traceScene,
  traceSteps,
} from "../lineageAnalysis";
import { compareSnapshots, parseSnapshot, structureOnlyGraph, usesStructureOnly } from "../snapshots";
import { computeSchemaCoupling, computeArchitectureMatrix } from "../architectureMetrics";
import { isSelectorSyntax } from "../selectors";
import { restoreWorkspace } from "../workspaces";
import { readGraphSource, readSourceFile } from "../sources";
import { pngScale } from "../../canvas/svgExport";

const field = (name: string) => ({ name, data_type: "INT", description: "", is_pk: false, is_fk: false });
const node = (id: string): GraphNode => ({
  id,
  full_name: "test." + id,
  type: "table",
  label: id,
  database: "",
  schema: "test",
  folder: "",
  tags: [],
  metadata: {},
  definition: null,
  description: "",
  columns: [field("id")],
});
const link = (source: string, target: string, from = "id", to = "id", transform = "direct"): GraphEdge => ({
  source,
  target,
  kind: "dependency",
  column_lineage: [{ source_column: from, target_column: to, transform }],
});
function graph(ids: string[], edges: GraphEdge[]): DataFlowGraph {
  const nodes = ids.map(node);
  return {
    version: "2.1",
    dialect: "postgres",
    source: "snapshot",
    warnings: [],
    nodes,
    edges,
    stats: computeGraphStats(nodes, edges),
  };
}

describe("lineage reports", () => {
  const diamond = graph(
    ["A", "B", "C", "D", "E"],
    [link("A", "C"), link("A", "B"), link("B", "D"), link("C", "D"), link("D", "A")],
  );
  diamond.nodes[3].metadata.owner = "Ops";
  it("deduplicates diamonds, excludes the origin on cycles and explains a deterministic shortest path", () => {
    const report = impactReport(diamond, "A", "downstream");
    expect(report.rows.map((row) => [row.node.id, row.hops])).toEqual([
      ["B", 1],
      ["C", 1],
      ["D", 2],
    ]);
    const path = impactPath(diamond, report, "D");
    expect(path.node_ids).toEqual(["A", "B", "D"]);
    expect(path.edges).toEqual([link("A", "B"), link("B", "D")]);
    expect(impactPath(diamond, report, "E").edges).toEqual([]);
    const upstream = impactReport(diamond, "D", "upstream");
    expect(impactPath(diamond, upstream, "A").node_ids).toEqual(path.node_ids);
    expect(impactReport(diamond, "E", "upstream").rows).toHaveLength(0);
    expect(computeBlastRadiusMap(diamond).get("A")).toBe(3);
    expect(diamond.stats.cycles).toEqual([["A", "B", "C", "D"]]);
  });
  it("exports exactly the filtered rows and quotes potentially unsafe spreadsheet cells", () => {
    const report = impactReport(diamond, "A", "downstream");
    const rows = filterImpact(report.rows, {
      type: "table",
      owner: "Ops",
      query: "TEST.",
      depth: "indirect",
    });
    expect(rows.map((r) => r.node.id)).toEqual(["D"]);
    expect(impactCsv(report, rows).trim().split("\r\n")).toHaveLength(2);
    expect(csv([['=value,"note"', " @a", "line\n2", "-1"]])).toBe(
      '"\'=value,""note""","\' @a","line\n2","\'-1"\r\n',
    );
  });
  it("handles long chains and many paths without recursion or enumerating paths", () => {
    const ids = Array.from({ length: 12500 }, (_, i) => String(i));
    const edges = ids.slice(1).map((id, i) => link(ids[i], id));
    expect(findCycles(ids.map(node), edges)).toEqual([]);
    const dense = graph(ids.slice(0, 80), [
      ...edges.slice(0, 79),
      ...ids.slice(2, 80).map((id, i) => link(ids[i], id)),
    ]);
    expect(computeBlastRadiusMap(dense).get("0")).toBe(79);
  });
});

describe("finding and tracing a column", () => {
  const g = graph(
    ["orders", "revenue_summary", "report", "other", "unknown"],
    [
      link("orders", "revenue_summary", "amount", "revenue", "aggregation"),
      link("revenue_summary", "report", "REVENUE", "total"),
      link("orders", "other", "amount", "amount"),
      { source: "report", target: "unknown", kind: "dependency" },
    ],
  );
  g.nodes[0].columns!.push(field("amount"));
  g.nodes[1].columns!.push({ ...field("revenue"), description: "Net income" });
  g.nodes[1].definition = "SELECT SUM(amount) AS revenue FROM orders";
  it("ranks exact fields ahead of partial object names and finds qualified names, documentation, and SQL", () => {
    expect(searchCatalog(g.nodes, "revenue")[0].column).toBe("revenue");
    expect(searchCatalog(g.nodes, "test.revenue_summary.revenue")[0].column).toBe("revenue");
    expect(searchCatalog(g.nodes, "net income")[0].kind).toBe("column");
    expect(searchCatalog(g.nodes, "sum(amount)")[0].kind).toBe("code");
  });
  it("disambiguates metrics and identically named fields from different dbt packages", () => {
    const metrics = ["east", "west"].map((pkg): GraphNode => ({
      ...node("metric." + pkg + ".revenue"),
      type: "dbt_metric",
      label: "revenue",
      full_name: "revenue",
      columns: [field("revenue")],
    }));
    const results = searchCatalog(metrics, "revenue");
    expect(results).toHaveLength(4);
    for (const hit of results) expect(hit.reason).toBe(hit.node.id);
    const match = searchCatalog(metrics, "metric.west.revenue.revenue")[0];
    expect([match.kind, match.node.id]).toEqual(["column", "metric.west.revenue"]);
  });
  it("retains matches at the end of long qualified field names", () => {
    const id = "a".repeat(780) + "total";
    expect(searchCatalog([{ ...node("report"), columns: [field(id)] }], "total")[0]?.column).toBe(id);
  });
  it("distinguishes aggregation and renaming without following siblings or inventing missing mappings", () => {
    const trace = traceColumnLineage(g, "revenue_summary", "REVENUE");
    expect(trace.nodes).toEqual([
      ["revenue_summary", "revenue"],
      ["orders", "amount"],
      ["report", "total"],
    ]);
    expect(traceSteps(trace, "upstream").map((s) => mappingLabel(s.edge))).toEqual(["Aggregation"]);
    expect(traceSteps(trace, "downstream").map((s) => mappingLabel(s.edge))).toEqual(["Renamed"]);
    const scene = traceScene(g, trace);
    expect(scene.nodes.map((n) => n.columns?.[0].name)).toEqual(["amount", "revenue", "total"]);
    expect(scene.edges).toHaveLength(2);
    expect(g.nodes[0].columns).toHaveLength(2);
    expect(traceColumnLineage(g, "unknown", "id").edges).toEqual([]);
  });
  it("terminates on cyclical mappings and returns separate transform evidence", () => {
    const cyclic = graph(
      ["a", "b"],
      [link("a", "b"), link("b", "a"), link("a", "b", "id", "id", "join_key")],
    );
    const trace = traceColumnLineage(cyclic, "a", "id");
    expect(trace.edges.length).toBe(3);
    expect(traceSteps(trace, "upstream").length).toBe(3);
    expect(mappingLabel(trace.edges.find((e) => e.transform === "join_key")!)).toBe("Join key");
  });
});

describe("local snapshot comparison", () => {
  const base = graph(["A", "B", "C", "D"], [link("A", "B"), link("B", "C"), link("C", "D")]);
  it("validates real graph structure and never trusts embedded stats", () => {
    expect(parseSnapshot({ ...base, stats: {} }).stats).toEqual(base.stats);
    expect(() => parseSnapshot({ nodes: {} })).toThrow();
    expect(() => parseSnapshot({ ...base, nodes: [...base.nodes, node("A")] })).toThrow(/duplicate/);
    expect(() => parseSnapshot({ ...base, version: "3.1" })).toThrow(/schema/);
    expect(() => parseSnapshot({ ...base, dialect: "constructor" })).toThrow(/dialect/);
    expect(() => parseSnapshot({ ...base, edges: [link("A", "missing")] })).toThrow(/link/);
    expect(() => parseSnapshot({ ...base, nodes: [{ ...node("X"), type: "constructor" }] })).toThrow();
    expect(() => parseSnapshot({ ...base, edges: [link("A", "B", "")] })).toThrow(/mapping/);
  });
  it("restores metadata defaults for schema 2.0 graphs and still validates their links", () => {
    const legacy = {
      version: "2.0",
      dialect: "postgres",
      nodes: ["A", "B"].map((id) => ({ id, label: id, full_name: id, type: "table" })),
      edges: [{ source: "A", target: "B" }],
    };
    const parsed = parseSnapshot(legacy);
    expect(parsed.nodes[0]).toMatchObject({ definition: null, metadata: {}, columns: [], tags: [] });
    expect(parsed.stats.roots).toEqual(["A"]);
    expect(parsed.edges[0]).toMatchObject({ kind: "dependency", column_lineage: [] });
    expect(() => parseSnapshot({ ...legacy, nodes: legacy.nodes.slice(1) })).toThrow(/link/);
  });
  it("opens UTF-8 and Windows UTF-16 text without changing non-ASCII field names", async () => {
    const text = "Beløp 💶\r\n";
    for (const encoding of ["utf-8", "utf-16le", "utf-16be"]) {
      const bytes = new Uint8Array(text.length * 2 + 2);
      const view = new DataView(bytes.buffer);
      for (let i = 0; i <= text.length; i++)
        view.setUint16(i * 2, i === 0 ? 0xfeff : text.charCodeAt(i - 1), encoding === "utf-16le");
      const file = new Blob([encoding === "utf-8" ? "\ufeff" + text : bytes]);
      expect(await readSourceFile(file)).toEqual("Beløp 💶\n");
    }
  });
  it("rejects truncated, binary and ill-formed files instead of guessing identifiers", async () => {
    for (const bytes of [[0xff], [0xff, 0xfe, 1], [0xfe, 0xff, 0xd8, 0], [65, 0, 66]]) {
      await expect(readSourceFile(new Blob([new Uint8Array(bytes)]))).rejects.toThrow(/UTF-8.*UTF-16/);
    }
  });
  it("distinguishes Jinja SQL, manifest JSON and saved graphs in both file pickers", async () => {
    const parsed: string[] = [];
    const parse = async (_text: string, dialect: string) => {
      parsed.push(dialect);
      return base;
    };
    for (const header of ["{{ config(materialized='view') }}", "{% set x = 3 %}", "{# comment #}"]) {
      const text = header + "\nselect * from {{ ref('payment') }}";
      expect(await readGraphSource(text, "model.sql", "dbt", parse)).toEqual({
        graph: base,
        snapshot: false,
      });
    }
    const manifest = JSON.stringify({ nodes: {}, parent_map: {} });
    await readGraphSource(manifest, "manifest.json", "auto", parse);
    expect(await readGraphSource(JSON.stringify(base), "report.json", "auto", parse)).toEqual({
      graph: base,
      snapshot: true,
    });
    expect(parsed).toEqual(["dbt", "dbt", "dbt", "dbt"]);
    await expect(readGraphSource(manifest, "manifest.json", "auto")).rejects.toThrow(/DataFlow/);
    await expect(readGraphSource("{oops", "report.json", "auto", parse)).rejects.toThrow(/valid graph/);
  });
  it("removes unexpected transform text from a structure-only share without claiming a direct mapping", () => {
    const full = graph(["a", "b"], [link("a", "b", "name", "total", "private formula")]);
    const result = structureOnlyGraph(full);
    expect(result.edges[0].column_lineage![0].transform).toBe("unknown");
    expect(JSON.stringify(result)).not.toContain("private");
    expect(full.edges[0].column_lineage![0].transform).toBe("private formula");
  });
  it("separates direct changes and possible impact, including a removed input", () => {
    const current = graph(["B", "C", "D", "F"], [link("B", "C"), link("C", "D")]);
    const changes = compareSnapshots(base, current);
    expect(changes.map((c) => [c.node.id, c.kind])).toEqual([
      ["B", "modified"],
      ["F", "added"],
      ["A", "removed"],
      ["C", "downstream"],
      ["D", "downstream"],
    ]);
    expect(changes[0].details).toContain("Removed input A (dependency)");
    expect(changes[4].cause).toEqual({ origin: "B", snapshot: "current", hops: 2 });
  });
  it("identifies edits to an input mapping, definition, and column type", () => {
    const current = structuredClone(base);
    current.edges[0].column_lineage![0].transform = "expression";
    current.nodes[1].columns![0].data_type = "FLOAT";
    current.nodes[1].definition = "SELECT id + 1 AS id FROM A";
    expect(compareSnapshots(base, current)[0].details).toEqual([
      "Definition changed",
      "Column mappings changed from A",
      "id (INT → FLOAT)",
    ]);
  });
  it("does not flood downstream on ownership or documentation edits, or treat reordered keys as changes", () => {
    const current = structuredClone(base);
    current.nodes[0].metadata = { owner: "billing", access: "public" };
    expect(compareSnapshots(base, current)).toHaveLength(1);
    const updated = structuredClone(current);
    updated.nodes[0].metadata = { access: "public", owner: "billing" };
    updated.edges.reverse();
    expect(compareSnapshots(updated, current)).toEqual([]);
  });
});

describe("sharing and restoring a graph", () => {
  it("whitelists structure, omits sensitive descriptions and keeps recorded mappings", () => {
    const full = graph(["orders", "summary"], [link("orders", "summary")]);
    const source = full.nodes[0];
    full.source = "/private/schema.sql";
    full.warnings = ["private parser output"];
    full.stats.roots = ["private stats"];
    source.description = source.folder = source.columns![0].description = "private";
    source.tags = ["private"];
    source.metadata = { owner: "private", labels: ["private"] };
    source.definition = "SELECT 'private'";
    // Strip unexpected fields in imported snapshots too.
    Object.assign(source, { extra: "private" });
    Object.assign(full.edges[0], { annotation: "private" });
    const result = parseSnapshot(structureOnlyGraph(full));
    expect(usesStructureOnly(result)).toBe(true);
    expect(JSON.stringify(result)).not.toContain("private");
    expect(result.nodes[0].columns![0].data_type).toBe("INT");
    expect(result.edges[0].column_lineage).toEqual(full.edges[0].column_lineage);
    expect(result.stats.roots).toEqual(["orders"]);
    expect(full.source).toBe("/private/schema.sql");
    expect(compareSnapshots(full, result)).toEqual([]);
    result.nodes[1].columns![0].name = "order_id";
    expect(compareSnapshots(full, result)[0].details).toContain("Added column order_id");
  });

  it("recovers a saved graph when preferences are invalid and rejects damaged snapshots", () => {
    const g = graph(["one"], []);
    const data = {
      graph: g,
      id: "view",
      label: "My workspace",
      trace: ["one", "id"],
      view: "invalid",
      filters: { types: "string" },
      focus: ["deleted"],
      extra: 22,
      depth: { downDepth: -2 },
      drillScope: [null],
    };
    expect(restoreWorkspace(data)).toMatchObject({
      graph: g,
      trace: ["one", "id"],
      view: "graph",
      focus: [],
      extra: [],
      drillScope: [],
    });
    expect(restoreWorkspace(data)?.filters).toBeUndefined();
    expect(restoreWorkspace({ ...data, graph: { ...g, nodes: [{}] } })).toBeUndefined();
    expect(restoreWorkspace({ ...data, graph: graph([], []) })).toBeUndefined();
  });

  it("compares equivalent Snowflake type aliases without hiding precision changes", () => {
    const a = graph(["one"], []);
    a.dialect = "snowflake";
    a.nodes[0].columns![0].data_type = "NUMBER(10, 2)";
    const b = structuredClone(a);
    b.nodes[0].columns![0].data_type = "DECIMAL(10, 2)";
    expect(compareSnapshots(a, b)).toEqual([]);
    b.nodes[0].columns![0].data_type = "DECIMAL(10, 3)";
    expect(compareSnapshots(a, b)[0].details).toEqual(["id (NUMBER(10, 2) → DECIMAL(10, 3))"]);
  });

  it("ignores PostgreSQL numeric spelling across engines but reports a changed precision or scale", () => {
    const a = graph(["ordrer", "årsrapport"], [link("ordrer", "årsrapport")]);
    a.nodes[0].columns![0].data_type = "DECIMAL(12, 2)";
    const b = structuredClone(a);
    const amount = b.nodes[0].columns![0];
    amount.data_type = "NUMERIC(12,2)";
    expect(compareSnapshots(a, b)).toEqual([]);
    expect(compareSnapshots(structureOnlyGraph(a), b)).toEqual([]);
    for (const type of ["NUMERIC(12,3)", "NUMERIC(14,2)", "NUMERIC(12)", "NUMERIC"]) {
      amount.data_type = type;
      expect(compareSnapshots(a, b).map((c) => c.kind)).toEqual(["modified", "downstream"]);
    }
    amount.data_type = "NUMBER(12,2)";
    expect(compareSnapshots(a, b)[0].kind).toBe("modified");
    amount.data_type = "NUMERIC(12,2)";
    b.nodes[0].definition = "CREATE TABLE ordrer (id NUMERIC(12,2))";
    expect(compareSnapshots(a, b)[0].details).toEqual(["Definition changed"]);
  });

  it("keeps dialect-specific and user-defined types distinct", () => {
    const a = graph(["one"], []);
    a.nodes[0].columns![0].data_type = "DECIMAL(12,2)";
    const b = structuredClone(a);
    b.nodes[0].columns![0].data_type = "NUMERIC(12,2)";
    b.dialect = "sqlite";
    expect(compareSnapshots(a, b)[0].kind).toBe("modified");
    b.dialect = "postgres";
    b.nodes[0].columns![0].data_type = "app.NUMERIC(12,2)";
    expect(compareSnapshots(a, b)[0].kind).toBe("modified");
  });

  it("accepts literal SQL and named dbt owners in global search", () => {
    const g = graph(["orders"], []);
    g.nodes[0].metadata.owner = { name: "Risk operations" };
    g.nodes[0].definition = "select COUNT(*) from orders";
    expect(searchCatalog(g.nodes, "risk operations")[0].reason).toContain("Owner");
    expect(searchCatalog(g.nodes, "COUNT(*)")[0].kind).toBe("code");
    for (const q of ["count(*)", "select *", "x::date", "coalesce(a,b)"])
      expect(isSelectorSyntax(q)).toBe(false);
    for (const q of ["schema:mart", "+orders+", "raw.*", 'owner:"My team"'])
      expect(isSelectorSyntax(q)).toBe(true);
  });

  it("keeps small PNGs sharp and bounds the raster allocation for large diagrams", () => {
    expect(pngScale(1200, 800)).toBe(2);
    for (const [w, h] of [
      [7000, 5000],
      [400, 200000],
      [100000, 100000],
    ]) {
      const scale = pngScale(w, h);
      expect(Math.max(w, h) * scale).toBeLessThanOrEqual(8192);
      expect(w * scale * h * scale).toBeLessThanOrEqual(16_000_001);
    }
  });
});

describe("architecture evidence", () => {
  it("does not infer dbt layer violations from table, view and materialized view order", () => {
    const g = graph(
      ["orders", "daily", "view", "other"],
      [link("orders", "daily"), link("daily", "view"), link("view", "other")],
    );
    g.nodes[1].type = "materialized_view";
    g.nodes[2].type = "view";
    const result = computeSchemaCoupling(g, g.nodes, g.edges, "schema");
    expect(result.violations).toHaveLength(0);
    expect(result.matrix.get("test\0test")?.count).toBe(3);
    const matrix = computeArchitectureMatrix(g, g.nodes, g.edges, "database");
    expect(matrix.rows).toEqual(["Unassigned"]);
  });

  it("counts reciprocal groups without claiming that the objects form a cycle", () => {
    const g = graph(["a", "b", "c", "d"], [link("a", "b"), link("c", "d")]);
    g.nodes[1].schema = g.nodes[2].schema = "other";
    const bridge = { ...link("a", "d"), bridged: { hops: 2, viaCount: 1, sampleVia: ["b"] } };
    const result = computeSchemaCoupling(g, g.nodes, [...g.edges, bridge], "schema");
    expect(result.totalCrossEdges).toBe(2);
    expect(result.matrix.size).toBe(2);
    expect(result.cycles).toHaveLength(1);
    expect(result.violations[0].title).toContain("↔");
    expect(g.stats.cycles).toEqual([]);
  });
});
