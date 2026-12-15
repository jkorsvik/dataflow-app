import { quantity } from "../lib/format";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Braces, Columns3, CornerDownLeft, Filter, Search, X } from "lucide-react";
import { searchCatalog, type CatalogMatch } from "../lib/fuzzy";
import { getNodeOwner, NODE_TYPE_META } from "../lib/graphUtils";
import { evaluateSelector, isSelectorSyntax } from "../lib/selectors";
import type { DataFlowGraph } from "../types/graph";
import { Dialog, ObjectIcon } from "./Primitives";

interface Props {
  graph: DataFlowGraph;
  onClose: () => void;
  onChoose: (match: CatalogMatch) => void;
  onApplySelector: (query: string) => void;
}

const modes = { all: "All", object: "Objects", column: "Columns", code: "SQL" };
type Mode = keyof typeof modes;

export function SearchPalette({ graph, onClose, onChoose, onApplySelector }: Props) {
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<Mode>("all");
  const [active, setActive] = useState(0);
  const [limit, setLimit] = useState(60);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const selector = useMemo(
    () => (mode === "all" && isSelectorSyntax(query) ? evaluateSelector(graph, query) : null),
    [mode, graph, query],
  );
  const matches = useMemo<CatalogMatch[]>(() => {
    if (selector?.valid)
      return graph.nodes
        .filter((n) => selector.matchedIds.has(n.id))
        .map((node) => ({ node, kind: "object", reason: node.full_name, score: 0 }));
    if (query.trim()) return searchCatalog(graph.nodes, query);
    return [];
  }, [graph, query, selector]);
  const filtered = useMemo(
    () => (mode === "all" ? matches : matches.filter((m) => m.kind === mode)),
    [matches, mode],
  );
  const offset = Number(Boolean(selector?.valid));
  const count = filtered.length + offset;
  const select = (i: number) => {
    if (!i && offset) onApplySelector(query.trim());
    else if (filtered[i - offset]) onChoose(filtered[i - offset]);
    else return;
    onClose();
  };
  const reset = () => {
    setActive(0);
    setLimit(60);
  };
  useEffect(() => {
    document.getElementById(id + active)?.scrollIntoView({ block: "nearest" });
  }, [id, active, mode, query]);
  return (
    <Dialog title="Search lineage" className="palette" hideHeading onClose={onClose}>
      <div className="search-head">
        <Search size={20} />
        <input
          ref={input}
          data-autofocus
          type="text"
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-label="Search lineage"
          aria-expanded={true}
          aria-controls={id}
          aria-activedescendant={count ? id + active : undefined}
          placeholder="Search objects, columns or SQL"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            reset();
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              select(active);
            }
            if (count && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault();
              const next = Math.max(0, Math.min(count - 1, active + (e.key === "ArrowUp" ? -1 : 1)));
              if (next >= limit) setLimit((n) => n + 60);
              setActive(next);
            }
          }}
        />
        <button type="button" className="btn ghost icon" aria-label="Close search" onClick={onClose}>
          <X />
        </button>
      </div>
      <div className="search-modes">
        {(Object.keys(modes) as Mode[]).map((key) => (
          <button
            key={key}
            aria-pressed={mode === key}
            onClick={() => {
              setMode(key);
              reset();
              input.current?.focus();
            }}
          >
            {modes[key]}
          </button>
        ))}
        {query.trim() && (
          <span role="status">
            {filtered.length} {filtered.length === 1 ? "match" : "matches"}
          </span>
        )}
      </div>
      {!query.trim() && (
        <div className="search-examples">
          <p>
            {mode === "column"
              ? "Open a column to trace its inputs and outputs."
              : mode === "code"
                ? "Find a literal phrase in a stored definition."
                : mode === "object"
                  ? "Find an object by name, owner, tag or description."
                  : "Search the entire graph, including objects hidden by filters."}
          </p>
          {mode === "all" && (
            <div>
              <span>Try a filter</span>
              {["schema", "owner", "tag", "type"].map((key) => {
                const value = graph.nodes
                  .map((node) =>
                    key === "owner"
                      ? getNodeOwner(node)
                      : key === "tag"
                        ? node.tags[0]
                        : key === "schema"
                          ? node.schema
                          : node.type,
                  )
                  .find(Boolean);
                if (!value) return null;
                const text = key + ":" + (/\s/.test(value) ? '"' + value + '"' : value);
                return (
                  <button
                    key={key}
                    onClick={() => {
                      setQuery(text);
                      input.current?.focus();
                    }}
                  >
                    {text}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
      {selector && !selector.valid && (
        <p className="inline-note">{selector.error} Choose SQL to search for literal text.</p>
      )}
      {query.trim() && !count && (
        <p className="empty-message">No matches. Try a shorter name or a different category.</p>
      )}
      <div className="dialog-scroll search-results" id={id} role="listbox" aria-label="Search results">
        {Boolean(offset) && (
          <button
            role="option"
            id={id + "0"}
            aria-selected={active === 0}
            onClick={() => select(0)}
            tabIndex={-1}
          >
            <span className="object-icon">
              <Filter />
            </span>
            <b>Filter graph to {quantity(filtered.length, "object")}</b>
            <CornerDownLeft />
          </button>
        )}
        {filtered.slice(0, limit).map(({ node, column, kind, reason }, i) => (
          <button
            key={i}
            role="option"
            id={id + (i + offset)}
            tabIndex={-1}
            aria-selected={active === i + offset}
            onClick={() => select(i + offset)}
            title={reason}
          >
            {kind === "object" ? (
              <ObjectIcon type={node.type} />
            ) : (
              <span className="object-icon">{kind === "code" ? <Braces /> : <Columns3 />}</span>
            )}
            <span className="result-text">
              <b>{column || node.label}</b>
              {reason !== (column || node.label) && <span>{reason}</span>}
            </span>
            <span className="result-action">
              {column ? "Trace column" : kind === "code" ? "View SQL" : NODE_TYPE_META[node.type]?.label}
            </span>
          </button>
        ))}
      </div>
      {filtered.length > limit && (
        <button className="btn ghost" onClick={() => setLimit((n) => n + 60)}>
          Show more results
        </button>
      )}
      <div className="dialog-footer key-hints">
        <kbd>
          <ArrowUp />
        </kbd>
        <kbd>
          <ArrowDown />
        </kbd>{" "}
        Navigate <kbd>Enter</kbd> Open <kbd>Esc</kbd> Close
      </div>
    </Dialog>
  );
}
