import { describe, expect, it } from "vitest";
import { computeLayout } from "../../canvas/layout";
import { exportLayoutToSvg } from "../../canvas/svgExport";
import { renderStandaloneHtml } from "../exportHtml";
import { searchNodes } from "../fuzzy";
import {
  applyEditsToGraph,
  computeDropScript,
  getAncestors,
  getDescendants,
  pathsBetween,
  renderMermaid,
  traceColumnLineage,
} from "../graphUtils";
import { tokenizeSql } from "../sqlHighlight";
import type { DataFlowGraph } from "../../types/graph";

const SAMPLE_GRAPH: DataFlowGraph = {
  version: "2.1",
  source: "test.sql",
  dialect: "postgres",
  nodes: [
    {
      id: "raw.orders",
      label: "raw_orders",
      full_name: "raw.orders",
      type: "table",
      database: "",
      schema: "raw",
      folder: "/01_raw",
      definition: "CREATE TABLE raw.orders (id INT PRIMARY KEY, amount NUMERIC);",
      description: "",
      tags: ["core"],
      columns: [
        { name: "id", data_type: "INT", is_pk: true, is_fk: false, description: "" },
        { name: "amount", data_type: "NUMERIC", is_pk: false, is_fk: false, description: "" },
      ],
      metadata: {},
    },
    {
      id: "stg.v_order_metrics",
      label: "v_order_metrics",
      full_name: "stg.v_order_metrics",
      type: "view",
      database: "",
      schema: "stg",
      folder: "/02_staging",
      definition: "CREATE VIEW stg.v_order_metrics AS SELECT id, SUM(amount) AS revenue FROM raw.orders;",
      description: "",
      tags: [],
      columns: [
        { name: "id", data_type: "", is_pk: false, is_fk: false, description: "" },
        { name: "revenue", data_type: "", is_pk: false, is_fk: false, description: "" },
      ],
      metadata: {},
    },
    {
      id: "mart.dm_exec@kpis",
      label: "dm_exec@kpis",
      full_name: "mart.dm_exec@kpis",
      type: "materialized_view",
      database: "",
      schema: "mart",
      folder: "/03_marts",
      definition: "CREATE MATERIALIZED VIEW mart.dm_exec@kpis AS SELECT revenue FROM stg.v_order_metrics;",
      description: "",
      tags: [],
      columns: [{ name: "revenue", data_type: "", is_pk: false, is_fk: false, description: "" }],
      metadata: {},
    },
  ],
  edges: [
    {
      source: "raw.orders",
      target: "stg.v_order_metrics",
      kind: "dependency",
      column_lineage: [
        { source_column: "id", target_column: "id", transform: "direct" },
        { source_column: "amount", target_column: "revenue", transform: "aggregation" },
      ],
    },
    {
      source: "stg.v_order_metrics",
      target: "mart.dm_exec@kpis",
      kind: "dependency",
      column_lineage: [{ source_column: "revenue", target_column: "revenue", transform: "direct" }],
    },
  ],
  warnings: [],
  stats: {
    node_count: 3,
    edge_count: 2,
    databases: { raw: 1, stg: 1, mart: 1 },
    types: { table: 1, view: 1, materialized_view: 1 },
    roots: ["raw.orders"],
    leaves: ["mart.dm_exec@kpis"],
    orphans: [],
    cycles: [],
  },
};

describe("fuzzy search", () => {
  it("normalizes _, -, space, @, and . case-insensitively", () => {
    expect(searchNodes(SAMPLE_GRAPH.nodes, "ORDER METRICS")[0]?.node.id).toBe(
      "stg.v_order_metrics",
    );
    expect(searchNodes(SAMPLE_GRAPH.nodes, "order-metrics")[0]?.node.id).toBe(
      "stg.v_order_metrics",
    );
    expect(searchNodes(SAMPLE_GRAPH.nodes, "exec@kpis")[0]?.node.id).toBe(
      "mart.dm_exec@kpis",
    );
    expect(searchNodes(SAMPLE_GRAPH.nodes, "mart dm exec")[0]?.node.id).toBe(
      "mart.dm_exec@kpis",
    );
  });
});

describe("v2.1 lineage and DROP script generation", () => {
  it("computes bounded ancestors, descendants, and directed pathsBetween", () => {
    expect([...getAncestors(SAMPLE_GRAPH, "mart.dm_exec@kpis", 1)]).toEqual([
      "stg.v_order_metrics",
    ]);
    expect(getDescendants(SAMPLE_GRAPH, "raw.orders")).toEqual(
      new Set(["stg.v_order_metrics", "mart.dm_exec@kpis"]),
    );
    const paths = pathsBetween(SAMPLE_GRAPH, "raw.orders", "mart.dm_exec@kpis");
    expect(paths.node_ids).toEqual([
      "mart.dm_exec@kpis",
      "raw.orders",
      "stg.v_order_metrics",
    ]);
    expect(paths.edges).toHaveLength(2);
  });

  it("traces column-level lineage across multi-hop expressions and aggregations", () => {
    const trace = traceColumnLineage(SAMPLE_GRAPH, "mart.dm_exec@kpis", "revenue");
    expect(trace.nodes).toEqual(
      expect.arrayContaining([
        ["mart.dm_exec@kpis", "revenue"],
        ["stg.v_order_metrics", "revenue"],
        ["raw.orders", "amount"],
      ]),
    );
    expect(trace.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: "raw.orders",
          source_column: "amount",
          target: "stg.v_order_metrics",
          target_column: "revenue",
          transform: "aggregation",
        }),
      ]),
    );
  });

  it("emits reverse-topological DROP statements", () => {
    const script = computeDropScript(SAMPLE_GRAPH, ["raw.orders"], {
      cascade: true,
      includeDependents: true,
      dialect: "postgres",
    });
    const drops = script.split("\n").filter((l) => l.startsWith("DROP "));
    expect(drops).toEqual([
      "DROP MATERIALIZED VIEW IF EXISTS mart.dm_exec@kpis CASCADE;",
      "DROP VIEW IF EXISTS stg.v_order_metrics CASCADE;",
      "DROP TABLE IF EXISTS raw.orders CASCADE;",
    ]);
  });

  it("applies edits cleanly", () => {
    const edited = applyEditsToGraph(SAMPLE_GRAPH, {
      droppedIds: ["raw.orders"],
      addedNodes: [
        {
          id: "new_view",
          label: "new_view",
          full_name: "new_view",
          type: "view",
          database: "",
          schema: "",
          folder: "",
          definition: null,
          description: "",
          tags: [],
          columns: [],
          metadata: {},
        },
      ],
      addedEdges: [{ source: "mart.dm_exec@kpis", target: "new_view", kind: "dependency" }],
      removedEdges: [{ source: "raw.orders", target: "stg.v_order_metrics" }],
    });
    expect(edited.nodes.map((n) => n.id)).toContain("new_view");
    expect(edited.edges.some((e) => e.source === "raw.orders")).toBe(false);
    expect(edited.edges.some((e) => e.target === "new_view")).toBe(true);
  });
});

describe("Compound Sugiyama layout, SVG export, and SQL tokenizer", () => {
  it("computes schema swimlanes, expanded column ports, and collapsed super-nodes", () => {
    const layout = computeLayout(SAMPLE_GRAPH.nodes, SAMPLE_GRAPH.edges, {
      direction: "LR",
      groupBySchema: true,
      collapsedSchemas: new Set(),
      expandedNodes: new Set(["raw.orders"]),
    });
    expect(layout.groups.map((g) => g.name)).toEqual(expect.arrayContaining(["raw", "stg", "mart"]));
    const ordersLayout = layout.nodeMap.get("raw.orders")!;
    expect(ordersLayout.expanded).toBe(true);
    expect(ordersLayout.columnPorts.get("amount")).toBeDefined();

    const collapsed = computeLayout(SAMPLE_GRAPH.nodes, SAMPLE_GRAPH.edges, {
      direction: "TB",
      groupBySchema: true,
      collapsedSchemas: new Set(["raw"]),
      expandedNodes: new Set(),
    });
    expect(collapsed.nodeMap.get("schema::raw")?.isGroupNode).toBe(true);

    const svg = exportLayoutToSvg(
      layout,
      {
        selectedId: "raw.orders",
        hoveredId: null,
        hoveredCol: null,
        droppedIds: new Set(),
        cycleIds: new Set(),
        mainDb: "",
        highlightCycles: false,
        showColumnEdges: true,
        columnTrace: null,
        pathTrace: null,
      },
      true,
    );
    expect(svg).toContain("<svg");
    expect(svg).toContain("raw_orders");
  });

  it("highlights SQL and Jinja tokens and renders Mermaid", () => {
    const tokens = tokenizeSql("SELECT * FROM {{ ref('stg_orders') }} -- note");
    expect(tokens.some((t) => t.kind === "kw" && t.text === "SELECT")).toBe(true);
    expect(tokens.some((t) => t.kind === "jinja")).toBe(true);
    expect(tokens.some((t) => t.kind === "cmt")).toBe(true);

    const mmd = renderMermaid(SAMPLE_GRAPH, "LR");
    expect(mmd).toContain("flowchart LR");
  });

  it("lazy-loads the standalone viewer template and embeds graph payload", async () => {
    const html = await renderStandaloneHtml(SAMPLE_GRAPH, {
      title: "Lazy Export Check",
      theme: "dark",
    });
    expect(html).toContain("<title>Lazy Export Check</title>");
    expect(html).toContain("raw.orders");
    expect(html).toContain("mart.dm_exec@kpis");
    expect(html).not.toContain("__DATAFLOW_PAYLOAD__");
    expect(html).not.toContain("__TITLE__");
  });
});
