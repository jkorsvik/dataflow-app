import { quantity } from "../lib/format";
import { useMemo, useState } from "react";
import { ArrowRight, Download, Network, Share2, X } from "lucide-react";
import { computeSchemaCoupling, type CouplingAxis, type DiagramSubset } from "../lib/architectureMetrics";
import { OBJECT_CLASS_META } from "../lib/graphUtils";
import { csv } from "../lib/lineageAnalysis";
import type { DataFlowGraph, GraphEdge, GraphNode } from "../types/graph";
import { ObjectIcon } from "./Primitives";

interface Props {
  graph: DataFlowGraph;
  visibleNodes: GraphNode[];
  visibleEdges: GraphEdge[];
  blastRadiusMap: Map<string, number>;
  onFocusNode: (id: string) => void;
  onExplore: (data: DiagramSubset) => void;
  onSave: (filename: string, data: string) => void;
}

const reviewLabels = {
  layer_skip: "Possible layer skip",
  backward_flow: "Reverse layer order",
  schema_cycle: "Two-way dependency",
};

export function SchemaCouplingView({
  graph,
  visibleNodes,
  visibleEdges,
  blastRadiusMap,
  onFocusNode,
  onExplore,
  onSave,
}: Props) {
  const [axis, setAxis] = useState<CouplingAxis>("schema");
  const [tab, setTab] = useState<"review" | "impact" | null>(null);
  const [selected, setSelected] = useState("");
  const [limit, setLimit] = useState(100);
  const data = useMemo(
    () => computeSchemaCoupling(graph, visibleNodes, visibleEdges, axis, blastRadiusMap),
    [graph, visibleNodes, visibleEdges, axis, blastRadiusMap],
  );
  const pairs = useMemo(() => [...data.matrix.entries()].sort((a, b) => b[1].count - a[1].count), [data]);
  const flagged = useMemo(
    () =>
      new Set(
        data.violations.flatMap((v) => [
          v.sourceBucket + "\0" + v.targetBucket,
          ...(v.kind === "schema_cycle" ? [v.targetBucket + "\0" + v.sourceBucket] : []),
        ]),
      ),
    [data],
  );
  const format = (name: string) => (axis === "layer" ? (OBJECT_CLASS_META[name]?.label ?? name) : name);
  const pair = data.matrix.get(selected);
  const review = (tab ?? (data.violations.length ? "review" : "impact")) === "review";
  const sparse = data.buckets.length > 36;

  const show = (title: string, edges: GraphEdge[]) => {
    const ids = new Set(edges.flatMap((edge) => [edge.source, edge.target]));
    onExplore({ title, nodes: visibleNodes.filter((n) => ids.has(n.id)), edges });
  };

  const exportEdges = () =>
    onSave(
      "coupling.csv",
      csv([
        ["axis", "from", "to", "source", "target", "kind"],
        ...pairs.flatMap(([, p]) =>
          p.edges.map((e) => [axis, p.sourceBucket, p.targetBucket, e.source, e.target, e.kind]),
        ),
      ]),
    );

  const cell = (key: string) => {
    const entry = data.matrix.get(key);
    if (!entry) return <span>—</span>;
    const label = format(entry.sourceBucket) + " → " + format(entry.targetBucket);
    const tint = Math.round(6 + Math.sqrt(entry.count / data.maxWeight) * 16);
    return (
      <button
        type="button"
        aria-pressed={key === selected}
        onClick={() => setSelected(selected === key ? "" : key)}
        title={label + (flagged.has(key) ? " · Review suggested" : "")}
        aria-label={label + " · " + quantity(entry.count, "link")}
        style={{ background: "color-mix(in srgb, var(--df-accent) " + tint + "%, var(--df-surface))" }}
      >
        {entry.count}
        {flagged.has(key) && <i aria-hidden="true" />}
      </button>
    );
  };

  return (
    <section className="analysis-view" aria-label="Coupling">
      <div className="analysis-options">
        <h2>
          <Share2 /> Coupling
        </h2>
        <select
          className="control"
          value={axis}
          aria-label="Group dependencies by"
          onChange={(e) => {
            setAxis(e.target.value as CouplingAxis);
            setSelected("");
            setLimit(100);
            setTab(null);
          }}
        >
          <option value="schema">Schema</option>
          <option value="database">Database</option>
          <option value="layer">Layer</option>
        </select>
        <span>
          {quantity(data.totalCrossEdges, "cross-group link")} ·{" "}
          {quantity(data.cycles.length, "two-way pair")}
        </span>
        <button className="btn" disabled={!pairs.length} onClick={exportEdges}>
          <Download /> Export CSV
        </button>
      </div>
      <div className="analysis-body">
        <div className="analysis-content">
          <p className="analysis-hint">
            Rows feed columns. Counts include direct links only.
            {!!flagged.size && (
              <span>
                <i /> Review suggested
              </span>
            )}
          </p>
          <div className="analysis-scroll" tabIndex={0} role="region" aria-label="Dependency counts">
            {!pairs.length ? (
              <p className="empty-message">No direct links in this view.</p>
            ) : sparse ? (
              <>
                <table className="architecture-table coupling-table">
                  <thead>
                    <tr>
                      <th>Source</th>
                      <th>Target</th>
                      <th>Links</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pairs.slice(0, limit).map(([key, p]) => (
                      <tr key={key}>
                        <th scope="row">{format(p.sourceBucket)}</th>
                        <td>{format(p.targetBucket)}</td>
                        <td>{cell(key)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {pairs.length > limit && (
                  <button className="btn" onClick={() => setLimit((n) => n + 100)}>
                    Show more pairs
                  </button>
                )}
              </>
            ) : (
              <table className="architecture-table coupling-table">
                <thead>
                  <tr>
                    <th scope="col">Source → Target</th>
                    {data.buckets.map((col) => (
                      <th key={col} scope="col" title={format(col)}>
                        {format(col)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.buckets.map((row) => (
                    <tr key={row}>
                      <th scope="row">
                        <div>
                          <span title={format(row)}>{format(row)}</span>
                          <small title="Objects">{data.bucketCounts.get(row)}</small>
                        </div>
                      </th>
                      {data.buckets.map((col) => (
                        <td key={col}>{cell(row + "\0" + col)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {pair && (
            <div className="analysis-selection">
              <b>
                {format(pair.sourceBucket)} → {format(pair.targetBucket)} · {quantity(pair.count, "link")}
              </b>
              <button
                className="btn primary"
                onClick={() =>
                  show(format(pair.sourceBucket) + " → " + format(pair.targetBucket), pair.edges)
                }
              >
                <Network /> Show in graph
              </button>
              <button className="btn icon ghost" onClick={() => setSelected("")} aria-label="Clear pair">
                <X />
              </button>
            </div>
          )}
        </div>
        <aside className="analysis-side" aria-label="Dependency analysis">
          <div className="line-tabs">
            <button aria-pressed={review} onClick={() => setTab("review")}>
              Review ({data.violations.length})
            </button>
            <button aria-pressed={!review} onClick={() => setTab("impact")}>
              Top impact
            </button>
          </div>
          <div className="analysis-list" key={String(review)}>
            {review ? (
              <>
                <p>
                  Checks use inferred or declared layers. Two-way links between groups can involve different
                  objects.
                </p>
                {!data.violations.length && <p>No layer or two-way dependencies flagged.</p>}
                {data.violations.map((v) => (
                  <button
                    className="review-item"
                    key={v.id}
                    onClick={() => {
                      const forward = data.matrix.get(v.sourceBucket + "\0" + v.targetBucket)!.edges;
                      const edges =
                        v.kind === "schema_cycle"
                          ? [...forward, ...data.matrix.get(v.targetBucket + "\0" + v.sourceBucket)!.edges]
                          : forward.filter((e) => e.source === v.sourceId && e.target === v.targetId);
                      show(v.title, edges);
                    }}
                  >
                    <span>
                      {reviewLabels[v.kind]}
                      <ArrowRight />
                    </span>
                    <b>{v.title}</b>
                    <small>{v.detail}</small>
                  </button>
                ))}
              </>
            ) : (
              <>
                <p>
                  Visible objects ranked by unique downstream objects in the full graph. Choose one to focus
                  on its dependencies.
                </p>
                {!data.topHubs.length && <p>No downstream objects found.</p>}
                {data.topHubs.map(({ node, blastCount }) => (
                  <div key={node.id} className="analysis-item">
                    <button title={"Focus on " + node.full_name} onClick={() => onFocusNode(node.id)}>
                      <ObjectIcon type={node.type} />
                      <span>
                        {node.label}
                        <small>{node.full_name}</small>
                      </span>
                      <b>{blastCount}</b>
                    </button>
                  </div>
                ))}
              </>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}
