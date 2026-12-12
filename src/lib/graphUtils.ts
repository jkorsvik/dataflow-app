import type {
  ColumnLineageEdge,
  ColumnTraceResult,
  DataFlowGraph,
  Dialect,
  EdgeKind,
  EditState,
  FilterState,
  GraphEdge,
  GraphNode,
  GraphStats,
  LayoutDirection,
  NodeType,
  PathsBetweenResult,
} from "../types/graph";

export interface NodeTypeMeta {
  label: string;
  short: string;
  accent: string;
  tintDark: string;
  tintLight: string;
}

export const NODE_TYPE_META: Record<NodeType, NodeTypeMeta> = {
  table: {
    label: "Table",
    short: "TBL",
    accent: "#38bdf8",
    tintDark: "rgba(56, 189, 248, 0.14)",
    tintLight: "#e0f2fe",
  },
  view: {
    label: "View",
    short: "VW",
    accent: "#34d399",
    tintDark: "rgba(52, 211, 153, 0.14)",
    tintLight: "#d1fae5",
  },
  materialized_view: {
    label: "Mat View",
    short: "MV",
    accent: "#a78bfa",
    tintDark: "rgba(167, 139, 250, 0.15)",
    tintLight: "#ede9fe",
  },
  cte: {
    label: "CTE",
    short: "CTE",
    accent: "#fbbf24",
    tintDark: "rgba(251, 191, 36, 0.14)",
    tintLight: "#fef3c7",
  },
  datasource: {
    label: "DataSource",
    short: "DS",
    accent: "#2dd4bf",
    tintDark: "rgba(45, 212, 191, 0.14)",
    tintLight: "#ccfbf1",
  },
  wrapper: {
    label: "Wrapper",
    short: "WRP",
    accent: "#22d3ee",
    tintDark: "rgba(34, 211, 238, 0.14)",
    tintLight: "#cffafe",
  },
  base_view: {
    label: "Base View",
    short: "BV",
    accent: "#60a5fa",
    tintDark: "rgba(96, 165, 250, 0.15)",
    tintLight: "#dbeafe",
  },
  dbt_model: {
    label: "dbt Model",
    short: "MDL",
    accent: "#fb923c",
    tintDark: "rgba(251, 146, 60, 0.15)",
    tintLight: "#ffedd5",
  },
  dbt_source: {
    label: "dbt Source",
    short: "SRC",
    accent: "#10b981",
    tintDark: "rgba(16, 185, 129, 0.14)",
    tintLight: "#d1fae5",
  },
  dbt_seed: {
    label: "dbt Seed",
    short: "SED",
    accent: "#a3e635",
    tintDark: "rgba(163, 230, 53, 0.14)",
    tintLight: "#ecfccb",
  },
  dbt_snapshot: {
    label: "dbt Snapshot",
    short: "SNP",
    accent: "#c084fc",
    tintDark: "rgba(192, 132, 252, 0.15)",
    tintLight: "#f3e8ff",
  },
  dbt_exposure: {
    label: "dbt Exposure",
    short: "EXP",
    accent: "#f472b6",
    tintDark: "rgba(244, 114, 182, 0.15)",
    tintLight: "#fce7f3",
  },
  dbt_metric: {
    label: "dbt Metric",
    short: "MET",
    accent: "#facc15",
    tintDark: "rgba(250, 204, 21, 0.14)",
    tintLight: "#fef9c3",
  },
  dbt_semantic_model: {
    label: "Semantic Model",
    short: "SEM",
    accent: "#818cf8",
    tintDark: "rgba(129, 140, 248, 0.15)",
    tintLight: "#e0e7ff",
  },
  external: {
    label: "External",
    short: "EXT",
    accent: "#94a3b8",
    tintDark: "rgba(148, 163, 184, 0.14)",
    tintLight: "#f1f5f9",
  },
  unknown: {
    label: "Unknown",
    short: "?",
    accent: "#64748b",
    tintDark: "rgba(100, 116, 139, 0.14)",
    tintLight: "#f1f5f9",
  },
};

export interface EdgeKindMeta {
  label: string;
  color: string;
  dash: number[];
}

export const EDGE_KIND_META: Record<EdgeKind, EdgeKindMeta> = {
  dependency: { label: "Dependency", color: "#64748b", dash: [] },
  foreign_key: { label: "Foreign Key", color: "#818cf8", dash: [6, 4] },
  implementation: { label: "Implements", color: "#a855f7", dash: [3, 4] },
  wrapper_source: { label: "Wrapper Source", color: "#2dd4bf", dash: [] },
  association: { label: "Association", color: "#fb7185", dash: [6, 3] },
  dbt_ref: { label: "dbt ref()", color: "#fb923c", dash: [] },
  dbt_source: { label: "dbt source()", color: "#10b981", dash: [] },
  dbt_exposure: { label: "Exposure", color: "#f472b6", dash: [5, 3] },
  description: { label: "Doc Link", color: "#94a3b8", dash: [2, 3] },
};

export const TRANSFORM_COLORS: Record<string, string> = {
  direct: "#38bdf8",
  expression: "#f59e0b",
  aggregation: "#a855f7",
  join_key: "#10b981",
};

export function nodeSchemaKey(node: GraphNode): string {
  if (node.type === "cte") return "";
  return [node.database, node.schema].filter(Boolean).join(".");
}

export function buildAdjacency(
  nodes: Pick<GraphNode, "id">[],
  edges: Pick<GraphEdge, "source" | "target">[],
): { down: Map<string, Set<string>>; up: Map<string, Set<string>> } {
  const valid = new Set(nodes.map((n) => n.id));
  const down = new Map<string, Set<string>>();
  const up = new Map<string, Set<string>>();
  for (const id of valid) {
    down.set(id, new Set());
    up.set(id, new Set());
  }
  for (const e of edges) {
    if (e.source !== e.target && valid.has(e.source) && valid.has(e.target)) {
      down.get(e.source)!.add(e.target);
      up.get(e.target)!.add(e.source);
    }
  }
  return { down, up };
}

export function bfsLineage(
  adj: Map<string, Set<string>>,
  startId: string,
  maxDepth: number | null = null,
): Set<string> {
  const visited = new Set<string>();
  const queue: [string, number][] = [[startId, 0]];
  let head = 0;
  while (head < queue.length) {
    const [cur, depth] = queue[head++];
    if (maxDepth !== null && depth >= maxDepth) continue;
    const neighbors = adj.get(cur);
    if (!neighbors) continue;
    for (const nxt of neighbors) {
      if (nxt !== startId && !visited.has(nxt)) {
        visited.add(nxt);
        queue.push([nxt, depth + 1]);
      }
    }
  }
  return visited;
}

export function getAncestors(
  graph: DataFlowGraph,
  nodeId: string,
  maxDepth: number | null = null,
): Set<string> {
  const { up } = buildAdjacency(graph.nodes, graph.edges);
  return up.has(nodeId) ? bfsLineage(up, nodeId, maxDepth) : new Set();
}

export function getDescendants(
  graph: DataFlowGraph,
  nodeId: string,
  maxDepth: number | null = null,
): Set<string> {
  const { down } = buildAdjacency(graph.nodes, graph.edges);
  return down.has(nodeId) ? bfsLineage(down, nodeId, maxDepth) : new Set();
}

export function pathsBetween(
  graph: DataFlowGraph,
  startId: string,
  endId: string,
): PathsBetweenResult {
  const valid = new Set(graph.nodes.map((n) => n.id));
  if (!valid.has(startId) || !valid.has(endId)) {
    return { node_ids: [], edges: [] };
  }
  if (startId === endId) {
    return { node_ids: [startId], edges: [] };
  }
  const { down, up } = buildAdjacency(graph.nodes, graph.edges);
  const forward = bfsLineage(down, startId, null);
  forward.add(startId);
  if (!forward.has(endId)) {
    return { node_ids: [], edges: [] };
  }
  const backward = bfsLineage(up, endId, null);
  backward.add(endId);
  const onPath = new Set([...forward].filter((id) => backward.has(id)));
  const edges = graph.edges.filter((e) => onPath.has(e.source) && onPath.has(e.target));
  return {
    node_ids: [...onPath].sort(),
    edges,
  };
}

export function traceColumnLineage(
  graph: DataFlowGraph,
  nodeId: string,
  columnName: string,
): ColumnTraceResult {
  const targetCol = columnName.trim();
  if (!targetCol) {
    return { origin: [nodeId, columnName], nodes: [[nodeId, columnName]], edges: [] };
  }
  const pairKey = (nid: string, col: string) => `${nid}\0${col.toLowerCase()}`;
  const canonicalCol = (nid: string, col: string): string => {
    const n = graph.nodes.find((x) => x.id === nid);
    const match = n?.columns?.find((c) => c.name.toLowerCase() === col.toLowerCase());
    return match ? match.name : col;
  };

  const originCol = canonicalCol(nodeId, targetCol);
  const visitedNodes = new Map<string, [string, string]>();
  visitedNodes.set(pairKey(nodeId, originCol), [nodeId, originCol]);

  const edgeKeys = new Set<string>();
  const collectedEdges: ColumnLineageEdge[] = [];

  const recordEdge = (e: ColumnLineageEdge) => {
    const ek = `${e.source}\0${e.source_column.toLowerCase()}\0${e.target}\0${e.target_column.toLowerCase()}\0${e.transform}`;
    if (!edgeKeys.has(ek)) {
      edgeKeys.add(ek);
      collectedEdges.push(e);
    }
  };

  // Backward trace (upstream origins)
  const upSeen = new Set<string>([pairKey(nodeId, originCol)]);
  const upQueue: [string, string][] = [[nodeId, originCol]];
  while (upQueue.length > 0) {
    const [curNode, curCol] = upQueue.shift()!;
    const curLow = curCol.toLowerCase();
    for (const e of graph.edges) {
      if (e.target !== curNode) continue;
      for (const m of e.column_lineage ?? []) {
        if (m.target_column.toLowerCase() !== curLow) continue;
        const srcCol = canonicalCol(e.source, m.source_column);
        const pk = pairKey(e.source, srcCol);
        visitedNodes.set(pk, [e.source, srcCol]);
        recordEdge({
          source: e.source,
          source_column: srcCol,
          target: e.target,
          target_column: canonicalCol(e.target, m.target_column),
          transform: m.transform || "direct",
        });
        if (!upSeen.has(pk)) {
          upSeen.add(pk);
          upQueue.push([e.source, srcCol]);
        }
      }
    }
  }

  // Forward trace (downstream impacts)
  const downSeen = new Set<string>([pairKey(nodeId, originCol)]);
  const downQueue: [string, string][] = [[nodeId, originCol]];
  while (downQueue.length > 0) {
    const [curNode, curCol] = downQueue.shift()!;
    const curLow = curCol.toLowerCase();
    for (const e of graph.edges) {
      if (e.source !== curNode) continue;
      for (const m of e.column_lineage ?? []) {
        if (m.source_column.toLowerCase() !== curLow) continue;
        const tgtCol = canonicalCol(e.target, m.target_column);
        const pk = pairKey(e.target, tgtCol);
        visitedNodes.set(pk, [e.target, tgtCol]);
        recordEdge({
          source: e.source,
          source_column: canonicalCol(e.source, m.source_column),
          target: e.target,
          target_column: tgtCol,
          transform: m.transform || "direct",
        });
        if (!downSeen.has(pk)) {
          downSeen.add(pk);
          downQueue.push([e.target, tgtCol]);
        }
      }
    }
  }

  return {
    origin: [nodeId, originCol],
    nodes: [...visitedNodes.values()],
    edges: collectedEdges,
  };
}

export function findCycles(nodes: GraphNode[], edges: GraphEdge[]): string[][] {
  const { down } = buildAdjacency(nodes, edges);
  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const sccs: string[][] = [];

  const strongconnect = (v: string) => {
    indices.set(v, index);
    lowlink.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);
    for (const w of down.get(v) ?? []) {
      if (!indices.has(w)) {
        strongconnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }
    if (lowlink.get(v) === indices.get(v)) {
      const comp: string[] = [];
      while (stack.length > 0) {
        const w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
        if (w === v) break;
      }
      if (comp.length > 1) {
        comp.sort();
        sccs.push(comp);
      }
    }
  };

  for (const id of [...down.keys()].sort()) {
    if (!indices.has(id)) strongconnect(id);
  }
  return sccs;
}

export function computeGraphStats(nodes: GraphNode[], edges: GraphEdge[]): GraphStats {
  const { down, up } = buildAdjacency(nodes, edges);
  const databases: Record<string, number> = {};
  const types: Record<string, number> = {};
  const roots: string[] = [];
  const leaves: string[] = [];
  const orphans: string[] = [];

  for (const n of nodes) {
    const db = nodeSchemaKey(n);
    if (db) databases[db] = (databases[db] ?? 0) + 1;
    types[n.type] = (types[n.type] ?? 0) + 1;
    const inDeg = up.get(n.id)?.size ?? 0;
    const outDeg = down.get(n.id)?.size ?? 0;
    if (inDeg === 0 && outDeg === 0) orphans.push(n.id);
    else if (inDeg === 0) roots.push(n.id);
    else if (outDeg === 0) leaves.push(n.id);
  }

  return {
    node_count: nodes.length,
    edge_count: edges.length,
    databases,
    types,
    roots: roots.sort(),
    leaves: leaves.sort(),
    orphans: orphans.sort(),
    cycles: findCycles(nodes, edges),
  };
}

export function applyEditsToGraph(graph: DataFlowGraph, edits: EditState): DataFlowGraph {
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  for (const added of edits.addedNodes) {
    if (!nodeMap.has(added.id)) {
      nodeMap.set(added.id, added);
    }
  }
  const removedPairs = new Set(edits.removedEdges.map((e) => `${e.source}-->${e.target}`));
  const edges: GraphEdge[] = [];
  const seenEdges = new Set<string>();
  for (const e of [...graph.edges, ...edits.addedEdges]) {
    if (!nodeMap.has(e.source) || !nodeMap.has(e.target) || e.source === e.target) continue;
    if (removedPairs.has(`${e.source}-->${e.target}`)) continue;
    const ek = `${e.source}-->${e.target}:${e.kind}`;
    if (!seenEdges.has(ek)) {
      seenEdges.add(ek);
      edges.push(e);
    }
  }
  const nodes = [...nodeMap.values()];
  return {
    ...graph,
    nodes,
    edges,
    stats: computeGraphStats(nodes, edges),
  };
}

export function filterAndFocusGraph(
  graph: DataFlowGraph,
  filters: FilterState,
  focusIds: string[],
  depth: number | null,
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const allowed = new Set<string>();
  for (const n of graph.nodes) {
    if (!filters.showCtes && n.type === "cte") continue;
    if (filters.types.length > 0 && !filters.types.includes(n.type)) continue;
    if (filters.database) {
      const db = nodeSchemaKey(n) || n.database || n.schema;
      if (db !== filters.database) continue;
    }
    if (filters.folder && !n.folder.startsWith(filters.folder)) continue;
    allowed.add(n.id);
  }

  let nodes = graph.nodes.filter((n) => allowed.has(n.id));
  let edges = graph.edges.filter((e) => allowed.has(e.source) && allowed.has(e.target));

  if (focusIds.length > 0) {
    const { down, up } = buildAdjacency(nodes, edges);
    const keep = new Set<string>();
    for (const fid of focusIds) {
      if (!allowed.has(fid)) continue;
      keep.add(fid);
      for (const a of bfsLineage(up, fid, depth)) keep.add(a);
      for (const d of bfsLineage(down, fid, depth)) keep.add(d);
    }
    nodes = nodes.filter((n) => keep.has(n.id));
    edges = edges.filter((e) => keep.has(e.source) && keep.has(e.target));
  }

  if (filters.hideOrphans) {
    const connected = new Set<string>();
    for (const e of edges) {
      if (e.source !== e.target) {
        connected.add(e.source);
        connected.add(e.target);
      }
    }
    nodes = nodes.filter((n) => connected.has(n.id));
    edges = edges.filter((e) => connected.has(e.source) && connected.has(e.target));
  }

  return { nodes, edges };
}

export function computeDropScript(
  graph: DataFlowGraph,
  targets: string[],
  options: { cascade?: boolean; includeDependents?: boolean; dialect?: Dialect } = {},
): string {
  const cascade = options.cascade ?? false;
  const includeDependents = options.includeDependents ?? true;
  const dialect = options.dialect ?? graph.dialect;

  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  const resolved = targets.filter((t) => nodeMap.has(t));

  const lines: string[] = [
    `-- DataFlow DROP script (${dialect}) — reverse topological order`,
    `-- Requested targets: ${targets.join(", ")}`,
  ];

  if (resolved.length === 0) {
    lines.push("-- No objects marked for DROP.");
    return lines.join("\n");
  }

  const dropSet = new Set<string>(resolved);
  if (includeDependents) {
    const { down } = buildAdjacency(graph.nodes, graph.edges);
    for (const tid of resolved) {
      for (const d of bfsLineage(down, tid, null)) {
        const dn = nodeMap.get(d);
        if (
          dn &&
          !["cte", "dbt_exposure", "dbt_metric", "dbt_semantic_model"].includes(dn.type)
        ) {
          dropSet.add(d);
        }
      }
    }
  }

  const subNodes = [...dropSet].map((id) => nodeMap.get(id)!).filter(Boolean);
  const { down: subDown } = buildAdjacency(subNodes, graph.edges);
  const inDeg = new Map<string, number>();
  for (const n of subNodes) inDeg.set(n.id, 0);
  for (const [, vs] of subDown) {
    for (const v of vs) inDeg.set(v, (inDeg.get(v) ?? 0) + 1);
  }
  const queue = subNodes
    .map((n) => n.id)
    .filter((id) => (inDeg.get(id) ?? 0) === 0)
    .sort();
  const topo: string[] = [];
  while (queue.length > 0) {
    const u = queue.shift()!;
    topo.push(u);
    for (const v of subDown.get(u) ?? []) {
      const next = (inDeg.get(v) ?? 0) - 1;
      inDeg.set(v, next);
      if (next === 0) {
        queue.push(v);
        queue.sort();
      }
    }
  }

  const seen = new Set(topo);
  const remaining = subNodes.map((n) => n.id).filter((id) => !seen.has(id)).sort();
  if (remaining.length > 0) {
    lines.push(`-- WARNING: Dependency cycle detected among: ${remaining.join(", ")}`);
    topo.push(...remaining);
  }

  const suffix = cascade && dialect !== "mysql" && dialect !== "tsql" ? " CASCADE" : "";
  for (const id of topo.reverse()) {
    const node = nodeMap.get(id);
    if (!node) continue;
    let kw = "TABLE";
    if (node.type === "datasource") kw = "DATASOURCE";
    else if (node.type === "wrapper") kw = "WRAPPER";
    else if (node.type === "materialized_view" && dialect !== "snowflake") kw = "MATERIALIZED VIEW";
    else if (node.type === "view" || node.type === "dbt_model" || node.type === "base_view") kw = "VIEW";
    lines.push(`DROP ${kw} IF EXISTS ${node.full_name}${suffix};`);
  }

  return lines.join("\n");
}

export function renderMermaid(
  graph: DataFlowGraph,
  direction: LayoutDirection = "LR",
): string {
  const safeId = (raw: string) => "n_" + raw.replace(/[^a-zA-Z0-9_]/g, "_");
  const lines = [`flowchart ${direction}`];
  for (const n of graph.nodes) {
    const lbl = n.label.replace(/"/g, "'");
    const mid = safeId(n.id);
    if (n.type === "table" || n.type === "dbt_seed" || n.type === "datasource") {
      lines.push(`  ${mid}[("${lbl}")]`);
    } else if (n.type === "cte" || n.type === "wrapper") {
      lines.push(`  ${mid}{{"${lbl}"}}`);
    } else if (
      n.type === "materialized_view" ||
      n.type === "dbt_snapshot" ||
      n.type === "dbt_semantic_model"
    ) {
      lines.push(`  ${mid}[["${lbl}"]]`);
    } else if (n.type === "dbt_exposure" || n.type === "dbt_metric") {
      lines.push(`  ${mid}(["${lbl}"])`);
    } else {
      lines.push(`  ${mid}["${lbl}"]`);
    }
  }
  for (const e of graph.edges) {
    if (e.source === e.target) continue;
    const arrow = e.kind === "foreign_key" || e.kind === "association" ? "-.->" : "-->";
    lines.push(`  ${safeId(e.source)} ${arrow} ${safeId(e.target)}`);
  }
  return lines.join("\n");
}
