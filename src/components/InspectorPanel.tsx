import { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ChevronRight,
  Crosshair,
  Route,
  Search,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { Definition, MetricDefinition, ObjectIcon } from "./Primitives";
import {
  EDGE_KIND_META,
  getNodeAccess,
  getNodeDisplayMeta,
  getNodeGroup,
  getNodeMaterialization,
  getNodeOwner,
  getNodePackage,
  nodeSchemaKey,
  NODE_TYPE_META,
} from "../lib/graphUtils";
import type { Direction } from "../lib/lineageAnalysis";
import type { DataFlowGraph, GraphEdge, GraphNode } from "../types/graph";

type Tab = "overview" | "columns" | "sql";
interface Props {
  graph: DataFlowGraph;
  node: GraphNode;
  tab: Tab;
  onTabChange: (tab: Tab) => void;
  isDropped: boolean;
  isFocused: boolean;
  blastRadius: number;
  isBoundary: boolean;
  onIncludeSchema: (schemaKey: string) => void;
  onSelectTag: (tag: string) => void;
  onSelectNode: (nodeId: string) => void;
  onFocusNode: (nodeId: string) => void;
  onToggleDrop: (nodeId: string) => void;
  onTraceColumn: (nodeId: string, columnName: string) => void;
  onImpact: (direction: Direction) => void;
  onClose: () => void;
}

function neighboring(graph: DataFlowGraph, id: string) {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const upstream = new Map<GraphNode, GraphEdge[]>();
  const downstream = new Map<GraphNode, GraphEdge[]>();
  const columns = new Map<string, number>();
  for (const edge of graph.edges) {
    if (edge.source !== id && edge.target !== id) continue;
    const up = edge.target === id;
    const peer = byId.get(up ? edge.source : edge.target);
    if (!peer || peer.id === id) continue;
    const peers = up ? upstream : downstream;
    if (!peers.has(peer)) peers.set(peer, []);
    peers.get(peer)!.push(edge);
    for (const mapping of edge.column_lineage ?? []) {
      const name = (up ? mapping.target_column : mapping.source_column).toLowerCase();
      columns.set(name, (columns.get(name) ?? 0) + 1);
    }
  }
  return { upstream, downstream, columns };
}

export function InspectorPanel({
  graph,
  node,
  tab,
  onTabChange,
  isDropped,
  isFocused,
  blastRadius,
  isBoundary,
  onIncludeSchema,
  onSelectTag,
  onSelectNode,
  onFocusNode,
  onToggleDrop,
  onTraceColumn,
  onImpact,
  onClose,
}: Props) {
  const [query, setQuery] = useState("");
  const peers = useMemo(() => neighboring(graph, node.id), [graph, node.id]);
  const { classMeta, matMeta } = getNodeDisplayMeta(node);
  const columns = node.columns ?? [];
  const visible = columns.filter((c) =>
    [c.name, c.data_type, c.description].some((s) => s.toLowerCase().includes(query.trim().toLowerCase())),
  );
  const fields = [
    ["Owner", getNodeOwner(node)],
    ["Group", getNodeGroup(node)],
    ["Package", getNodePackage(node)],
    ["Access", getNodeAccess(node)],
    ["Folder", node.folder],
    ["Layer", classMeta.label !== NODE_TYPE_META[node.type]?.label ? classMeta.label : ""],
    ["Materialization", matMeta?.label !== NODE_TYPE_META[node.type]?.label ? matMeta?.label : ""],
  ].filter(([, value]) => value);
  const schema = nodeSchemaKey(node);
  const isMetric = node.type === "dbt_metric";
  const canDrop = [
    "table", "view", "base_view", "materialized_view", "wrapper", "datasource",
    "dbt_model", "dbt_seed", "dbt_snapshot",
  ].includes(node.type) && getNodeMaterialization(node) !== "ephemeral";

  return (
    <aside className="inspector" aria-label="Object inspector">
      <div className="inspector-head">
        <div className="panel-top">
          <div className="object-kind">
            <ObjectIcon type={node.type} /> {NODE_TYPE_META[node.type]?.label}
          </div>
          <button type="button" className="btn ghost icon" aria-label="Close inspector" onClick={onClose}>
            <X />
          </button>
        </div>
        <h2>{node.label}</h2>
        {node.label !== node.full_name && <div className="object-address">{node.full_name}</div>}
        <div className="panel-actions">
          <button className="btn primary" onClick={() => onImpact("downstream")} title="Analyze impact (I)">
            <Route /> Impact <span>{blastRadius}</span>
          </button>
          <button
            className="btn"
            aria-pressed={isFocused}
            onClick={() => onFocusNode(node.id)}
            title="Focus neighborhood (F)"
          >
            <Crosshair />
            {isFocused ? "Exit focus" : "Focus"}
          </button>
        </div>
        {isBoundary && schema && (
          <button className="text-action" onClick={() => onIncludeSchema(schema)}>
            Include {schema} in filters
          </button>
        )}
      </div>
      <div className="line-tabs">
        <button aria-pressed={tab === "overview"} onClick={() => onTabChange("overview")}>
          Overview
        </button>
        <button aria-pressed={tab === "columns"} onClick={() => onTabChange("columns")}>
          Columns ({columns.length})
        </button>
        <button aria-pressed={tab === "sql"} onClick={() => onTabChange("sql")}>
          {isMetric ? "Definition" : "SQL"}
        </button>
      </div>
      <div className="panel-scroll" key={tab}>
        {tab === "overview" && (
          <>
            {node.description && <p>{node.description}</p>}
            {fields.length > 0 && (
              <dl>
                {fields.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {!!node.tags.length && (
              <div className="tag-list">
                {node.tags.map((tag) => (
                  <button key={tag} title={"Filter by " + tag} onClick={() => onSelectTag(tag)}>
                    {tag}
                  </button>
                ))}
              </div>
            )}
            {(["upstream", "downstream"] as const).map((direction) => (
              <section key={direction}>
                <h3>
                  {direction === "upstream" ? (
                    <>
                      <ArrowUp /> Upstream
                    </>
                  ) : (
                    <>
                      <ArrowDown /> Downstream
                    </>
                  )}
                  <span>{peers[direction].size}</span>
                  <button
                    className="text-action"
                    onClick={() => onImpact(direction)}
                    aria-label={"View all " + direction + " dependencies"}
                  >
                    View all <ArrowRight />
                  </button>
                </h3>
                {!peers[direction].size && <p>No direct {direction} links.</p>}
                {[...peers[direction]].map(([peer, edges]) => {
                  const mappings = edges.reduce((n, edge) => n + (edge.column_lineage?.length ?? 0), 0);
                  return (
                    <button
                      className="peer-row"
                      key={peer.id}
                      onClick={() => onSelectNode(peer.id)}
                      title={peer.full_name}
                    >
                      <ObjectIcon type={peer.type} />
                      <span>
                        <b>{peer.label}</b>
                        <small>
                          {edges.map((e) => EDGE_KIND_META[e.kind]?.label).join(", ")} ·{" "}
                          {mappings
                            ? mappings + (mappings === 1 ? " mapping" : " mappings")
                            : "No column mappings"}
                        </small>
                      </span>
                      <ChevronRight />
                    </button>
                  );
                })}
              </section>
            ))}
            <p className="trace-note">
              Shift-click a second object on the graph to see paths between them.
            </p>
          </>
        )}
        {tab === "columns" &&
          (columns.length === 0 ? (
            <p>No columns were recorded for this object. Use Impact for object-level dependencies.</p>
          ) : (
            <>
              <label className="inline-search">
                <Search />
                <input
                  type="search"
                  placeholder="Filter columns"
                  aria-label="Filter columns"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <p className="trace-note">Select a column to trace its inputs and outputs.</p>
              {!visible.length && <p>No columns match this search.</p>}
              {visible.map((column) => {
                const count = peers.columns.get(column.name.toLowerCase()) ?? 0;
                return (
                  <button
                    className="peer-row column-row"
                    key={column.name}
                    title={"Trace " + column.name}
                    onClick={() => onTraceColumn(node.id, column.name)}
                  >
                    <span>
                      <b>{column.name}</b>
                      <small>
                        {[
                          column.is_pk && "Primary key",
                          column.is_fk && "Foreign key",
                          column.data_type,
                          count ? count + (count === 1 ? " mapping" : " mappings") : "No mappings",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                      {column.description && <small>{column.description}</small>}
                    </span>
                    <Route />
                  </button>
                );
              })}
            </>
          ))}
        {tab === "sql" &&
          (isMetric ? (
            <MetricDefinition node={node} />
          ) : node.definition ? (
            <Definition sql={node.definition} />
          ) : (
            <p>No definition recorded for this object.</p>
          ))}
      </div>
      {(canDrop || isDropped) && (
        <div className="inspector-foot">
          <button className="btn ghost" onClick={() => onToggleDrop(node.id)} aria-pressed={isDropped}>
            {isDropped ? <><Undo2 /> Unmark DROP</> : <><Trash2 /> Mark for DROP</>}
          </button>
          <span>Preview only</span>
        </div>
      )}
    </aside>
  );
}
