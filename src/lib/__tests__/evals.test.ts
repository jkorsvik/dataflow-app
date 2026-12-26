import { describe, expect, it } from "vitest";
import { computeLayout } from "../../canvas/layout";
import {
  computeArchitectureMatrix,
  computeSchemaCoupling,
  getLensLegendEntries,
  resolveNodeLensColor,
} from "../architectureMetrics";
import {
  computeBlastRadiusMap,
  filterAndFocusGraph,
  nodeClusterKey,
} from "../graphUtils";
import { getSavedViewPresets } from "../presets";
import { evaluateSelector, isSelectorSyntax } from "../selectors";
import type {
  ColorLens,
  DataFlowGraph,
  EdgeKind,
  FilterState,
  FolderDepth,
  GraphEdge,
  GraphNode,
  GroupByMode,
} from "../../types/graph";

const BASE_FILTERS: FilterState = {
  showCtes: true,
  hideOrphans: false,
  highlightCycles: false,
  types: [],
  classes: [],
  excludedClasses: [],
  materializations: [],
  databases: [],
  excludedDatabases: [],
  schemas: [],
  excludedSchemas: [],
  folders: [],
  excludedFolders: [],
  tags: [],
  excludedTags: [],
  owners: [],
  packages: [],
  accesses: [],
  selectorQuery: "",
  database: "",
  folder: "",
  mainDb: "",
  layout: "LR",
  groupBy: "none",
  groupBySchema: false,
  folderDepth: 0,
  edgeMode: "strict",
  colorLens: "layer",
  semanticZoom: false,
  showColumnEdges: false,
  zenMode: false,
};

function countOverlaps(boxes: { x: number; y: number; width: number; height: number }[]): number {
  let count = 0;
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i];
    for (let j = i + 1; j < boxes.length; j++) {
      const b = boxes[j];
      const overlap =
        a.x < b.x + b.width &&
        a.x + a.width > b.x &&
        a.y < b.y + b.height &&
        a.y + a.height > b.y;
      if (overlap) count++;
    }
  }
  return count;
}

/**
 * Deterministic 1,000-node enterprise multi-database synthetic warehouse
 * matching real-world layered dbt patterns + known governance violations.
 */
export function makeEnterpriseMegaWarehouse(totalNodes = 1000): {
  graph: DataFlowGraph;
  expectedLayerSkips: [string, string][];
  expectedBackwards: [string, string][];
  expectedCycleSchemas: [string, string];
} {
  const layerDefs = [
    {
      prefix: "src",
      nodeType: "dbt_source",
      mat: "table",
      db: "raw_lake",
      schemas: ["raw_payments", "raw_core", "raw_crm"],
      weight: 0.15,
    },
    {
      prefix: "stg",
      nodeType: "dbt_model",
      mat: "view",
      db: "analytics_core",
      schemas: ["stg_payments", "stg_core", "stg_crm"],
      weight: 0.2,
    },
    {
      prefix: "int",
      nodeType: "dbt_model",
      mat: "ephemeral",
      db: "analytics_core",
      schemas: ["int_payments", "int_core", "int_risk"],
      weight: 0.2,
    },
    {
      prefix: "fct",
      nodeType: "dbt_model",
      mat: "incremental",
      db: "analytics_core",
      schemas: ["dwh_facts", "dwh_ledger"],
      weight: 0.16,
    },
    {
      prefix: "mart",
      nodeType: "dbt_model",
      mat: "table",
      db: "bi_serving",
      schemas: ["mart_finance", "mart_risk", "mart_growth"],
      weight: 0.19,
    },
    {
      prefix: "exp",
      nodeType: "dbt_exposure",
      mat: "exposure",
      db: "bi_serving",
      schemas: ["bi_dashboards"],
      weight: 0.1,
    },
  ] as const;

  const domains = [
    { group: "payments", owner: "@team-payments" },
    { group: "core_banking", owner: "@team-core" },
    { group: "risk_compliance", owner: "@team-risk" },
    { group: "growth", owner: "@team-growth" },
  ];

  // Allocate exact counts summing to totalNodes
  const counts = layerDefs.map((l) => Math.floor(l.weight * totalNodes));
  let assigned = counts.reduce((a, b) => a + b, 0);
  let idx = 0;
  while (assigned < totalNodes) {
    counts[idx % counts.length]++;
    assigned++;
    idx++;
  }

  const nodes: GraphNode[] = [];
  const layerBuckets: string[][] = [];

  for (let li = 0; li < layerDefs.length; li++) {
    const def = layerDefs[li];
    const bucket: string[] = [];
    for (let i = 0; i < counts[li]; i++) {
      const dom = domains[(i + li) % domains.length];
      const schema = def.schemas[i % def.schemas.length];
      const subArea = `sub_${i % 3}`;
      const num = String(i).padStart(3, "0");
      const name = `${def.prefix}_${dom.group.slice(0, 3)}_${num}`;
      const id = `model.${def.db}.${schema}.${name}`;
      const tags = [i % 4 === 0 ? "sox" : "daily", i % 5 === 0 ? "pii" : "core"];
      if (i % 9 === 0) tags.push("deprecated");
      const access = li >= 4 ? "public" : li === 2 ? "private" : "protected";

      nodes.push({
        id,
        label: name,
        full_name: `${def.db}.${schema}.${name}`,
        type: def.nodeType,
        database: def.db,
        schema,
        folder: `/models/${dom.group}/${def.prefix}/${subArea}/${name}.sql`,
        definition: `SELECT * FROM upstream_${li}`,
        description: `Synthetic benchmark model ${name}`,
        tags,
        columns: [
          { name: "entity_id", data_type: "STRING", is_pk: true, is_fk: false, description: "" },
          { name: "metric_val", data_type: "NUMERIC", is_pk: false, is_fk: false, description: "" },
        ],
        metadata: {
          materialized: def.mat,
          group: dom.group,
          owner: dom.owner,
          package: "mega_bank_analytics",
          access,
        },
      });
      bucket.push(id);
    }
    layerBuckets.push(bucket);
  }

  const edgeSet = new Set<string>();
  const edges: GraphEdge[] = [];
  const addEdge = (source: string, target: string, kind: EdgeKind = "dbt_ref") => {
    if (source === target) return;
    const k = `${source}\0${target}`;
    if (edgeSet.has(k)) return;
    edgeSet.add(k);
    edges.push({ source, target, kind });
  };

  // Forward layer-to-layer DAG (~1,900 deterministic edges)
  for (let li = 1; li < layerBuckets.length; li++) {
    const prev = layerBuckets[li - 1];
    const curr = layerBuckets[li];
    for (let i = 0; i < curr.length; i++) {
      const target = curr[i];
      addEdge(prev[i % prev.length], target);
      addEdge(prev[(i * 7 + 3) % prev.length], target);
    }
  }

  // Add hub fan-out edges within monotonic forward layers for blast radius gradient
  const hubSource = layerBuckets[1][0];
  for (let i = 0; i < Math.min(25, layerBuckets[2].length); i++) {
    addEdge(hubSource, layerBuckets[2][i]);
  }

  // Inject 2 intentional layer_skip violations: source -> mart
  const martFinanceNodes = nodes.filter((n) => n.schema === "mart_finance");
  const martRiskNodes = nodes.filter((n) => n.schema === "mart_risk");
  const expectedLayerSkips: [string, string][] = [
    [layerBuckets[0][0], martFinanceNodes[0].id],
    [layerBuckets[0][1], martRiskNodes[0].id],
  ];
  for (const [s, t] of expectedLayerSkips) {
    addEdge(s, t, "dbt_source");
  }

  // Inject 1 intentional backward_flow violation: mart -> staging (same DB/different branch)
  const martGrowthNodes = nodes.filter((n) => n.schema === "mart_growth");
  const stgCrmNodes = nodes.filter((n) => n.schema === "stg_crm");
  const expectedBackwards: [string, string][] = [[martGrowthNodes[0].id, stgCrmNodes[0].id]];
  for (const [s, t] of expectedBackwards) {
    addEdge(s, t, "dbt_ref");
  }

  // Inject 1 mutual schema cycle inside mart layer: bi_serving.mart_finance <-> bi_serving.mart_risk
  addEdge(martFinanceNodes[1].id, martRiskNodes[1].id);
  addEdge(martRiskNodes[2].id, martFinanceNodes[2].id);

  return {
    graph: {
      version: "2.1",
      source: "synthetic_mega_warehouse",
      dialect: "dbt",
      nodes,
      edges,
      warnings: [],
      stats: {
        node_count: nodes.length,
        edge_count: edges.length,
        databases: { raw_lake: counts[0], analytics_core: counts[1] + counts[2] + counts[3], bi_serving: counts[4] + counts[5] },
        types: { dbt_source: counts[0], dbt_model: totalNodes - counts[0] - counts[5], dbt_exposure: counts[5] },
        roots: [],
        leaves: [],
        orphans: [],
        cycles: [],
      },
    },
    expectedLayerSkips,
    expectedBackwards,
    expectedCycleSchemas: ["bi_serving.mart_finance", "bi_serving.mart_risk"],
  };
}

describe("multi-level architecture quantitative evaluation suite", () => {
  const mega = makeEnterpriseMegaWarehouse(1000);
  const { graph } = mega;

  it("lays out 1,000-node mega-warehouse cleanly under latency budget with zero overlap across all clustering modes", () => {
    const configs: { mode: GroupByMode; folderDepth?: FolderDepth }[] = [
      { mode: "database" },
      { mode: "schema" },
      { mode: "folder", folderDepth: 1 },
      { mode: "folder", folderDepth: 2 },
      { mode: "layer" },
    ];

    for (const cfg of configs) {
      const collapsed = new Set<string>();
      for (const n of graph.nodes) {
        const ck = nodeClusterKey(n, cfg.mode, cfg.folderDepth ?? 0);
        if (ck) collapsed.add(ck);
      }

      const t0 = performance.now();
      const layout = computeLayout(graph.nodes, graph.edges, {
        direction: "LR",
        groupBySchema: cfg.mode === "schema",
        groupBy: cfg.mode,
        folderDepth: cfg.folderDepth ?? 0,
        collapsedSchemas: collapsed,
        expandedNodes: new Set(),
      });
      const elapsedMs = performance.now() - t0;

      expect(elapsedMs).toBeLessThan(1000);
      expect(layout.nodes.length).toBeGreaterThan(0);
      expect(layout.nodes.every((n) => n.isCluster)).toBe(true);
      expect(countOverlaps(layout.nodes)).toBe(0);
      expect(layout.width).toBeGreaterThan(0);
      expect(layout.height).toBeGreaterThan(0);
      const aspect = Math.max(layout.width / layout.height, layout.height / layout.width);
      expect(aspect).toBeLessThan(12);
    }

    // Also test partially expanded drilldown view (~190 nodes inside mart layer)
    const martSubset = filterAndFocusGraph(
      graph,
      { ...BASE_FILTERS, classes: ["mart"] },
      [],
      null,
    );
    const tDrill = performance.now();
    const martLayout = computeLayout(martSubset.nodes, martSubset.edges, {
      direction: "LR",
      groupBySchema: true,
      groupBy: "schema",
      collapsedSchemas: new Set(),
      expandedNodes: new Set(),
    });
    expect(performance.now() - tDrill).toBeLessThan(1000);
    expect(countOverlaps(martLayout.nodes)).toBe(0);
    expect(countOverlaps(martLayout.groups)).toBe(0);
  });

  it("computes exact transitive bridging without false positives when intermediate layers are hidden", () => {
    // Micro verification for exact hop count and zero false links across disconnected branches
    const micro: DataFlowGraph = {
      ...graph,
      nodes: [
        { ...graph.nodes[0], id: "s1", label: "s1", full_name: "raw.s1", type: "dbt_source" },
        { ...graph.nodes[1], id: "a", label: "stg_a", full_name: "stg.stg_a", type: "dbt_model" },
        { ...graph.nodes[1], id: "b", label: "int_b", full_name: "int.int_b", type: "dbt_model" },
        { ...graph.nodes[4], id: "m1", label: "mart_1", full_name: "mart.mart_1", type: "dbt_model" },
        { ...graph.nodes[0], id: "s2", label: "s2", full_name: "raw.s2", type: "dbt_source" },
        { ...graph.nodes[1], id: "c", label: "stg_c", full_name: "stg.stg_c", type: "dbt_model" },
        { ...graph.nodes[4], id: "m2", label: "mart_2", full_name: "mart.mart_2", type: "dbt_model" },
      ],
      edges: [
        { source: "s1", target: "a", kind: "dbt_source" },
        { source: "a", target: "b", kind: "dbt_ref" },
        { source: "b", target: "m1", kind: "dbt_ref" },
        { source: "s2", target: "c", kind: "dbt_source" },
        { source: "c", target: "m2", kind: "dbt_ref" },
      ],
    };

    const bridgedMicro = filterAndFocusGraph(
      micro,
      { ...BASE_FILTERS, classes: ["source", "mart"], edgeMode: "bridge" },
      [],
      null,
    );
    expect(bridgedMicro.nodes.map((n) => n.id).sort()).toEqual(["m1", "m2", "s1", "s2"]);
    expect(bridgedMicro.bridgedEdgeCount).toBe(2);
    const pairs = bridgedMicro.edges.map((e) => `${e.source}->${e.target}`).sort();
    expect(pairs).toEqual(["s1->m1", "s2->m2"]);
    const s1Edge = bridgedMicro.edges.find((e) => e.source === "s1");
    expect(s1Edge?.bridged?.hops).toBe(3);
    expect(s1Edge?.bridged?.sampleVia.length).toBeGreaterThan(0);
    const s2Edge = bridgedMicro.edges.find((e) => e.source === "s2");
    expect(s2Edge?.bridged?.hops).toBe(2);

    // Scale verification on 1,000-node mega-warehouse hiding staging/intermediate/fact
    const bridgedMega = filterAndFocusGraph(
      graph,
      { ...BASE_FILTERS, classes: ["source", "mart", "exposure"], edgeMode: "bridge" },
      [],
      null,
    );
    expect(bridgedMega.bridgedEdgeCount).toBeGreaterThan(20);
    expect(bridgedMega.edges.some((e) => e.bridged)).toBe(true);
  });

  it("includes exact ±1 boundary stubs while enforcing MAX_BOUNDARY_STUBS cap", () => {
    const finFilter: FilterState = {
      ...BASE_FILTERS,
      schemas: ["bi_serving.mart_finance"],
      edgeMode: "boundary",
    };
    const res = filterAndFocusGraph(graph, finFilter, [], null);
    expect(res.boundaryIds.size).toBeGreaterThan(0);
    expect(res.boundaryIds.size).toBeLessThanOrEqual(80);
    for (const bid of res.boundaryIds) {
      const node = graph.nodes.find((n) => n.id === bid)!;
      expect(`${node.database}.${node.schema}`).not.toBe("bi_serving.mart_finance");
      const touchesFinance = graph.edges.some(
        (e) =>
          (e.source === bid &&
            graph.nodes.find((n) => n.id === e.target)?.schema === "mart_finance") ||
          (e.target === bid &&
            graph.nodes.find((n) => n.id === e.source)?.schema === "mart_finance"),
      );
      expect(touchesFinance).toBe(true);
    }

    // Hub with 120 external neighbors triggers MAX_BOUNDARY_STUBS = 80 cap
    const hubNodes: GraphNode[] = [
      { ...graph.nodes[0], id: "center", label: "center", full_name: "core.center", schema: "core" },
      ...Array.from({ length: 120 }, (_, i) => ({
        ...graph.nodes[0],
        id: `ext_${i}`,
        label: `ext_${i}`,
        full_name: `ext.ext_${i}`,
        schema: "ext",
      })),
    ];
    const hubGraph: DataFlowGraph = {
      ...graph,
      nodes: hubNodes,
      edges: Array.from({ length: 120 }, (_, i) => ({
        source: `ext_${i}`,
        target: "center",
        kind: "dbt_ref",
      })),
    };
    const capped = filterAndFocusGraph(
      hubGraph,
      { ...BASE_FILTERS, schemas: ["raw_lake.core"], edgeMode: "boundary" },
      [],
      null,
    );
    expect(capped.boundaryIds.size).toBe(80);
  });

  it("evaluates 16 composable dbt and facet selectors accurately and reports invalid syntax", () => {
    const sampleInt = graph.nodes.find((n) => n.label.startsWith("int_"))!;
    const stgHub = graph.nodes.find(
      (n) => n.label.startsWith("stg_") && n.label.endsWith("_000"),
    )!;

    expect(isSelectorSyntax("schema:mart_finance")).toBe(true);
    expect(isSelectorSyntax(`+${stgHub.label}+`)).toBe(true);
    expect(isSelectorSyntax("plain_search")).toBe(false);

    // 1. +model (ancestors + self)
    const upOnly = evaluateSelector(graph, `+${sampleInt.label}`);
    expect(upOnly.valid).toBe(true);
    expect(upOnly.matchedIds.has(sampleInt.id)).toBe(true);
    expect(upOnly.matchedIds.size).toBeGreaterThan(1);

    // 2. model+ (self + descendants)
    const downOnly = evaluateSelector(graph, `${stgHub.label}+`);
    expect(downOnly.valid).toBe(true);
    expect(downOnly.matchedIds.size).toBeGreaterThan(20);

    // 3. +model+ (hourglass)
    const both = evaluateSelector(graph, `+${sampleInt.label}+`);
    expect(both.valid).toBe(true);
    expect(both.matchedIds.size).toBeGreaterThanOrEqual(upOnly.matchedIds.size);

    // 4. 1+model+2 (bounded hops)
    const bounded = evaluateSelector(graph, `1+${sampleInt.label}+2`);
    expect(bounded.valid).toBe(true);
    expect(bounded.matchedIds.size).toBeLessThanOrEqual(both.matchedIds.size);

    // 5. schema:
    const sRes = evaluateSelector(graph, "schema:mart_finance");
    expect(sRes.valid && sRes.matchedIds.size).toBeGreaterThan(40);

    // 6. db:
    const dbRes = evaluateSelector(graph, "db:bi_serving");
    expect(dbRes.valid && dbRes.matchedIds.size).toBe(290);

    // 7. folder:
    const fRes = evaluateSelector(graph, "folder:models/payments/stg");
    expect(fRes.valid && fRes.matchedIds.size).toBe(50);

    // 8. layer: & class:
    const lRes = evaluateSelector(graph, "layer:mart");
    const cRes = evaluateSelector(graph, "class:source");
    expect(lRes.valid && lRes.matchedIds.size).toBe(190);
    expect(cRes.valid && cRes.matchedIds.size).toBe(150);

    // 9. mat:
    const matRes = evaluateSelector(graph, "mat:incremental");
    expect(matRes.valid && matRes.matchedIds.size).toBe(160);

    // 10. tag:
    const expectedSox = graph.nodes.filter((n) => n.tags.includes("sox")).length;
    const tagRes = evaluateSelector(graph, "tag:sox");
    expect(tagRes.valid && tagRes.matchedIds.size).toBe(expectedSox);

    // 11. owner:
    const expectedRisk = graph.nodes.filter((n) => n.metadata?.owner === "@team-risk").length;
    const ownRes = evaluateSelector(graph, "owner:@team-risk");
    expect(ownRes.valid && ownRes.matchedIds.size).toBe(expectedRisk);

    // 12. group:
    const expectedPayments = graph.nodes.filter((n) => n.metadata?.group === "payments").length;
    const grpRes = evaluateSelector(graph, "group:payments");
    expect(grpRes.valid && grpRes.matchedIds.size).toBe(expectedPayments);

    // 13. pkg:
    const pkgRes = evaluateSelector(graph, "pkg:mega_bank_analytics");
    expect(pkgRes.valid && pkgRes.matchedIds.size).toBe(1000);

    // 14. access:
    const accRes = evaluateSelector(graph, "access:public");
    expect(accRes.valid && accRes.matchedIds.size).toBe(290);

    // 15. wildcards * and ?
    const starRes = evaluateSelector(graph, "fct_*");
    const qmRes = evaluateSelector(graph, "stg_pay_00?");
    expect(starRes.valid && starRes.matchedIds.size).toBe(160);
    expect(qmRes.valid && qmRes.matchedIds.size).toBeGreaterThanOrEqual(1);
    expect(qmRes.matchedIds.size).toBeLessThanOrEqual(10);

    // 16. exclusion -token
    const exclRes = evaluateSelector(graph, "layer:mart -tag:deprecated");
    expect(exclRes.valid).toBe(true);
    expect(exclRes.matchedIds.size).toBeLessThan(190);
    for (const nid of exclRes.matchedIds) {
      const node = graph.nodes.find((n) => n.id === nid)!;
      expect(node.tags).not.toContain("deprecated");
    }

    // 17. invalid syntax reporting
    const badKey = evaluateSelector(graph, "nonexistent_key:foo");
    expect(badKey.valid).toBe(false);
    expect(badKey.error).toContain("Unknown selector key");

    const danglingDash = evaluateSelector(graph, "-");
    expect(danglingDash.valid).toBe(false);
    expect(danglingDash.error).toBeTruthy();
  });

  it("conserves 100% of nodes in Architecture Matrix across schema, database, and domain axes", () => {
    const blastMap = computeBlastRadiusMap(graph);
    const axes: ("schema" | "database" | "domain")[] = ["schema", "database", "domain"];

    for (const axis of axes) {
      const m = computeArchitectureMatrix(graph, graph.nodes, graph.edges, axis, blastMap);
      expect(m.totalNodes).toBe(1000);

      let cellSum = 0;
      const seen = new Set<string>();
      for (const cell of m.cells.values()) {
        cellSum += cell.nodes.length;
        for (const n of cell.nodes) seen.add(n.id);
      }
      expect(cellSum).toBe(1000);
      expect(seen.size).toBe(1000);

      const rowSum = [...m.rowTotals.values()].reduce((a, b) => a + b, 0);
      const colSum = [...m.colTotals.values()].reduce((a, b) => a + b, 0);
      expect(rowSum).toBe(1000);
      expect(colSum).toBe(1000);
      expect(m.cellLinks.size).toBeGreaterThan(0);
    }
  });

  it("achieves 100% violation recall and strict top-hub ordering in Schema Coupling audit", () => {
    const blastMap = computeBlastRadiusMap(graph);
    const coupling = computeSchemaCoupling(graph, graph.nodes, graph.edges, "schema", blastMap);

    const skips = coupling.violations.filter((v) => v.kind === "layer_skip");
    const backs = coupling.violations.filter((v) => v.kind === "backward_flow");
    const cycles = coupling.violations.filter((v) => v.kind === "schema_cycle");

    expect(skips).toHaveLength(mega.expectedLayerSkips.length);
    for (const [s, t] of mega.expectedLayerSkips) {
      expect(skips.some((v) => v.sourceId === s && v.targetId === t)).toBe(true);
    }

    expect(backs).toHaveLength(mega.expectedBackwards.length);
    for (const [s, t] of mega.expectedBackwards) {
      expect(backs.some((v) => v.sourceId === s && v.targetId === t)).toBe(true);
    }

    expect(cycles.some((c) => c.sourceBucket === mega.expectedCycleSchemas[0] && c.targetBucket === mega.expectedCycleSchemas[1])).toBe(true);

    // Top hubs strictly sorted descending by blastCount
    expect(coupling.topHubs.length).toBeGreaterThan(5);
    for (let i = 1; i < coupling.topHubs.length; i++) {
      expect(coupling.topHubs[i - 1].blastCount).toBeGreaterThanOrEqual(coupling.topHubs[i].blastCount);
    }
  });

  it("generates 8 valid ViewPresets and non-empty legend entries across all 6 ColorLenses", () => {
    const presets = getSavedViewPresets(graph);
    expect(presets).toHaveLength(8);
    expect(presets.some((p) => p.id === "materialization_lens")).toBe(true);

    for (const preset of presets) {
      const patched: FilterState = { ...BASE_FILTERS, ...preset.patch };
      const res = filterAndFocusGraph(graph, patched, [], null);
      expect(res.nodes.length).toBeGreaterThan(0);
    }

    const blastMap = computeBlastRadiusMap(graph);
    let maxBlast = 1;
    for (const v of blastMap.values()) if (v > maxBlast) maxBlast = v;

    const lenses: ColorLens[] = [
      "layer",
      "schema",
      "database",
      "materialization",
      "blast_radius",
      "owner",
    ];
    for (const lens of lenses) {
      const legend = getLensLegendEntries(graph.nodes, lens, blastMap, maxBlast);
      expect(legend.length).toBeGreaterThan(0);
      expect(resolveNodeLensColor(graph.nodes[0], lens, blastMap, maxBlast)).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
  });

  it("supports strategy/lang/cache selectors, materialization matrix conservation, and avoids coupling false positives", () => {
    const mixed: DataFlowGraph = {
      version: "2.1",
      source: "mixed_sql",
      dialect: "snowflake",
      nodes: [
        {
          id: "raw.s3_stage",
          label: "s3_stage",
          full_name: "raw.s3_stage",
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
          id: "raw.ev_stream",
          label: "ev_stream",
          full_name: "raw.ev_stream",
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
          id: "silver.tsk_load",
          label: "tsk_load",
          full_name: "silver.tsk_load",
          type: "task",
          database: "",
          schema: "silver",
          folder: "",
          definition: null,
          description: "",
          tags: [],
          metadata: { materialized: "task", schedule: "5 MINUTE" },
        },
        {
          id: "gold.fct_orders",
          label: "fct_orders",
          full_name: "gold.fct_orders",
          type: "table",
          database: "",
          schema: "gold",
          folder: "",
          definition: null,
          description: "",
          tags: [],
          metadata: { materialized: "incremental", incremental_strategy: "merge" },
        },
        {
          id: "gold.py_score",
          label: "py_score",
          full_name: "gold.py_score",
          type: "dbt_model",
          database: "",
          schema: "gold",
          folder: "",
          definition: null,
          description: "",
          tags: [],
          metadata: { materialized: "table", language: "python", cache_mode: "full" },
        },
        {
          id: "silver.stg_a",
          label: "stg_a",
          full_name: "silver.stg_a",
          type: "dbt_model",
          database: "",
          schema: "silver",
          folder: "",
          definition: null,
          description: "",
          tags: [],
          metadata: { materialized: "view", layer: "staging" },
        },
        {
          id: "silver.snp_a",
          label: "snp_a",
          full_name: "silver.snp_a",
          type: "dbt_snapshot",
          database: "",
          schema: "silver",
          folder: "",
          definition: null,
          description: "",
          tags: [],
          metadata: { materialized: "snapshot", layer: "snapshot", snapshot_strategy: "timestamp" },
        },
      ],
      edges: [
        { source: "raw.s3_stage", target: "raw.ev_stream", kind: "dependency" },
        { source: "raw.ev_stream", target: "silver.tsk_load", kind: "dependency" },
        { source: "silver.tsk_load", target: "gold.fct_orders", kind: "dependency" },
        { source: "gold.fct_orders", target: "gold.py_score", kind: "dependency" },
        { source: "silver.stg_a", target: "silver.snp_a", kind: "dbt_ref" },
      ],
      warnings: [],
      stats: {
        node_count: 7,
        edge_count: 5,
        databases: {},
        types: {},
        roots: [],
        leaves: [],
        orphans: [],
        cycles: [],
      },
    };

    expect([...evaluateSelector(mixed, "strategy:merge").matchedIds]).toEqual(["gold.fct_orders"]);
    expect([...evaluateSelector(mixed, "strategy:timestamp").matchedIds]).toEqual(["silver.snp_a"]);
    expect([...evaluateSelector(mixed, "lang:python").matchedIds]).toEqual(["gold.py_score"]);
    expect(evaluateSelector(mixed, "lang:sql").matchedIds.has("silver.stg_a")).toBe(true);
    expect([...evaluateSelector(mixed, "cache:full").matchedIds]).toEqual(["gold.py_score"]);

    // Materialization matrix conserves 100% of nodes
    const matMatrix = computeArchitectureMatrix(
      mixed,
      mixed.nodes,
      mixed.edges,
      "schema",
      undefined,
      "materialization",
    );
    expect(matMatrix.colAxis).toBe("materialization");
    expect(matMatrix.totalNodes).toBe(7);
    const totalInCells = [...matMatrix.cells.values()].reduce((acc, c) => acc + c.nodes.length, 0);
    expect(totalInCells).toBe(7);

    // Zero false-positive layer_skip / backward_flow on SQL pipeline & staging -> snapshot
    const coupling = computeSchemaCoupling(mixed, mixed.nodes, mixed.edges, "schema");
    expect(coupling.violations.filter((v) => v.kind === "layer_skip")).toHaveLength(0);
    expect(coupling.violations.filter((v) => v.kind === "backward_flow")).toHaveLength(0);

    // Legend formats materialization labels cleanly
    const matLegend = getLensLegendEntries(mixed.nodes, "materialization");
    expect(matLegend.some((l) => l.label === "Incremental")).toBe(true);
    expect(matLegend.some((l) => l.label === "Stream")).toBe(true);
  });
});
