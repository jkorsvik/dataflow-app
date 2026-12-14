import React, { useEffect, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { searchNodes } from "../lib/fuzzy";
import { getNodeDisplayMeta } from "../lib/graphUtils";
import type { GraphNode } from "../types/graph";

interface SearchPaletteProps {
  open: boolean;
  nodes: GraphNode[];
  onClose: () => void;
  onSelectNode: (nodeId: string) => void;
}

export const SearchPalette: React.FC<SearchPaletteProps> = ({
  open,
  nodes,
  onClose,
  onSelectNode,
}) => {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const matches = useMemo(() => searchNodes(nodes, query, 30), [nodes, query]);

  useEffect(() => {
    if (open) {
      setActiveIdx(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    } else {
      setQuery("");
    }
  }, [open]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  if (!open) return null;

  const choose = (node: GraphNode) => {
    onSelectNode(node.id);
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
                setActiveIdx((i) => (matches.length ? (i + 1) % matches.length : 0));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIdx((i) =>
                  matches.length ? (i - 1 + matches.length) % matches.length : 0,
                );
              } else if (e.key === "Enter" && matches[activeIdx]) {
                e.preventDefault();
                choose(matches[activeIdx].node);
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
            placeholder="Fuzzy search by name, schema, folder, or tag (supports _, -, ., @, space)..."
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

        <div className="max-h-80 overflow-y-auto divide-y divide-[var(--df-border)]">
          {query.trim() === "" ? (
            <div className="px-4 py-6 text-center text-xs text-[var(--df-text-subtle)]">
              Type to search across {nodes.length} objects. Selecting a result reveals &amp; centers that node.
            </div>
          ) : matches.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-[var(--df-text-subtle)]">
              No objects matched &quot;{query}&quot;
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
