import { DIALECT_OPTIONS, type DataFlowGraph, type Dialect, type GraphNode } from "../types/graph";
import {
  buildAdjacency,
  computeGraphStats,
  EDGE_KIND_META,
  getNodeOwner,
  NODE_TYPE_META,
} from "./graphUtils";
import { csv } from "./lineageAnalysis";

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const string = (value: unknown): value is string => typeof value === "string";
const nonempty = (value: unknown): value is string => string(value) && Boolean(value.trim());
const known = (catalog: object, name: unknown) =>
  string(name) && Object.prototype.hasOwnProperty.call(catalog, name);

/** Version 2.0 exports may omit metadata, lists and all column information.
 * Fill only missing fields, then apply the same validation as for new files. */
function legacyDefaults(value: unknown): unknown {
  if (
    !object(value) ||
    value.version !== "2.0" ||
    !Array.isArray(value.nodes) ||
    !Array.isArray(value.edges)
  )
    return value;
  return {
    source: "",
    warnings: [],
    ...value,
    nodes: value.nodes.map((node) =>
      object(node)
        ? {
            schema: "",
            database: "",
            folder: "",
            description: "",
            definition: null,
            tags: [],
            metadata: {},
            columns: [],
            ...node,
          }
        : node,
    ),
    edges: value.edges.map((edge) =>
      object(edge) ? { kind: "dependency", column_lineage: [], ...edge } : edge,
    ),
  };
}

/** Accept only a graph snapshot with valid object, edge and column references. */
export function parseSnapshot(input: unknown): DataFlowGraph {
  const value = legacyDefaults(input);
  if (
    !object(value) ||
    !string(value.version) ||
    !string(value.source) ||
    !nonempty(value.dialect) ||
    !Array.isArray(value.edges) ||
    !Array.isArray(value.nodes) ||
    !Array.isArray(value.warnings) ||
    !value.warnings.every(string)
  )
    throw new Error("Choose a graph exported with DataFlow’s Graph JSON option.");
  if (!["2.0", "2.1"].includes(value.version))
    throw new Error("Choose a DataFlow graph using schema 2.0 or 2.1.");
  if (!DIALECT_OPTIONS.some((d) => d.value === value.dialect))
    throw new Error("This graph uses an unsupported dialect.");
  const ids = new Set<string>();
  for (const node of value.nodes) {
    if (
      !object(node) ||
      !nonempty(node.id) ||
      !known(NODE_TYPE_META, node.type) ||
      ![node.full_name, node.label, node.schema, node.database, node.folder, node.description].every(
        string,
      ) ||
      !(node.definition === null || string(node.definition)) ||
      !Array.isArray(node.tags) ||
      !node.tags.every(string) ||
      !object(node.metadata) ||
      (node.columns !== undefined &&
        (!Array.isArray(node.columns) ||
          !node.columns.every(
            (column) =>
              object(column) &&
              nonempty(column.name) &&
              string(column.data_type) &&
              string(column.description) &&
              typeof column.is_pk === "boolean" &&
              typeof column.is_fk === "boolean",
          )))
    ) {
      throw new Error("This graph contains an invalid object or column.");
    }
    if (ids.has(node.id)) throw new Error("This graph contains duplicate object IDs.");
    ids.add(node.id);
  }
  for (const edge of value.edges) {
    if (
      !object(edge) ||
      !string(edge.source) ||
      !string(edge.target) ||
      !ids.has(edge.source) ||
      !ids.has(edge.target) ||
      !known(EDGE_KIND_META, edge.kind) ||
      edge.bridged ||
      (edge.column_lineage !== undefined &&
        (!Array.isArray(edge.column_lineage) ||
          !edge.column_lineage.every(
            (m) =>
              object(m) && nonempty(m.source_column) && nonempty(m.target_column) && nonempty(m.transform),
          )))
    ) {
      throw new Error("This graph contains an invalid link or column mapping.");
    }
  }
  const graph = value as unknown as DataFlowGraph;
  return { ...graph, stats: computeGraphStats(graph.nodes, graph.edges) };
}

export const STRUCTURE_SOURCE = "DataFlow (structure only)";

/** Whitelist graph fields for sharing. Identifiers, type information and
 * recorded relationships remain visible, including filtered-out objects. */
export function structureOnlyGraph(graph: DataFlowGraph): DataFlowGraph {
  const nodes = graph.nodes.map(({ id, label, full_name, type, database, schema, columns }) => ({
    id,
    label,
    full_name,
    type,
    database,
    schema,
    folder: "",
    description: "",
    definition: null,
    metadata: {},
    tags: [],
    columns: (columns ?? []).map(({ name, data_type, is_pk, is_fk }) => ({
      name,
      data_type,
      is_pk,
      is_fk,
      description: "",
    })),
  }));
  const edges = graph.edges.map(({ source, target, kind, column_lineage }) => ({
    source,
    target,
    kind,
    column_lineage: (column_lineage ?? []).map(({ source_column, target_column, transform }) => ({
      source_column,
      target_column,
      transform: ["direct", "expression", "aggregation", "join_key"].includes(transform)
        ? transform
        : "unknown",
    })),
  }));
  return {
    source: STRUCTURE_SOURCE,
    version: graph.version,
    dialect: graph.dialect,
    nodes,
    edges,
    warnings: graph.warnings.length
      ? ["Parser warnings were omitted. Some dependencies may be missing."]
      : [],
    stats: computeGraphStats(nodes, edges),
  };
}

export function usesStructureOnly(graph: DataFlowGraph) {
  return (
    graph.source === STRUCTURE_SOURCE &&
    graph.nodes.every(
      (n) => !n.definition && !n.description && !n.tags.length && !Object.keys(n.metadata).length,
    )
  );
}

export type ChangeKind = "added" | "removed" | "modified" | "downstream";
export interface Change {
  node: GraphNode;
  kind: ChangeKind;
  details: string[];
  before?: GraphNode;
  after?: GraphNode;
  /** Closest structural change in either real snapshot, never their union. */
  cause?: { origin: string; hops: number; snapshot: "baseline" | "current" };
}

function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (object(value))
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, ordered(value[k])]),
    );
  return value;
}
const signature = (value: unknown) => JSON.stringify(ordered(value));

function incoming(graph: DataFlowGraph) {
  const index = new Map<string, Map<string, string>>();
  for (const edge of graph.edges) {
    if (!index.has(edge.target)) index.set(edge.target, new Map());
    const mappings = (edge.column_lineage ?? [])
      .map((m) => JSON.stringify([m.source_column, m.target_column, m.transform]))
      .sort();
    index.get(edge.target)!.set(JSON.stringify([edge.source, edge.kind]), JSON.stringify(mappings));
  }
  return index;
}

/** Compare known parser spellings without rewriting displayed types or DDL.
 * A length, precision or scale change must still reach the impact report. */
function comparableType(type: string, dialect?: Dialect) {
  if (!dialect || dialect === "dbt" || dialect === "denodo") return type;
  if (/^(DECIMAL|NUMERIC|NUMBER)(?:\s*\(\s*\d+\s*(?:,\s*\d+\s*)?\))?$/i.test(type)) {
    if (/^NUMBER/i.test(type) && dialect !== "snowflake") return type;
    const compact = type.toUpperCase().replace(/\s/g, "");
    return dialect === "snowflake" || dialect === "postgres"
      ? compact.replace(/^(NUMBER|NUMERIC)/, "DECIMAL")
      : compact;
  }
  return dialect === "snowflake"
    ? type.replace(/^TIMESTAMP_?(NTZ|LTZ|TZ)(?=\(|$)/i, "TIMESTAMP$1")
    : type;
}

function compareNode(
  before: GraphNode,
  after: GraphNode,
  dialect: Dialect | undefined,
  oldInputs = new Map<string, string>(),
  newInputs = new Map<string, string>(),
) {
  const details: string[] = [];
  if (before.type !== after.type) details.push(before.type + " → " + after.type);
  const sql = (node: GraphNode) => node.definition?.replace(/\r\n?/g, "\n").trim() ?? "";
  if (sql(before) !== sql(after)) details.push("Definition changed");
  if (before.full_name !== after.full_name) details.push(before.full_name + " → " + after.full_name);
  for (const key of new Set([...oldInputs.keys(), ...newInputs.keys()])) {
    const [source, kind] = JSON.parse(key);
    if (!oldInputs.has(key)) details.push("Added input " + source + " (" + kind + ")");
    else if (!newInputs.has(key)) details.push("Removed input " + source + " (" + kind + ")");
    else if (oldInputs.get(key) !== newInputs.get(key))
      details.push("Column mappings changed from " + source);
  }
  const oldCols = new Map(before.columns?.map((c) => [c.name, c]));
  const newCols = new Map(after.columns?.map((c) => [c.name, c]));
  const annotations: string[] = [];
  for (const name of new Set([...oldCols.keys(), ...newCols.keys()])) {
    const prev = oldCols.get(name);
    const next = newCols.get(name);
    if (!prev) details.push("Added column " + name);
    else if (!next) details.push("Removed column " + name);
    else {
      if (comparableType(prev.data_type, dialect) !== comparableType(next.data_type, dialect)) {
        details.push(
          name + " (" + (prev.data_type || "unknown") + " → " + (next.data_type || "unknown") + ")",
        );
      }
      if (prev.is_fk !== next.is_fk || prev.is_pk !== next.is_pk) details.push("Key changed on " + name);
      if (prev.description !== next.description) annotations.push("Description changed on " + name);
    }
  }
  if (
    oldCols.size === newCols.size &&
    [...oldCols.keys()].every((k) => newCols.has(k)) &&
    JSON.stringify([...oldCols.keys()]) !== JSON.stringify([...newCols.keys()])
  )
    details.push("Column order changed");
  const metadata = (node: GraphNode) =>
    signature([
      node.label,
      node.database,
      node.schema,
      node.folder,
      node.description,
      [...node.tags].sort(),
      node.metadata,
    ]);
  if (metadata(before) !== metadata(after)) annotations.push("Metadata changed");
  return { details: [...details, ...annotations], structural: Boolean(details.length) };
}

export function compareSnapshots(baseline: DataFlowGraph, current: DataFlowGraph): Change[] {
  // Match the fields actually present in the less detailed snapshot.
  if (usesStructureOnly(baseline) || usesStructureOnly(current)) {
    baseline = structureOnlyGraph(baseline);
    current = structureOnlyGraph(current);
  }
  const before = new Map(baseline.nodes.map((n) => [n.id, n]));
  const after = new Map(current.nodes.map((n) => [n.id, n]));
  const oldInputs = incoming(baseline);
  const newInputs = incoming(current);
  const changes = new Map<string, Change>();
  const seeds = new Set<string>();
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(id);
    const b = after.get(id);
    if (!a || !b) {
      changes.set(id, {
        node: (b ?? a)!,
        before: a,
        after: b,
        kind: b ? "added" : "removed",
        details: [b ? "New in current graph" : "Only in baseline"],
      });
      seeds.add(id);
      continue;
    }
    const diff = compareNode(
      a,
      b,
      baseline.dialect === current.dialect ? current.dialect : undefined,
      oldInputs.get(id),
      newInputs.get(id),
    );
    if (diff.details.length) {
      changes.set(id, { node: b, before: a, after: b, kind: "modified", details: diff.details });
      if (diff.structural) seeds.add(id);
    }
  }

  // Traverse each snapshot separately so removed and added edges cannot form
  // a path which never existed. Current wins ties at the same distance.
  for (const snapshot of ["current", "baseline"] as const) {
    const graph = snapshot === "current" ? current : baseline;
    const { down } = buildAdjacency(graph.nodes, graph.edges);
    const queue = [...seeds]
      .filter((id) => down.has(id))
      .sort()
      .map((origin) => ({ id: origin, origin, hops: 0 }));
    const seen = new Set(seeds);
    for (let i = 0; i < queue.length; i++) {
      const { id, origin, hops } = queue[i];
      for (const target of down.get(id) ?? []) {
        if (seen.has(target)) continue;
        seen.add(target);
        queue.push({ id: target, origin, hops: hops + 1 });
        const existing = changes.get(target);
        if (existing && (existing.kind !== "downstream" || existing.cause!.hops <= hops + 1)) continue;
        changes.set(target, {
          node: after.get(target)!,
          before: before.get(target),
          after: after.get(target),
          kind: "downstream",
          cause: { origin, hops: hops + 1, snapshot },
          details: [
            "Downstream of " + origin + " in " + snapshot + " (" + (hops + 1) + (hops ? " hops)" : " hop)"),
          ],
        });
      }
    }
  }
  const order: ChangeKind[] = ["modified", "added", "removed", "downstream"];
  return [...changes.values()].sort(
    (a, b) =>
      order.indexOf(a.kind) - order.indexOf(b.kind) ||
      (a.cause?.hops ?? 0) - (b.cause?.hops ?? 0) ||
      a.node.full_name.localeCompare(b.node.full_name),
  );
}

export function changesCsv(changes: Change[]) {
  return csv([
    ["status", "object", "name", "type", "owner", "details", "nearest_change", "hops", "snapshot"],
    ...changes.map(({ node, kind, details, cause }) => [
      kind,
      node.id,
      node.full_name,
      node.type,
      getNodeOwner(node),
      details.join(" · "),
      cause?.origin ?? "",
      cause?.hops ?? "",
      cause?.snapshot ?? "",
    ]),
  ]);
}
