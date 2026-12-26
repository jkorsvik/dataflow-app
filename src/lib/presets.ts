import { getAdaptiveGraphDefaults } from "./graphUtils";
import type {
  ColorLens,
  DataFlowGraph,
  FilterEdgeMode,
  FilterState,
  FolderDepth,
  GroupByMode,
  ViewMode,
} from "../types/graph";

export interface ViewPreset {
  id: string;
  label: string;
  description: string;
  viewMode: ViewMode;
  collapseAll: boolean;
  clearFocus?: boolean;
  patch: Partial<FilterState>;
}

export function getSavedViewPresets(graph: DataFlowGraph): ViewPreset[] {
  const adaptive = getAdaptiveGraphDefaults(graph);
  const bridgedClasses =
    graph.dialect === "dbt"
      ? ["source", "mart", "exposure"]
      : graph.dialect === "denodo"
        ? ["datasource", "base_view", "view"]
        : ["table", "materialized_view", "view"];

  const bridgedGroup: GroupByMode =
    graph.dialect === "dbt" || graph.dialect === "denodo" ? "layer" : "schema";

  const resetPatch: Partial<FilterState> = {
    showCtes: adaptive.showCtes,
    hideOrphans: false,
    highlightCycles: false,
    types: [],
    classes: [],
    excludedClasses: [],
    materializations: [],
    excludedMaterializations: [],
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
    folderDepth: 0 as FolderDepth,
    edgeMode: "strict" as FilterEdgeMode,
    colorLens: "layer" as ColorLens,
    database: "",
    folder: "",
    groupBy: adaptive.groupBy,
    groupBySchema: adaptive.groupBy === "schema",
  };

  return [
    {
      id: "macro_schemas",
      label: "Macro Schemas Overview",
      description: "Cluster by database.schema colored cleanly by schema",
      viewMode: "graph",
      collapseAll: graph.nodes.length > 30,
      clearFocus: true,
      patch: {
        ...resetPatch,
        groupBy: "schema",
        groupBySchema: true,
        colorLens: "schema",
      },
    },
    {
      id: "layer_flow",
      label: "Layer Flow (Macro)",
      description: "Collapsed architectural layers from ingestion to consumption",
      viewMode: "graph",
      collapseAll: graph.nodes.length > 40,
      clearFocus: true,
      patch: {
        ...resetPatch,
        groupBy: "layer",
        groupBySchema: false,
        colorLens: "layer",
      },
    },
    {
      id: "materialization_lens",
      label: "Materialization Lens",
      description: "Color every node by physical execution type (table, incremental, view, dynamic, proc)",
      viewMode: "graph",
      collapseAll: false,
      clearFocus: true,
      patch: {
        ...resetPatch,
        colorLens: "materialization",
        groupBy: graph.dialect === "dbt" ? "layer" : adaptive.groupBy,
        groupBySchema: adaptive.groupBy === "schema",
      },
    },
    {
      id: "bridged_e2e",
      label: "End-to-End Bridged Flow",
      description: "Hide intermediate transforms while bridging dashed transitive hops",
      viewMode: "graph",
      collapseAll: false,
      clearFocus: true,
      patch: {
        ...resetPatch,
        classes: bridgedClasses,
        edgeMode: "bridge",
        groupBy: bridgedGroup,
        groupBySchema: bridgedGroup === "schema",
        colorLens: "layer",
      },
    },
    {
      id: "blast_radius",
      label: "Blast Radius Heatmap",
      description: "Highlight high-impact downstream hubs across the warehouse",
      viewMode: "graph",
      collapseAll: false,
      patch: {
        ...resetPatch,
        colorLens: "blast_radius",
        groupBy: graph.dialect === "dbt" ? "layer" : adaptive.groupBy,
        groupBySchema: adaptive.groupBy === "schema",
      },
    },
    {
      id: "architecture_matrix",
      label: "Architecture Matrix (All Levels)",
      description: "Row × Layer matrix showing every schema and layer on one screen",
      viewMode: "matrix",
      collapseAll: false,
      patch: {},
    },
    {
      id: "coupling_audit",
      label: "Coupling & Violations Audit",
      description: "Inspect cross-schema dependencies, cycles, and layer-skipping violations",
      viewMode: "coupling",
      collapseAll: false,
      patch: { highlightCycles: true },
    },
    {
      id: "reset_default",
      label: "Reset Adaptive Default",
      description: "Restore default filters, scopes, and adaptive clustering",
      viewMode: "graph",
      collapseAll: adaptive.collapsedGroups.size > 0,
      clearFocus: true,
      patch: resetPatch,
    },
  ];
}
