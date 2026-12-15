import type {
  ColumnInfo,
  ColumnLineageEdge,
  ColumnTraceResult,
  DataFlowGraph,
  GraphEdge,
  GraphNode,
  PathsBetweenResult,
} from "../types/graph";
import { buildAdjacency, columnKey, getNodeOwner } from "./graphUtils";

export type Direction = "upstream" | "downstream";
export interface ImpactRow {
  node: GraphNode;
  hops: number;
  owner: string;
  /** One predecessor on a shortest path, stored instead of copying all paths. */
  via: string;
}

export interface ImpactReport {
  origin: string;
  direction: Direction;
  rows: ImpactRow[];
  byId: Map<string, ImpactRow>;
}

/** Use the source graph, never the filtered, bridged or grouped scene. */
export function impactReport(graph: DataFlowGraph, origin: string, direction: Direction): ImpactReport {
  const { up, down } = buildAdjacency(graph.nodes, graph.edges);
  const adjacency = direction === "upstream" ? up : down;
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const byId = new Map<string, ImpactRow>();
  const queue = [origin];
  for (let head = 0; head < queue.length; head++) {
    const via = queue[head];
    const hops = (byId.get(via)?.hops ?? 0) + 1;
    for (const id of [...(adjacency.get(via) ?? [])].sort()) {
      if (id === origin || byId.has(id)) continue;
      const node = nodes.get(id)!;
      byId.set(id, { node, hops, owner: getNodeOwner(node), via });
      queue.push(id);
    }
  }
  const rows = [...byId.values()].sort(
    (a, b) => a.hops - b.hops || a.node.full_name.localeCompare(b.node.full_name),
  );
  return { origin, direction, rows, byId };
}

export interface ImpactFilters {
  query?: string;
  type?: string;
  owner?: string;
  depth?: "direct" | "indirect" | "all";
}

export function filterImpact(rows: ImpactRow[], { query, type, owner, depth }: ImpactFilters) {
  const q = query?.trim().toLowerCase();
  return rows.filter(
    (row) =>
      (!type || row.node.type === type) &&
      (!owner || row.owner === owner) &&
      (depth !== "direct" || row.hops === 1) &&
      (depth !== "indirect" || row.hops > 1) &&
      (!q ||
        [row.node.id, row.node.full_name, row.node.label, row.owner, ...row.node.tags].some((value) =>
          value.toLowerCase().includes(q),
        )),
  );
}

/** Always return the path in data-flow order, including for upstream requests. */
export function impactPath(graph: DataFlowGraph, report: ImpactReport, id: string): PathsBetweenResult {
  if (!report.byId.has(id)) return { node_ids: [], edges: [] };
  const sequence = [id];
  while (id !== report.origin) {
    id = report.byId.get(id)!.via;
    sequence.push(id);
  }
  if (report.direction === "downstream") sequence.reverse();
  const next = new Map(sequence.slice(1).map((target, i) => [sequence[i], target]));
  const edges = graph.edges.filter((e) => next.get(e.source) === e.target);
  return { node_ids: sequence, edges, ordered: true };
}

export function mappingLabel(edge: ColumnLineageEdge) {
  switch (edge.transform) {
    case "direct":
      return edge.source_column.toLowerCase() === edge.target_column.toLowerCase()
        ? "Pass-through"
        : "Renamed";
    case "aggregation":
      return "Aggregation";
    case "expression":
      return "Expression";
    case "join_key":
      return "Join key";
    default:
      return "Unknown";
  }
}

export function edgeMappingLabel(edge: GraphEdge) {
  const mappings = edge.column_lineage ?? [];
  if (mappings.length !== 1) return mappings.length + " mappings";
  return mappingLabel({ ...mappings[0], source: edge.source, target: edge.target });
}

export interface TraceStep {
  direction: Direction;
  hops: number;
  edge: ColumnLineageEdge;
}

/** Retain all incoming mappings on forks and stop cycles at visited fields. */
export function traceSteps(trace: ColumnTraceResult, direction: Direction): TraceStep[] {
  const upstream = direction === "upstream";
  const from = (edge: ColumnLineageEdge) => columnKey(edge.source, edge.source_column);
  const to = (edge: ColumnLineageEdge) => columnKey(edge.target, edge.target_column);
  const links = new Map<string, ColumnLineageEdge[]>();
  for (const edge of trace.edges) {
    const id = upstream ? to(edge) : from(edge);
    if (!links.has(id)) links.set(id, []);
    links.get(id)!.push(edge);
  }
  const steps: TraceStep[] = [];
  const distances = new Map([[columnKey(...trace.origin), 0]]);
  for (const [current, depth] of distances) {
    for (const edge of links.get(current) ?? []) {
      const next = upstream ? from(edge) : to(edge);
      if (!distances.has(next)) distances.set(next, depth + 1);
      steps.push({ hops: depth + 1, direction, edge });
    }
  }
  return steps;
}

/** Build a temporary projection. Preserve source definitions in the inspector. */
export function traceScene(graph: DataFlowGraph, trace: ColumnTraceResult) {
  const columns = new Map<string, Map<string, string>>();
  for (const [id, name] of trace.nodes) {
    if (!columns.has(id)) columns.set(id, new Map());
    columns.get(id)!.set(name.toLowerCase(), name);
  }
  const nodes: GraphNode[] = [];
  for (const node of graph.nodes) {
    const fields = columns.get(node.id);
    if (!fields) continue;
    const known = new Map(node.columns?.map((column) => [column.name.toLowerCase(), column]));
    const projected: ColumnInfo[] = [];
    for (const [key, name] of fields) {
      projected.push(
        known.get(key) ?? { name, data_type: "", is_pk: false, is_fk: false, description: "" },
      );
    }
    nodes.push({ ...node, columns: projected });
  }
  const key = (e: ColumnLineageEdge) =>
    JSON.stringify([
      columnKey(e.source, e.source_column),
      columnKey(e.target, e.target_column),
      e.transform,
    ]);
  const selected = new Set(trace.edges.map(key));
  const edges: GraphEdge[] = [];
  for (const { source, target, kind, column_lineage } of graph.edges) {
    if (!columns.has(source) || !columns.has(target)) continue;
    const mappings = column_lineage?.filter((m) => selected.has(key({ source, target, ...m })));
    if (mappings?.length) edges.push({ source, target, kind, column_lineage: mappings });
  }
  return { nodes, edges };
}

/** Quote every field, including line breaks, and neutralise spreadsheet formulas. */
export function csv(rows: (string | number)[][]): string {
  return (
    rows
      .map((row) =>
        row
          .map((cell) => {
            const text = String(cell);
            const prefix =
              typeof cell === "string" && /^(?:[\t\n\r]|\s*[=+\-@＝＋－＠])/.test(text) ? "'" : "";
            return '"' + prefix + text.replace(/"/g, '""') + '"';
          })
          .join(","),
      )
      .join("\r\n") + "\r\n"
  );
}

export function impactCsv(report: ImpactReport, rows: ImpactRow[]) {
  return csv([
    ["origin", "direction", "object", "name", "type", "owner", "hops", "via"],
    ...rows.map(({ node, hops, owner, via }) => [
      report.origin,
      report.direction,
      node.id,
      node.full_name,
      node.type,
      owner,
      hops,
      via,
    ]),
  ]);
}

export function traceCsv(trace: ColumnTraceResult, steps: TraceStep[]) {
  return csv([
    [
      "origin",
      "column",
      "direction",
      "hop",
      "source",
      "source_column",
      "target",
      "target_column",
      "mapping",
    ],
    ...steps.map(({ direction, hops, edge }) => [
      ...trace.origin,
      direction,
      hops,
      edge.source,
      edge.source_column,
      edge.target,
      edge.target_column,
      mappingLabel(edge),
    ]),
  ]);
}
