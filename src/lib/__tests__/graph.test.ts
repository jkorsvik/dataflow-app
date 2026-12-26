import { describe, expect, it } from "vitest";
import { computeLayout } from "../../canvas/layout";
import { exportLayoutToSvg } from "../../canvas/svgExport";
import { renderStandaloneHtml } from "../exportHtml";
import { searchNodes } from "../fuzzy";
import {
  applyEditsToGraph,
  computeDropScript,
  computeHiddenNeighborCounts,
  filterAndFocusGraph,
  getAdaptiveGraphDefaults,
  getAncestors,
  getDescendants,
  getNodeDisplayMeta,
  getNodeMaterialization,
  getNodeObjectClass,
  isPersistentAutoMaterialization,
  isVirtualMaterialization,
  MATERIALIZATION_META,
  NODE_TYPE_META,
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

describe("enterprise scale clustering, dbt object classification, and dual-depth focus", () => {
  function makeDbtScaleGraph(nodeCount = 155): DataFlowGraph {
    const layers = ["source", "staging", "raw_vault", "business_vault", "mart"];
    const prefixes = ["raw_", "stg_", "rv_", "bv_", "mart_"];
    const mats = ["", "view", "table", "incremental", "materialized_view"];
    const nodes = Array.from({ length: nodeCount }, (_, i) => {
      const layerIdx = Math.min(layers.length - 1, Math.floor((i * layers.length) / nodeCount));
      const domainIdx = i % 5;
      const layer = layers[layerIdx];
      const prefix = prefixes[layerIdx];
      const name = `${prefix}dom${domainIdx}_${i}`;
      return {
        id: layerIdx === 0 ? `source.bank.core.${name}` : `model.bank.${name}`,
        label: name,
        full_name: `${layer}.${name}`,
        type: (layerIdx === 0 ? "dbt_source" : "dbt_model") as DataFlowGraph["nodes"][number]["type"],
        database: "dwh",
        schema: layer,
        folder: `${layer}/domain_${domainIdx}`,
        definition: "SELECT 1",
        description: "",
        tags: [],
        columns: [{ name: "id", data_type: "STRING", is_pk: true, is_fk: false, description: "" }],
        metadata: mats[layerIdx] ? { materialized: mats[layerIdx], layer } : { layer },
      };
    });

    const edges: DataFlowGraph["edges"] = [];
    const perLayer = Math.floor(nodeCount / layers.length);
    for (let i = perLayer; i < nodeCount; i++) {
      const upIdx = Math.max(0, i - perLayer);
      edges.push({
        source: nodes[upIdx].id,
        target: nodes[i].id,
        kind: upIdx < perLayer ? "dbt_source" : "dbt_ref",
      });
      if (i % 7 === 0 && i >= perLayer * 2) {
        edges.push({
          source: nodes[i - perLayer * 2].id,
          target: nodes[i].id,
          kind: "dbt_ref",
        });
      }
    }

    return {
      version: "2.1",
      source: "scale_test",
      dialect: "dbt",
      nodes,
      edges,
      warnings: [],
      stats: {
        node_count: nodes.length,
        edge_count: edges.length,
        databases: {},
        types: {},
        roots: [],
        leaves: [],
        orphans: [],
        cycles: [],
      },
    };
  }

  it("classifies Data Vault, Staging, Ephemeral, and Dimensional dbt models consistently", () => {
    const make = (label: string, mat = "", schema = "") => ({
      id: `model.bank.${label}`,
      label,
      full_name: schema ? `${schema}.${label}` : label,
      type: "dbt_model" as const,
      database: "",
      schema,
      folder: "",
      definition: null,
      description: "",
      tags: [],
      columns: [],
      metadata: mat ? { materialized: mat } : {},
    });

    const rv = make("rv_likviditet_seg_aggr", "TABLE", "vault");
    expect(getNodeObjectClass(rv)).toBe("raw_vault");
    expect(getNodeMaterialization(rv)).toBe("table");
    expect(getNodeDisplayMeta(rv).classMeta.short).toBe("RV");

    expect(getNodeObjectClass(make("stg_accounts", "view"))).toBe("staging");
    expect(getNodeObjectClass(make("bv_liquidity", "incremental"))).toBe("business_vault");
    expect(getNodeObjectClass(make("helper_node", "ephemeral"))).toBe("intermediate");
    expect(getNodeObjectClass(make("dim_account", "table"))).toBe("dimension");
    expect(getNodeObjectClass(make("fct_tx", "incremental"))).toBe("fact");
    expect(getNodeObjectClass(make("mart_liquidity", "materialized_view"))).toBe("mart");

    const smallDefaults = getAdaptiveGraphDefaults(SAMPLE_GRAPH);
    expect(smallDefaults.showCtes).toBe(true);
    expect(smallDefaults.groupBy).toBe("none");
    expect(smallDefaults.collapsedGroups.size).toBe(0);

    const scaleGraph = makeDbtScaleGraph(155);
    const largeDefaults = getAdaptiveGraphDefaults(scaleGraph);
    expect(largeDefaults.showCtes).toBe(false);
    expect(largeDefaults.groupBy).toBe("folder");
    expect(largeDefaults.collapsedGroups.size).toBeGreaterThanOrEqual(5);
  });

  it("lays out 155 nodes cleanly with macro cluster pipes, waypoints, spatial index, and bounded height", () => {
    const scaleGraph = makeDbtScaleGraph(155);

    const clustered = computeLayout(scaleGraph.nodes, scaleGraph.edges, {
      direction: "LR",
      groupBySchema: false,
      groupBy: "layer",
      collapsedSchemas: new Set(["source", "staging", "raw_vault", "business_vault", "mart"]),
      expandedNodes: new Set(),
    });
    expect(clustered.nodes.length).toBeLessThanOrEqual(10);
    expect(clustered.nodes.every((n) => n.isCluster)).toBe(true);
    expect(clustered.edges.some((e) => (e.weight ?? 1) > 1)).toBe(true);

    const flat = computeLayout(scaleGraph.nodes, scaleGraph.edges, {
      direction: "LR",
      groupBySchema: false,
      groupBy: "none",
      collapsedSchemas: new Set(),
      expandedNodes: new Set(),
    });
    expect(flat.nodes).toHaveLength(155);
    expect(flat.spatialIndex.size).toBeGreaterThan(0);
    expect(flat.edges.some((e) => (e.waypoints?.length ?? 0) > 0)).toBe(true);
    expect(flat.height).toBeLessThan(6000);

    // Verify no pair of nodes overlaps
    for (let i = 0; i < flat.nodes.length; i++) {
      const a = flat.nodes[i];
      for (let j = i + 1; j < flat.nodes.length; j++) {
        const b = flat.nodes[j];
        const overlap =
          a.x < b.x + b.width &&
          a.x + a.width > b.x &&
          a.y < b.y + b.height &&
          a.y + a.height > b.y;
        expect(overlap).toBe(false);
      }
    }

    const expandedLayered = computeLayout(scaleGraph.nodes, scaleGraph.edges, {
      direction: "LR",
      groupBySchema: false,
      groupBy: "layer",
      collapsedSchemas: new Set(),
      expandedNodes: new Set(),
    });
    expect(expandedLayered.nodes).toHaveLength(155);
    expect(expandedLayered.groups.length).toBeGreaterThanOrEqual(4);
    expect(expandedLayered.groups.every((g) => !g.collapsed)).toBe(true);
    expect(expandedLayered.height).toBeLessThan(2600);

    for (let i = 0; i < expandedLayered.groups.length; i++) {
      const a = expandedLayered.groups[i];
      for (let j = i + 1; j < expandedLayered.groups.length; j++) {
        const b = expandedLayered.groups[j];
        const overlap =
          a.x < b.x + b.width &&
          a.x + a.width > b.x &&
          a.y < b.y + b.height &&
          a.y + a.height > b.y;
        expect(overlap).toBe(false);
      }
    }

    for (let i = 0; i < expandedLayered.nodes.length; i++) {
      const a = expandedLayered.nodes[i];
      for (let j = i + 1; j < expandedLayered.nodes.length; j++) {
        const b = expandedLayered.nodes[j];
        const overlap =
          a.x < b.x + b.width &&
          a.x + a.width > b.x &&
          a.y < b.y + b.height &&
          a.y + a.height > b.y;
        expect(overlap).toBe(false);
      }
    }
  });

  it("supports dual up/down focus depths, hidden frontier counts, and dbt materialization DROP scripts", () => {
    const chainGraph: DataFlowGraph = {
      ...SAMPLE_GRAPH,
      nodes: [
        { ...SAMPLE_GRAPH.nodes[0], id: "a", label: "a", full_name: "raw.a", type: "dbt_source" },
        { ...SAMPLE_GRAPH.nodes[0], id: "b", label: "stg_b", full_name: "stg.stg_b", type: "dbt_model", metadata: { materialized: "view" } },
        { ...SAMPLE_GRAPH.nodes[0], id: "c", label: "int_c", full_name: "int.int_c", type: "dbt_model", metadata: { materialized: "ephemeral" } },
        { ...SAMPLE_GRAPH.nodes[0], id: "d", label: "mart_d", full_name: "mart.mart_d", type: "dbt_model", metadata: { materialized: "materialized_view" } },
      ],
      edges: [
        { source: "a", target: "b", kind: "dbt_source" },
        { source: "b", target: "c", kind: "dbt_ref" },
        { source: "c", target: "d", kind: "dbt_ref" },
      ],
    };

    const focused = filterAndFocusGraph(
      chainGraph,
      {
        showCtes: true,
        hideOrphans: false,
        highlightCycles: false,
        types: [],
        database: "",
        folder: "",
        mainDb: "",
        layout: "LR",
        groupBySchema: false,
        showColumnEdges: false,
        zenMode: false,
      },
      ["c"],
      { upDepth: 1, downDepth: 1 },
    );
    expect(focused.nodes.map((n) => n.id)).toEqual(["b", "c", "d"]);
    const hidden = computeHiddenNeighborCounts(
      chainGraph,
      new Set(focused.nodes.map((n) => n.id)),
    );
    expect(hidden.get("b")).toEqual({ up: 1, down: 0 });

    const withFrontier = filterAndFocusGraph(
      chainGraph,
      {
        showCtes: true,
        hideOrphans: false,
        highlightCycles: false,
        types: [],
        database: "",
        folder: "",
        mainDb: "",
        layout: "LR",
        groupBySchema: false,
        showColumnEdges: false,
        zenMode: false,
      },
      ["c"],
      { upDepth: 1, downDepth: 1 },
      new Set(["a"]),
    );
    expect(withFrontier.nodes.map((n) => n.id)).toEqual(["a", "b", "c", "d"]);

    const dropSql = computeDropScript(chainGraph, ["b"], { dialect: "postgres" });
    expect(dropSql).toContain("DROP MATERIALIZED VIEW IF EXISTS mart.mart_d;");
    expect(dropSql).toContain("DROP VIEW IF EXISTS stg.stg_b;");
    expect(dropSql).not.toContain("int.int_c");
  });

  it("supports extended object types, materialization exclusions, visual flags, and multi-dialect DROP scripts", () => {
    for (const nt of [
      "dynamic_table",
      "function",
      "procedure",
      "stream",
      "task",
      "stage",
      "dbt_analysis",
      "dbt_saved_query",
    ] as const) {
      expect(NODE_TYPE_META[nt]).toBeDefined();
    }
    for (const mat of [
      "dynamic_table",
      "streaming_table",
      "microbatch",
      "transient_table",
      "temp_table",
      "temp_view",
      "secure_view",
      "external_table",
      "foreign_table",
      "iceberg_table",
      "unlogged_table",
      "interface_view",
      "materialized_table",
      "remote_table",
      "summary",
      "analysis",
      "saved_query",
      "table_function",
      "macro",
      "procedure",
      "stream",
      "task",
      "stage",
    ]) {
      expect(MATERIALIZATION_META[mat]).toBeDefined();
    }

    expect(isVirtualMaterialization("ephemeral")).toBe(true);
    expect(isVirtualMaterialization("temp_table")).toBe(true);
    expect(isVirtualMaterialization("transient_table")).toBe(true);
    expect(isVirtualMaterialization("table")).toBe(false);
    expect(isPersistentAutoMaterialization("dynamic_table")).toBe(true);
    expect(isPersistentAutoMaterialization("streaming_table")).toBe(true);
    expect(isPersistentAutoMaterialization("incremental")).toBe(true);
    expect(isPersistentAutoMaterialization("summary")).toBe(true);
    expect(isPersistentAutoMaterialization("view")).toBe(false);

    const extGraph: DataFlowGraph = {
      ...SAMPLE_GRAPH,
      dialect: "snowflake",
      nodes: [
        {
          id: "raw.st1",
          label: "st1",
          full_name: "raw.st1",
          type: "stage",
          database: "",
          schema: "raw",
          folder: "",
          definition: null,
          description: "",
          tags: [],
          metadata: { materialized: "stage" },
        },
        {
          id: "raw.sm1",
          label: "sm1",
          full_name: "raw.sm1",
          type: "stream",
          database: "",
          schema: "raw",
          folder: "",
          definition: null,
          description: "",
          tags: [],
          metadata: { materialized: "stream" },
        },
        {
          id: "gold.dt1",
          label: "dt1",
          full_name: "gold.dt1",
          type: "dynamic_table",
          database: "",
          schema: "gold",
          folder: "",
          definition: null,
          description: "",
          tags: [],
          metadata: { materialized: "dynamic_table", target_lag: "1 minute" },
        },
        {
          id: "gold.mv1",
          label: "mv1",
          full_name: "gold.mv1",
          type: "materialized_view",
          database: "",
          schema: "gold",
          folder: "",
          definition: null,
          description: "",
          tags: [],
          metadata: { materialized: "materialized_view" },
        },
        {
          id: "gold.anl1",
          label: "anl1",
          full_name: "gold.anl1",
          type: "dbt_analysis",
          database: "",
          schema: "gold",
          folder: "",
          definition: null,
          description: "",
          tags: [],
          metadata: { materialized: "analysis" },
        },
      ],
      edges: [
        { source: "raw.st1", target: "raw.sm1", kind: "dependency" },
        { source: "raw.sm1", target: "gold.dt1", kind: "dependency" },
        { source: "gold.dt1", target: "gold.mv1", kind: "dependency" },
        { source: "gold.mv1", target: "gold.anl1", kind: "dependency" },
      ],
    };

    const filtered = filterAndFocusGraph(
      extGraph,
      {
        showCtes: true,
        hideOrphans: false,
        highlightCycles: false,
        types: [],
        excludedMaterializations: ["analysis", "stage"],
        database: "",
        folder: "",
        mainDb: "",
        layout: "LR",
        groupBySchema: false,
        showColumnEdges: false,
        zenMode: false,
      },
      [],
      null,
    );
    expect(filtered.nodes.map((n) => n.id)).toEqual(["raw.sm1", "gold.dt1", "gold.mv1"]);

    const sfDrop = computeDropScript(extGraph, ["raw.st1"], { dialect: "snowflake" });
    expect(sfDrop).toContain("DROP MATERIALIZED VIEW IF EXISTS gold.mv1;");
    expect(sfDrop).toContain("DROP DYNAMIC TABLE IF EXISTS gold.dt1;");
    expect(sfDrop).toContain("DROP STREAM IF EXISTS raw.sm1;");
    expect(sfDrop).toContain("DROP STAGE IF EXISTS raw.st1;");
    expect(sfDrop).not.toContain("anl1");

    const denodoGraph: DataFlowGraph = {
      ...extGraph,
      dialect: "denodo",
      nodes: [
        { ...extGraph.nodes[0], id: "dm.iv1", full_name: "dm.iv1", type: "view", metadata: { materialized: "interface_view" } },
        { ...extGraph.nodes[0], id: "dm.sm1", full_name: "dm.sm1", type: "dynamic_table", metadata: { materialized: "summary" } },
        { ...extGraph.nodes[0], id: "dm.mt1", full_name: "dm.mt1", type: "table", metadata: { materialized: "materialized_table" } },
      ],
      edges: [],
    };
    const vqlDrop = computeDropScript(denodoGraph, ["dm.iv1", "dm.sm1", "dm.mt1"], { dialect: "denodo" });
    expect(vqlDrop).toContain("DROP INTERFACE VIEW IF EXISTS dm.iv1;");
    expect(vqlDrop).toContain("DROP SUMMARY IF EXISTS dm.sm1;");
    expect(vqlDrop).toContain("DROP MATERIALIZED TABLE IF EXISTS dm.mt1;");
  });
});

