import React, { useMemo, useState } from "react";
import { AlertTriangle, Crosshair, ExternalLink, Flame, Network, RefreshCw } from "lucide-react";
import {
  computeSchemaCoupling,
  type ArchitectureViolation,
  type CouplingAxis,
  type CouplingEdgePair,
} from "../lib/architectureMetrics";
import { getNodeDisplayMeta, OBJECT_CLASS_META } from "../lib/graphUtils";
import type { DataFlowGraph, GraphNode } from "../types/graph";

interface SchemaCouplingViewProps {
  graph: DataFlowGraph;
  visibleNodes: GraphNode[];
  visibleEdges: DataFlowGraph["edges"];
  blastRadiusMap: Map<string, number>;
  onInspectViolation: (sourceId: string, targetId: string) => void;
  onFocusNode: (nodeId: string) => void;
  onOpenBucketPairInGraph: (
    axis: CouplingAxis,
    sourceBucket: string,
    targetBucket: string,
  ) => void;
}

export const SchemaCouplingView: React.FC<SchemaCouplingViewProps> = ({
  graph,
  visibleNodes,
  visibleEdges,
  blastRadiusMap,
  onInspectViolation,
  onFocusNode,
  onOpenBucketPairInGraph,
}) => {
  const [axis, setAxis] = useState<CouplingAxis>("schema");
  const [auditTab, setAuditTab] = useState<"violations" | "hubs">("violations");
  const [selectedPairKey, setSelectedPairKey] = useState<string | null>(null);

  const coupling = useMemo(
    () => computeSchemaCoupling(graph, visibleNodes, visibleEdges, axis, blastRadiusMap),
    [graph, visibleNodes, visibleEdges, axis, blastRadiusMap],
  );

  const cyclePairSet = useMemo(() => {
    const s = new Set<string>();
    for (const c of coupling.cycles) {
      s.add(`${c.a}\0${c.b}`);
      s.add(`${c.b}\0${c.a}`);
    }
    return s;
  }, [coupling.cycles]);

  const violationPairSet = useMemo(() => {
    const s = new Set<string>();
    for (const v of coupling.violations) {
      s.add(`${v.sourceBucket}\0${v.targetBucket}`);
    }
    return s;
  }, [coupling.violations]);

  const selectedPair: CouplingEdgePair | undefined = selectedPairKey
    ? coupling.matrix.get(selectedPairKey)
    : undefined;

  const formatBucket = (b: string) =>
    axis === "layer" ? (OBJECT_CLASS_META[b]?.label ?? b) : b;

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[var(--df-bg)]">
      {/* Header Controls */}
      <div className="px-4 py-2.5 border-b border-[var(--df-border)] bg-[var(--df-surface)] flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--df-text)]">
            <Network className="w-4 h-4 text-[var(--df-accent)]" />
            <span>Coupling & Architecture Audit</span>
          </div>
          <div className="inline-flex items-center rounded-lg border border-[var(--df-border)] bg-[var(--df-surface-2)] p-0.5 text-[11px]">
            {(
              [
                ["schema", "Schema × Schema"],
                ["database", "Database × Database"],
                ["layer", "Layer × Layer"],
              ] as [CouplingAxis, string][]
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setAxis(k);
                  setSelectedPairKey(null);
                }}
                className={`px-2.5 py-0.5 rounded-md font-medium transition-colors ${
                  axis === k
                    ? "bg-[var(--df-surface)] text-[var(--df-accent)] shadow-sm font-semibold"
                    : "text-[var(--df-text-muted)] hover:text-[var(--df-text)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 text-[11px] font-mono">
          <span className="px-2 py-0.5 rounded bg-[var(--df-surface-2)] text-[var(--df-text-muted)]">
            {coupling.buckets.length} buckets · {coupling.totalCrossEdges} cross-edges
          </span>
          <span
            className={`px-2 py-0.5 rounded font-semibold ${
              coupling.violations.length > 0
                ? "bg-amber-500/15 text-amber-500"
                : "bg-emerald-500/15 text-emerald-500"
            }`}
          >
            {coupling.violations.length} violations
          </span>
          <span
            className={`px-2 py-0.5 rounded font-semibold ${
              coupling.cycles.length > 0
                ? "bg-rose-500/15 text-rose-500"
                : "bg-emerald-500/15 text-emerald-500"
            }`}
          >
            {coupling.cycles.length} cycles
          </span>
        </div>
      </div>

      {/* Heatmap Matrix + Audit Drawer */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          <div className="flex-1 overflow-auto p-4">
            {coupling.buckets.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[var(--df-text-subtle)]">
                No dependencies in current selection.
              </div>
            ) : (
              <table className="border-separate border-spacing-1 text-[11px]">
                <thead>
                  <tr>
                    <th className="sticky left-0 top-0 z-20 px-2.5 py-2 rounded bg-[var(--df-surface)] border border-[var(--df-border)] text-left text-[10px] font-bold uppercase text-[var(--df-text-subtle)]">
                      Source ↓ → Target →
                    </th>
                    {coupling.buckets.map((colB) => (
                      <th
                        key={colB}
                        title={formatBucket(colB)}
                        className="sticky top-0 z-10 px-1.5 py-2 rounded bg-[var(--df-surface)] border border-[var(--df-border)] text-center font-mono text-[10px] font-semibold text-[var(--df-text)] min-w-[74px] max-w-[100px]"
                      >
                        <div className="truncate">{formatBucket(colB)}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {coupling.buckets.map((rowB) => (
                    <tr key={rowB}>
                      <th
                        title={formatBucket(rowB)}
                        className="sticky left-0 z-10 px-2.5 py-1.5 rounded bg-[var(--df-surface)] border border-[var(--df-border)] text-left font-mono text-[10.5px] font-semibold text-[var(--df-text)] max-w-[175px]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate">{formatBucket(rowB)}</span>
                          <span className="text-[9.5px] font-normal text-[var(--df-text-subtle)]">
                            {coupling.bucketCounts.get(rowB) ?? 0}
                          </span>
                        </div>
                      </th>
                      {coupling.buckets.map((colB) => {
                        const pk = `${rowB}\0${colB}`;
                        const pair = coupling.matrix.get(pk);
                        const isSelf = rowB === colB;
                        if (!pair || pair.count === 0) {
                          return (
                            <td
                              key={pk}
                              className={`h-8 rounded border ${
                                isSelf
                                  ? "border-[var(--df-border)] bg-[var(--df-surface-2)]/35"
                                  : "border-[var(--df-border)]/40 bg-transparent"
                              }`}
                            />
                          );
                        }
                        const isCyc = !isSelf && cyclePairSet.has(pk);
                        const isViol = !isSelf && violationPairSet.has(pk);
                        const ratio = isSelf
                          ? 0.15
                          : Math.min(1, pair.count / Math.max(1, coupling.maxWeight));
                        const alpha = (0.14 + ratio * 0.56).toFixed(2);
                        const isSel = selectedPairKey === pk;
                        return (
                          <td key={pk}>
                            <button
                              type="button"
                              onClick={() => setSelectedPairKey(isSel ? null : pk)}
                              title={`${formatBucket(rowB)} → ${formatBucket(colB)}: ${pair.count} edge(s)`}
                              style={{
                                backgroundColor: isCyc
                                  ? `rgba(244, 63, 94, ${alpha})`
                                  : isViol
                                    ? `rgba(245, 158, 11, ${alpha})`
                                    : isSelf
                                      ? "var(--df-surface-2)"
                                      : `rgba(14, 165, 233, ${alpha})`,
                              }}
                              className={`w-full h-8 rounded font-mono font-bold text-[11px] flex items-center justify-center border transition-all ${
                                isSel
                                  ? "ring-2 ring-[var(--df-accent)] border-[var(--df-accent)] text-[var(--df-text)]"
                                  : isCyc
                                    ? "border-rose-500/70 text-[var(--df-text)]"
                                    : isViol
                                      ? "border-amber-500/70 text-[var(--df-text)]"
                                      : "border-transparent text-[var(--df-text)]"
                              }`}
                            >
                              {pair.count}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {selectedPair && (
            <div className="px-4 py-2.5 border-t border-[var(--df-border)] bg-[var(--df-surface)] flex items-center justify-between gap-3">
              <div className="min-w-0 text-xs">
                <div className="font-semibold text-[var(--df-text)] truncate">
                  {formatBucket(selectedPair.sourceBucket)} → {formatBucket(selectedPair.targetBucket)} (
                  {selectedPair.count} edge{selectedPair.count > 1 ? "s" : ""})
                </div>
                <div className="text-[11px] font-mono text-[var(--df-text-subtle)] truncate">
                  {selectedPair.edges
                    .slice(0, 4)
                    .map((e) => `${e.source.split(".").pop()}→${e.target.split(".").pop()}`)
                    .join(" · ")}
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  onOpenBucketPairInGraph(
                    axis,
                    selectedPair.sourceBucket,
                    selectedPair.targetBucket,
                  )
                }
                className="shrink-0 h-8 px-3 rounded-lg bg-[var(--df-accent)] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:opacity-95"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Inspect Pair in Graph</span>
              </button>
            </div>
          )}
        </div>

        {/* Right Audit Panel: Violations & Top Blast-Radius Hubs */}
        <aside className="w-80 shrink-0 border-l border-[var(--df-border)] bg-[var(--df-surface)] flex flex-col min-h-0">
          <div className="p-2 border-b border-[var(--df-border)] grid grid-cols-2 gap-1 bg-[var(--df-surface-2)]/50">
            <button
              type="button"
              onClick={() => setAuditTab("violations")}
              className={`py-1.5 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                auditTab === "violations"
                  ? "bg-[var(--df-surface)] text-[var(--df-text)] shadow-sm"
                  : "text-[var(--df-text-muted)] hover:text-[var(--df-text)]"
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
              <span>Violations ({coupling.violations.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setAuditTab("hubs")}
              className={`py-1.5 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                auditTab === "hubs"
                  ? "bg-[var(--df-surface)] text-[var(--df-text)] shadow-sm"
                  : "text-[var(--df-text-muted)] hover:text-[var(--df-text)]"
              }`}
            >
              <Flame className="w-3.5 h-3.5 text-rose-500" />
              <span>Top Hubs ({coupling.topHubs.length})</span>
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
            {auditTab === "violations" ? (
              coupling.violations.length === 0 ? (
                <div className="p-4 text-center text-xs text-[var(--df-text-subtle)]">
                  No layer skips, backward flows, or cross-bucket cycles detected.
                </div>
              ) : (
                coupling.violations.map((v: ArchitectureViolation) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => onInspectViolation(v.sourceId, v.targetId)}
                    className="w-full text-left p-2.5 rounded-xl border border-[var(--df-border)] bg-[var(--df-surface-2)]/60 hover:border-[var(--df-accent)] transition-colors space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-[9.5px] font-bold uppercase px-1.5 py-0.5 rounded inline-flex items-center gap-1 ${
                          v.severity === "high"
                            ? "bg-rose-500/15 text-rose-500"
                            : "bg-amber-500/15 text-amber-500"
                        }`}
                      >
                        {v.kind === "schema_cycle" && <RefreshCw className="w-2.5 h-2.5" />}
                        {v.kind.replace("_", " ")}
                      </span>
                      <span className="text-[10px] font-medium text-[var(--df-accent)]">
                        Jump to Graph →
                      </span>
                    </div>
                    <div className="text-xs font-semibold text-[var(--df-text)]">{v.title}</div>
                    <div className="text-[11px] text-[var(--df-text-subtle)]">{v.detail}</div>
                  </button>
                ))
              )
            ) : (
              coupling.topHubs.map(({ node, blastCount }, idx) => {
                const { classMeta } = getNodeDisplayMeta(node);
                const maxB = coupling.topHubs[0]?.blastCount || 1;
                const pct = Math.round((blastCount / maxB) * 100);
                return (
                  <button
                    key={node.id}
                    type="button"
                    onClick={() => onFocusNode(node.id)}
                    className="w-full text-left p-2 rounded-xl border border-[var(--df-border)] bg-[var(--df-surface-2)]/50 hover:border-[var(--df-accent)] transition-colors space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[10px] font-mono text-[var(--df-text-subtle)] w-4">
                          #{idx + 1}
                        </span>
                        <span
                          className="text-[9px] font-bold font-mono px-1 rounded shrink-0"
                          style={{ backgroundColor: `${classMeta.accent}22`, color: classMeta.accent }}
                        >
                          {classMeta.short}
                        </span>
                        <span className="text-xs font-semibold text-[var(--df-text)] truncate">
                          {node.label}
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-1 text-[10.5px] font-mono font-bold text-[var(--df-text)] shrink-0">
                        <Crosshair className="w-3 h-3 text-[var(--df-accent)]" />
                        {blastCount}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[var(--df-surface)] overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${pct}%`,
                          backgroundColor: pct > 70 ? "#ef4444" : pct > 45 ? "#f97316" : "#0ea5e9",
                        }}
                      />
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
