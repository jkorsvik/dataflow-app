import React, { useEffect, useMemo, useRef, useState } from "react";
import { Filter, Search, X } from "lucide-react";
import { searchNodes } from "../lib/fuzzy";
import { getNodeDisplayMeta } from "../lib/graphUtils";
import { evaluateSelector, isSelectorSyntax } from "../lib/selectors";
import type { DataFlowGraph, GraphNode } from "../types/graph";

interface SearchPaletteProps {
  open: boolean;
  nodes: GraphNode[];
  graph?: DataFlowGraph;
  onClose: () => void;
  onSelectNode: (nodeId: string) => void;
  onApplySelector?: (query: string) => void;
}

export const SearchPalette: React.FC<SearchPaletteProps> = ({
  open,
  nodes,
  graph,
  onClose,
  onSelectNode,
  onApplySelector,
}) => {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const selectorActive = useMemo(
    () => Boolean(graph && query.trim() && isSelectorSyntax(query)),
    [graph, query],
  );

  const selectorEval = useMemo(
    () => (selectorActive && graph ? evaluateSelector(graph, query) : null),
    [selectorActive, graph, query],
  );

  const matches = useMemo(() => {
    if (selectorEval && selectorEval.valid) {
      return nodes
        .filter((n) => selectorEval.matchedIds.has(n.id))
        .slice(0, 20)
        .map((node) => ({ node, score: 1 }));
    }
    if (selectorEval && !selectorEval.valid) {
      return [];
    }
    return searchNodes(nodes, query, 30);
  }, [nodes, query, selectorEval]);

  useEffect(() => {
    if (open) {
      setActiveIdx(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    } else {
      setQuery("");
    }
  }, [open]);

  useEffect(() => {
    setActiveIdx(selectorActive && onApplySelector ? -1 : 0);
  }, [query, selectorActive, onApplySelector]);

  if (!open) return null;

  const choose = (node: GraphNode) => {
    onSelectNode(node.id);
    onClose();
  };

  const applySelector = () => {
    if (!onApplySelector || !selectorEval?.valid) return;
    onApplySelector(query.trim());
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/45 flex items-start justify-center pt-20 px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-[var(--df-border-strong)] bg-[var(--df-surface)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--df-border)]">
          <Search className="w-4 h-4 text-[var(--df-text-subtle)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIdx((i) => {
                  if (!matches.length) return -1;
                  if (i < 0) return 0;
                  return (i + 1) % matches.length;
                });
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIdx((i) => {
                  if (!matches.length) return -1;
                  if (i <= 0) return selectorActive && onApplySelector ? -1 : matches.length - 1;
                  return i - 1;
                });
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (
                  (activeIdx === -1 || matches.length === 0) &&
                  selectorEval?.valid &&
                  onApplySelector
                ) {
                  applySelector();
                } else if (matches[activeIdx]) {
                  choose(matches[activeIdx].node);
                } else if (selectorEval?.valid && onApplySelector) {
                  applySelector();
                }
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
            placeholder="Fuzzy search or selector (+model+1, schema:mart, owner:team)..."
            className="flex-1 bg-transparent text-sm text-[var(--df-text)] placeholder:text-[var(--df-text-subtle)] outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md hover:bg-[var(--df-surface-2)] text-[var(--df-text-subtle)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {selectorEval && onApplySelector && (
          <button
            type="button"
            disabled={!selectorEval.valid}
            onClick={applySelector}
            onMouseEnter={() => setActiveIdx(-1)}
            className={`w-full px-4 py-2.5 text-left border-b border-[var(--df-border)] flex items-center justify-between gap-2 text-xs transition-colors ${
              activeIdx === -1
                ? "bg-[var(--df-accent-soft)] text-[var(--df-accent)]"
                : "bg-[var(--df-surface-2)] text-[var(--df-text)] hover:bg-[var(--df-accent-soft)]"
            } disabled:opacity-60`}
          >
            <span className="flex items-center gap-2 min-w-0">
              <Filter className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate font-semibold">
                Apply as Selector Filter: <code className="font-mono">{query.trim()}</code>
              </span>
            </span>
            <span className="shrink-0 font-mono text-[11px]">
              {selectorEval.valid
                ? `${selectorEval.matchedIds.size} matches · ↵`
                : selectorEval.error ?? "invalid"}
            </span>
          </button>
        )}

        <div className="max-h-80 overflow-y-auto divide-y divide-[var(--df-border)]">
          {query.trim() === "" ? (
            <div className="px-4 py-6 text-center text-xs text-[var(--df-text-subtle)]">
              Type to search across {nodes.length} objects or enter dbt/facet selectors.
            </div>
          ) : matches.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-[var(--df-text-subtle)]">
              {selectorEval && !selectorEval.valid
                ? selectorEval.error ?? "Invalid selector expression"
                : `No objects matched "${query}"`}
            </div>
          ) : (
            matches.map(({ node }, idx) => {
              const { classMeta, matMeta } = getNodeDisplayMeta(node);
              return (
                <button
                  key={node.id}
                  type="button"
                  onClick={() => choose(node)}
                  onMouseEnter={() => setActiveIdx(idx)}
                  className={`w-full text-left px-4 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                    idx === activeIdx ? "bg-[var(--df-accent-soft)]" : "hover:bg-[var(--df-surface-2)]"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: classMeta.accent }}
                      />
                      <span className="text-sm font-medium text-[var(--df-text)] truncate">
                        {node.label}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--df-text-subtle)] truncate pl-4">
                      {node.full_name}
                      {node.folder ? ` · ${node.folder}` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {matMeta && matMeta.short !== classMeta.short && (
                      <span
                        className="text-[9px] font-bold font-mono uppercase px-1.5 py-0.5 rounded bg-[var(--df-surface-2)]"
                        style={{ color: matMeta.accent }}
                      >
                        {matMeta.short}
                      </span>
                    )}
                    <span
                      className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full"
                      style={{ backgroundColor: `${classMeta.accent}22`, color: classMeta.accent }}
                    >
                      {classMeta.label}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
