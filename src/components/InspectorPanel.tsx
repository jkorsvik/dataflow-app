import React, { useMemo, useState } from "react";
import {
  ArrowDownRight,
  ArrowUpLeft,
  Check,
  Columns3,
  Copy,
  Crosshair,
  Flame,
  GitMerge,
  KeyRound,
  Link2,
  PlusCircle,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  getNodeAccess,
  getNodeCacheMode,
  getNodeDisplayMeta,
  getNodeGroup,
  getNodeLanguage,
  getNodeOnSchemaChange,
  getNodeOwner,
  getNodePackage,
  getNodeSchedule,
  getNodeStrategy,
  getNodeTargetLag,
  getNodeUniqueKey,
  isNodeContractEnforced,
  nodeSchemaKey,
  TRANSFORM_COLORS,
} from "../lib/graphUtils";
import { tokenizeSql, type SqlTokenKind } from "../lib/sqlHighlight";
import type { ColumnTraceResult, DataFlowGraph, GraphNode } from "../types/graph";

interface InspectorPanelProps {
  graph: DataFlowGraph;
  node: GraphNode | null;
  isDropped: boolean;
  isFocused: boolean;
  blastRadius?: number;
  isBoundary?: boolean;
  onIncludeSchema?: (schemaKey: string) => void;
  onSelectTag?: (tag: string) => void;
  columnTrace: ColumnTraceResult | null;
  onSelectNode: (nodeId: string) => void;
  onFocusNode: (nodeId: string) => void;
  onToggleDrop: (nodeId: string) => void;
  onTraceColumn: (nodeId: string, columnName: string) => void;
  onClearTrace: () => void;
  onClose: () => void;
}

type InspectorTab = "overview" | "columns" | "sql";

const TOKEN_CLASSES: Record<SqlTokenKind, string> = {
  kw: "text-sky-300 font-semibold",
  str: "text-emerald-300",
  num: "text-rose-300",
  cmt: "text-slate-500 italic",
  jinja: "text-teal-300 font-semibold",
  plain: "text-slate-200",
};

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  graph,
  node,
  isDropped,
  isFocused,
  blastRadius,
  isBoundary = false,
  onIncludeSchema,
  onSelectTag,
  columnTrace,
  onSelectNode,
  onFocusNode,
  onToggleDrop,
  onTraceColumn,
  onClearTrace,
  onClose,
}) => {
  const [tab, setTab] = useState<InspectorTab>("overview");
  const [colFilter, setColFilter] = useState("");
  const [copied, setCopied] = useState(false);

  const nodeMap = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);

  const { upstream, downstream } = useMemo(() => {
    if (!node) return { upstream: [], downstream: [] };
    const up = graph.edges
      .filter((e) => e.target === node.id && e.source !== node.id)
      .map((e) => ({
        edge: e,
        peer: nodeMap.get(e.source),
      }))
      .filter((x) => Boolean(x.peer));
    const down = graph.edges
      .filter((e) => e.source === node.id && e.target !== node.id)
      .map((e) => ({
        edge: e,
        peer: nodeMap.get(e.target),
      }))
      .filter((x) => Boolean(x.peer));
    return { upstream: up, downstream: down };
  }, [graph.edges, node, nodeMap]);

  const sqlTokens = useMemo(
    () => (node?.definition ? tokenizeSql(node.definition) : []),
    [node?.definition],
  );

  const filteredCols = useMemo(() => {
    const cols = node?.columns ?? [];
    if (!colFilter.trim()) return cols;
    const q = colFilter.toLowerCase();
    return cols.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.data_type.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q),
    );
  }, [node?.columns, colFilter]);

  if (!node) return null;

  const { classMeta, matMeta } = getNodeDisplayMeta(node);
  const colsCount = node.columns?.length ?? 0;
  const owner = getNodeOwner(node);
  const group = getNodeGroup(node);
  const pkg = getNodePackage(node);
  const access = getNodeAccess(node);
  const strategy = getNodeStrategy(node);
  const language = getNodeLanguage(node);
  const targetLag = getNodeTargetLag(node);
  const uniqueKey = getNodeUniqueKey(node);
  const cacheMode = getNodeCacheMode(node);
  const schedule = getNodeSchedule(node);
  const onSchemaChange = getNodeOnSchemaChange(node);
  const contractEnforced = isNodeContractEnforced(node);
  const hasPhysicalMeta = Boolean(
    matMeta ||
      strategy ||
      uniqueKey ||
      language ||
      targetLag ||
      cacheMode ||
      schedule ||
      onSchemaChange ||
      contractEnforced,
  );
  const schemaKey = nodeSchemaKey(node) || node.schema || node.database;

  return (
    <aside className="w-86 shrink-0 h-full border-l border-[var(--df-border)] bg-[var(--df-surface)] flex flex-col overflow-hidden">
      {/* Header */}
      <div className="p-3.5 border-b border-[var(--df-border)] space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap mb-1">
              <span
                className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded"
                style={{ backgroundColor: `${classMeta.accent}22`, color: classMeta.accent }}
              >
                {classMeta.label}
              </span>
              {matMeta && matMeta.short !== classMeta.short && (
                <span
                  className="text-[10px] font-bold font-mono uppercase px-1.5 py-0.5 rounded bg-[var(--df-surface-2)]"
                  style={{ color: matMeta.accent }}
                >
                  {matMeta.short}
                </span>
              )}
              {language === "python" && (
                <span className="text-[10px] font-bold font-mono uppercase px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500 border border-amber-500/35">
                  PY
                </span>
              )}
              {isBoundary && (
                <span className="text-[10px] font-bold font-mono uppercase px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500 border border-amber-500/35">
                  STUB
                </span>
              )}
              {node.database && (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--df-surface-2)] text-[var(--df-text-muted)]">
                  {node.database}
                </span>
              )}
              {node.schema && (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--df-surface-2)] text-[var(--df-text-muted)]">
                  {node.schema}
                </span>
              )}
            </div>
            <h2 className="text-sm font-bold text-[var(--df-text)] break-all leading-snug">
              {node.label}
            </h2>
            {node.full_name !== node.label && (
              <div
                className="text-[11px] font-mono text-[var(--df-text-subtle)] truncate mt-0.5"
                title={node.full_name}
              >
                {node.full_name}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md hover:bg-[var(--df-surface-2)] text-[var(--df-text-subtle)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Quick Actions */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onFocusNode(node.id)}
            className={`flex-1 h-7 px-2 inline-flex items-center justify-center gap-1.5 rounded-lg border text-xs font-medium transition-colors ${
              isFocused
                ? "border-[var(--df-accent)] bg-[var(--df-accent-soft)] text-[var(--df-accent)]"
                : "border-[var(--df-border-strong)] bg-[var(--df-surface-2)] hover:border-[var(--df-accent)] text-[var(--df-text)]"
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" />
            <span>{isFocused ? "Focused" : "Focus (F)"}</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleDrop(node.id)}
            className={`flex-1 h-7 px-2 inline-flex items-center justify-center gap-1.5 rounded-lg border text-xs font-medium transition-colors ${
              isDropped
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-500"
                : "border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/15 text-rose-500"
            }`}
          >
            {isDropped ? <RotateCcw className="w-3.5 h-3.5" /> : <Trash2 className="w-3.5 h-3.5" />}
            <span>{isDropped ? "Restore" : "Drop"}</span>
          </button>
        </div>

        {isBoundary && onIncludeSchema && schemaKey && (
          <button
            type="button"
            onClick={() => onIncludeSchema(schemaKey)}
            className="w-full h-7 px-2.5 inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/15 text-amber-500 text-xs font-semibold transition-colors"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            <span>Include Schema ({schemaKey})</span>
          </button>
        )}

        {/* 3 Tabs */}
        <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[var(--df-surface-2)]">
          {(["overview", "columns", "sql"] as InspectorTab[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`h-6 rounded-md text-[11px] font-semibold capitalize transition-colors ${
                tab === t
                  ? "bg-[var(--df-surface)] text-[var(--df-text)] shadow-xs"
                  : "text-[var(--df-text-muted)] hover:text-[var(--df-text)]"
              }`}
            >
              {t === "columns" ? `Cols (${colsCount})` : t === "sql" ? "SQL" : "Overview"}
            </button>
          ))}
        </div>
      </div>

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {tab === "overview" && (
          <>
            <div className="px-2.5 py-2 rounded-lg border border-[var(--df-border)] bg-[var(--df-surface-2)] text-[11px] text-[var(--df-text-muted)] flex items-center gap-2">
              <GitMerge className="w-3.5 h-3.5 text-[var(--df-accent)] shrink-0" />
              <span>Tip: Shift+Click any other node on the canvas to trace all directed paths.</span>
            </div>

            {hasPhysicalMeta && (
              <div className="rounded-xl border border-[var(--df-border)] bg-[var(--df-surface-2)] p-2.5 space-y-1.5 text-[11px]">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--df-text-subtle)] pb-1 border-b border-[var(--df-border)]">
                  Physical / Execution
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                  {matMeta && (
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-[var(--df-text-subtle)]">
                        Materialization
                      </div>
                      <div
                        className="font-semibold truncate"
                        style={{ color: matMeta.accent }}
                        title={matMeta.label}
                      >
                        {matMeta.label}
                      </div>
                    </div>
                  )}
                  {strategy && (
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-[var(--df-text-subtle)]">
                        Strategy
                      </div>
                      <div className="font-mono uppercase text-[var(--df-text)] truncate" title={strategy}>
                        {strategy}
                      </div>
                    </div>
                  )}
                  {uniqueKey && (
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-[var(--df-text-subtle)]">
                        Unique Key
                      </div>
                      <div className="font-mono text-[var(--df-text)] truncate" title={uniqueKey}>
                        {uniqueKey}
                      </div>
                    </div>
                  )}
                  {language && (
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-[var(--df-text-subtle)]">
                        Language
                      </div>
                      <div
                        className={`font-mono uppercase font-semibold truncate ${
                          language === "python" ? "text-amber-500" : "text-[var(--df-text)]"
                        }`}
                      >
                        {language === "python" ? "PY (Python)" : language}
                      </div>
                    </div>
                  )}
                  {targetLag && (
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-[var(--df-text-subtle)]">
                        Target Lag
                      </div>
                      <div className="font-mono text-cyan-500 truncate" title={targetLag}>
                        {targetLag}
                      </div>
                    </div>
                  )}
                  {cacheMode && (
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-[var(--df-text-subtle)]">
                        Cache Mode
                      </div>
                      <div className="font-mono uppercase text-emerald-500 truncate">
                        {cacheMode}
                      </div>
                    </div>
                  )}
                  {schedule && (
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-[var(--df-text-subtle)]">
                        Schedule
                      </div>
                      <div className="font-mono text-[var(--df-text)] truncate" title={schedule}>
                        {schedule}
                      </div>
                    </div>
                  )}
                  {onSchemaChange && (
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-[var(--df-text-subtle)]">
                        Schema Change
                      </div>
                      <div className="font-mono text-[var(--df-text)] truncate" title={onSchemaChange}>
                        {onSchemaChange}
                      </div>
                    </div>
                  )}
                  {contractEnforced && (
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-[var(--df-text-subtle)]">
                        Contract
                      </div>
                      <div className="font-mono font-semibold text-emerald-500">Enforced</div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {(blastRadius !== undefined || owner || group || pkg || access) && (
              <div className="rounded-xl border border-[var(--df-border)] bg-[var(--df-surface-2)] p-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
                {blastRadius !== undefined && (
                  <div className="col-span-2 flex items-center justify-between pb-1 border-b border-[var(--df-border)]">
                    <span className="flex items-center gap-1.5 text-[var(--df-text-subtle)] font-semibold uppercase tracking-wider text-[10px]">
                      <Flame className="w-3 h-3 text-amber-500" />
                      Blast Radius
                    </span>
                    <span className="font-mono font-bold text-[var(--df-text)]">
                      {blastRadius} downstream
                    </span>
                  </div>
                )}
                {owner && (
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-wider text-[var(--df-text-subtle)]">
                      Owner
                    </div>
                    <div className="font-medium text-[var(--df-text)] truncate" title={owner}>
                      {owner}
                    </div>
                  </div>
                )}
                {group && (
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-wider text-[var(--df-text-subtle)]">
                      Group
                    </div>
                    <div className="font-medium text-[var(--df-text)] truncate" title={group}>
                      {group}
                    </div>
                  </div>
                )}
                {pkg && (
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-wider text-[var(--df-text-subtle)]">
                      Package
                    </div>
                    <div className="font-mono text-[var(--df-text)] truncate" title={pkg}>
                      {pkg}
                    </div>
                  </div>
                )}
                {access && (
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-wider text-[var(--df-text-subtle)]">
                      Access
                    </div>
                    <div className="font-mono capitalize text-[var(--df-text)] truncate">
                      {access}
                    </div>
                  </div>
                )}
              </div>
            )}

            {(node.description || node.folder || node.tags.length > 0) && (
              <div className="space-y-1.5 text-xs">
                {node.description && (
                  <p className="text-[var(--df-text-muted)] leading-relaxed">{node.description}</p>
                )}
                {node.folder && (
                  <div className="text-[11px] font-mono text-[var(--df-text-subtle)]">
                    Folder: {node.folder}
                  </div>
                )}
                {node.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {node.tags.map((tag) =>
                      onSelectTag ? (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => onSelectTag(tag)}
                          title={`Filter by tag #${tag}`}
                          className="px-2 py-0.5 rounded-full bg-[var(--df-surface-2)] border border-[var(--df-border)] hover:border-[var(--df-accent)] text-[10px] font-medium text-[var(--df-text-muted)] hover:text-[var(--df-accent)]"
                        >
                          #{tag}
                        </button>
                      ) : (
                        <span
                          key={tag}
                          className="px-2 py-0.5 rounded-full bg-[var(--df-surface-2)] border border-[var(--df-border)] text-[10px] font-medium text-[var(--df-text-muted)]"
                        >
                          #{tag}
                        </span>
                      ),
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Upstream */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--df-text-subtle)]">
                <ArrowUpLeft className="w-3.5 h-3.5" />
                <span>Upstream Sources ({upstream.length})</span>
              </div>
              {upstream.length === 0 ? (
                <div className="text-xs text-[var(--df-text-subtle)] italic">
                  Root object (no upstream sources)
                </div>
              ) : (
                <div className="space-y-1">
                  {upstream.map(({ edge, peer }) => {
                    if (!peer) return null;
                    const pMeta = getNodeDisplayMeta(peer).classMeta;
                    const colMapCnt = edge.column_lineage?.length ?? 0;
                    return (
                      <button
                        key={`${edge.source}:${edge.kind}`}
                        type="button"
                        onClick={() => onSelectNode(peer.id)}
                        className="w-full text-left px-2.5 py-2 rounded-lg border border-[var(--df-border)] bg-[var(--df-surface-2)] hover:border-[var(--df-accent)] flex items-center justify-between gap-2 transition-colors"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: pMeta.accent }}
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-[var(--df-text)] truncate">
                              {peer.label}
                            </div>
                            <div className="text-[10px] font-mono text-[var(--df-text-subtle)] truncate">
                              {edge.kind}
                            </div>
                          </div>
                        </div>
                        {colMapCnt > 0 && (
                          <span className="shrink-0 px-1.5 py-0.5 rounded bg-[var(--df-surface)] border border-[var(--df-border)] text-[10px] font-mono text-[var(--df-accent)]">
                            {colMapCnt} cols
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Downstream */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--df-text-subtle)]">
                <ArrowDownRight className="w-3.5 h-3.5" />
                <span>Downstream Consumers ({downstream.length})</span>
              </div>
              {downstream.length === 0 ? (
                <div className="text-xs text-[var(--df-text-subtle)] italic">
                  Leaf object (no downstream dependents)
                </div>
              ) : (
                <div className="space-y-1">
                  {downstream.map(({ edge, peer }) => {
                    if (!peer) return null;
                    const pMeta = getNodeDisplayMeta(peer).classMeta;
                    const colMapCnt = edge.column_lineage?.length ?? 0;
                    return (
                      <button
                        key={`${edge.target}:${edge.kind}`}
                        type="button"
                        onClick={() => onSelectNode(peer.id)}
                        className="w-full text-left px-2.5 py-2 rounded-lg border border-[var(--df-border)] bg-[var(--df-surface-2)] hover:border-[var(--df-accent)] flex items-center justify-between gap-2 transition-colors"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: pMeta.accent }}
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-[var(--df-text)] truncate">
                              {peer.label}
                            </div>
                            <div className="text-[10px] font-mono text-[var(--df-text-subtle)] truncate">
                              {edge.kind}
                            </div>
                          </div>
                        </div>
                        {colMapCnt > 0 && (
                          <span className="shrink-0 px-1.5 py-0.5 rounded bg-[var(--df-surface)] border border-[var(--df-border)] text-[10px] font-mono text-[var(--df-accent)]">
                            {colMapCnt} cols
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        {tab === "columns" && (
          <div className="space-y-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--df-text-subtle)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={colFilter}
                onChange={(e) => setColFilter(e.target.value)}
                placeholder="Filter columns by name or type..."
                className="w-full h-8 pl-8 pr-2 rounded-lg border border-[var(--df-border-strong)] bg-[var(--df-surface-2)] text-xs text-[var(--df-text)] outline-none focus:border-[var(--df-accent)]"
              />
            </div>

            {columnTrace && columnTrace.origin[0] === node.id && (
              <div className="p-2.5 rounded-xl border border-[var(--df-accent)]/40 bg-[var(--df-accent-soft)] space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[var(--df-text)]">
                    Trace: <code className="font-mono text-[var(--df-accent)]">{columnTrace.origin[1]}</code>
                  </span>
                  <button
                    type="button"
                    onClick={onClearTrace}
                    className="text-[10px] text-[var(--df-text-muted)] hover:underline"
                  >
                    Clear
                  </button>
                </div>
                {columnTrace.edges.length === 0 ? (
                  <div className="text-[11px] text-[var(--df-text-muted)]">
                    No mapped column edges found from this column.
                  </div>
                ) : (
                  <div className="space-y-1 max-h-36 overflow-y-auto">
                    {columnTrace.edges.map((ce, i) => (
                      <div
                        key={i}
                        className="text-[10.5px] font-mono flex items-center justify-between gap-1 text-[var(--df-text-muted)]"
                      >
                        <span className="truncate">
                          {ce.source}.{ce.source_column} → {ce.target}.{ce.target_column}
                        </span>
                        <span
                          className="shrink-0 px-1 rounded text-[9px] font-bold uppercase"
                          style={{
                            color: TRANSFORM_COLORS[ce.transform] ?? "#38bdf8",
                            backgroundColor: `${TRANSFORM_COLORS[ce.transform] ?? "#38bdf8"}22`,
                          }}
                        >
                          {ce.transform}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {filteredCols.length === 0 ? (
              <div className="py-8 text-center text-xs text-[var(--df-text-subtle)] space-y-1">
                <Columns3 className="w-5 h-5 mx-auto opacity-50" />
                <div>No columns extracted for this object.</div>
              </div>
            ) : (
              <div className="space-y-1">
                {filteredCols.map((c) => {
                  const isActiveCol =
                    columnTrace?.origin[0] === node.id &&
                    columnTrace.origin[1].toLowerCase() === c.name.toLowerCase();
                  return (
                    <button
                      key={c.name}
                      type="button"
                      onClick={() => onTraceColumn(node.id, c.name)}
                      title="Click to trace upstream & downstream column lineage"
                      className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors ${
                        isActiveCol
                          ? "border-[var(--df-accent)] bg-[var(--df-accent-soft)]"
                          : "border-[var(--df-border)] bg-[var(--df-surface-2)] hover:border-[var(--df-accent)]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 min-w-0">
                          {c.is_pk && (
                            <span title="Primary Key" className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-amber-500/20 text-amber-500 text-[9px] font-bold">
                              <KeyRound className="w-2.5 h-2.5" />
                              PK
                            </span>
                          )}
                          {c.is_fk && (
                            <span title="Foreign Key" className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-indigo-500/20 text-indigo-400 text-[9px] font-bold">
                              <Link2 className="w-2.5 h-2.5" />
                              FK
                            </span>
                          )}
                          <span className="font-mono text-xs font-medium text-[var(--df-text)] truncate">
                            {c.name}
                          </span>
                        </span>
                        {c.data_type && (
                          <span className="text-[10px] font-mono text-[var(--df-text-subtle)] shrink-0">
                            {c.data_type}
                          </span>
                        )}
                      </div>
                      {c.description && (
                        <div className="text-[11px] text-[var(--df-text-subtle)] mt-1 leading-snug">
                          {c.description}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === "sql" && (
          <div className="space-y-2">
            {node.definition ? (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--df-text-subtle)]">
                    Definition Source
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(node.definition || "");
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] text-[var(--df-accent)] hover:underline"
                  >
                    {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copied ? "Copied" : "Copy"}</span>
                  </button>
                </div>
                <pre className="p-3 rounded-xl bg-[var(--df-code-bg)] text-[var(--df-code-text)] text-[11px] leading-relaxed font-mono overflow-x-auto whitespace-pre-wrap break-words">
                  {sqlTokens.map((tok, idx) =>
                    tok.kind === "plain" ? (
                      <React.Fragment key={idx}>{tok.text}</React.Fragment>
                    ) : (
                      <span key={idx} className={TOKEN_CLASSES[tok.kind]}>
                        {tok.text}
                      </span>
                    ),
                  )}
                </pre>
              </>
            ) : (
              <div className="py-8 text-center text-xs text-[var(--df-text-subtle)]">
                No SQL/VQL definition body captured for this external/referenced node.
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
