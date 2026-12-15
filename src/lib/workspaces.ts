import { parseSnapshot } from "./snapshots";
import type { DataFlowGraph, DrillScopeItem, FilterState, FocusDepth, ViewMode } from "../types/graph";

export interface Workspace {
  id: string;
  label: string;
  savedAt?: number;
  graph: DataFlowGraph;
  filters?: FilterState;
  view?: ViewMode;
  selected?: string | null;
  trace?: [string, string];
  collapsed?: string[];
  expanded?: string[];
  autoExpand?: boolean;
  focus?: string[];
  depth?: FocusDepth;
  extra?: string[];
  drillScope?: DrillScopeItem[];
}

const key = "dataflow.workspaces.v1";

// Some local-file and non-HTTPS contexts omit randomUUID. Workspace IDs
// only need to stay unique across locally saved sessions.
export function workspaceId(): string {
  return crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join("-");
}

const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

function validFilters(filters: FilterState | undefined) {
  if (!filters || typeof filters !== "object" || !strings(filters.types)) return false;
  const lists = [
    filters.classes,
    filters.excludedClasses,
    filters.materializations,
    filters.databases,
    filters.excludedDatabases,
    filters.schemas,
    filters.excludedSchemas,
    filters.folders,
    filters.excludedFolders,
    filters.tags,
    filters.excludedTags,
    filters.owners,
    filters.packages,
    filters.accesses,
  ];
  return (
    lists.every((v) => v === undefined || strings(v)) &&
    [filters.database, filters.folder, filters.mainDb, filters.selectorQuery ?? ""].every(
      (v) => typeof v === "string",
    ) &&
    ["LR", "TB"].includes(filters.layout) &&
    ["none", "database", "schema", "folder", "layer"].includes(filters.groupBy ?? "none") &&
    ["layer", "schema", "database", "materialization", "blast_radius", "owner"].includes(
      filters.colorLens ?? "layer",
    ) &&
    ["strict", "bridge", "boundary"].includes(filters.edgeMode ?? "strict") &&
    [0, 1, 2].includes(filters.folderDepth ?? 0)
  );
}

/** Restore each entry independently. A damaged display preference must not make
 * the underlying snapshot, or unrelated workspaces, inaccessible. */
export function restoreWorkspace(input: unknown): Workspace | undefined {
  if (!input || typeof input !== "object") return;
  const data = input as Workspace;
  if (typeof data.id !== "string" || typeof data.label !== "string") return;
  let graph: DataFlowGraph;
  try {
    graph = parseSnapshot(data.graph);
  } catch {
    return;
  }
  if (!graph.nodes.length) return;
  const ids = new Set(graph.nodes.map((n) => n.id));
  const known = (id: string) => ids.has(id);
  const trace = data.trace;
  const depth = data.depth;
  const validDepth = (n: unknown) => n === null || (typeof n === "number" && Number.isInteger(n) && n >= 0);
  return {
    graph,
    id: data.id,
    label: data.label,
    savedAt:
      typeof data.savedAt === "number" && Number.isFinite(new Date(data.savedAt).valueOf())
        ? data.savedAt
        : undefined,
    filters: validFilters(data.filters) ? data.filters : undefined,
    view: data.view === "matrix" || data.view === "coupling" ? data.view : "graph",
    selected: data.selected && known(data.selected) ? data.selected : null,
    trace: strings(trace) && trace.length === 2 && known(trace[0]) ? trace : undefined,
    collapsed: strings(data.collapsed) ? data.collapsed : undefined,
    expanded: strings(data.expanded) ? data.expanded.filter(known) : [],
    autoExpand: data.autoExpand === true,
    focus: strings(data.focus) ? data.focus.filter(known) : [],
    depth: depth && validDepth(depth.upDepth) && validDepth(depth.downDepth) ? depth : undefined,
    extra: strings(data.extra) ? data.extra.filter(known) : [],
    drillScope: Array.isArray(data.drillScope)
      ? data.drillScope.filter(
          (item) =>
            typeof item?.value === "string" &&
            ["database", "schema", "folder", "layer"].includes(item.kind),
        )
      : [],
  };
}

export function readWorkspaces(): Workspace[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(data) ? data.map(restoreWorkspace).filter((w): w is Workspace => !!w) : [];
  } catch {
    return [];
  }
}

export function writeWorkspaces(items: Workspace[]) {
  localStorage.setItem(key, JSON.stringify(items));
}
