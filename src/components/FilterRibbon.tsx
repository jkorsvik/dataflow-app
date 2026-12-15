import { quantity } from "../lib/format";
import { useEffect, useId, useRef, useState } from "react";
import { ChevronRight, SlidersHorizontal, Layers3, Palette, Waypoints, X } from "lucide-react";
import type { ColorLens, DrillScopeItem, FilterEdgeMode, FolderDepth, GroupByMode } from "../types/graph";

interface Props {
  graphView: boolean;
  totalNodes: number;
  visibleCount: number;
  links: number;
  drillScope: DrillScopeItem[];
  onDrillScopePop: (toIndex: number) => void;
  selectorQuery: string;
  onSelectorChange: (q: string) => void;
  edgeMode: FilterEdgeMode;
  onEdgeModeChange: (mode: FilterEdgeMode) => void;
  bridgedEdgeCount: number;
  boundaryCount: number;
  colorLens: ColorLens;
  onColorLensChange: (lens: ColorLens) => void;
  hasActiveFilters: boolean;
  onResetAllFilters: () => void;
  groupBy: GroupByMode;
  onGroupByChange: (mode: GroupByMode) => void;
  folderDepth: FolderDepth;
  onFolderDepthChange: (depth: FolderDepth) => void;
}

export function FilterRibbon(p: Props) {
  const [open, setOpen] = useState(false);
  const ribbon = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      if (!ribbon.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);
  const count =
    (p.visibleCount < p.totalNodes ? p.visibleCount + " of " : "") + quantity(p.totalNodes, "object");
  return (
    <nav
      className="filter-ribbon"
      aria-label="Graph display"
      ref={ribbon}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.preventDefault();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <div className="scope-info">
        {p.drillScope.length > 0 && (
          <button className="text-action" onClick={() => p.onDrillScopePop(-1)}>
            All
          </button>
        )}
        {p.drillScope.map((sc, idx) => (
          <span key={idx}>
            <ChevronRight />
            <button onClick={() => p.onDrillScopePop(idx)}>{sc.value}</button>
          </span>
        ))}
        {p.selectorQuery && (
          <button className="selector-chip" onClick={() => p.onSelectorChange("")} title="Remove selector">
            {p.selectorQuery}
            <X />
          </button>
        )}
        <span className="scope-size">
          {count} · {quantity(p.links, "link")}
        </span>
        {p.hasActiveFilters && (
          <button className="text-action" onClick={p.onResetAllFilters}>
            Reset
          </button>
        )}
      </div>
      {p.graphView && (
        <>
          <button
            className="btn compact ribbon-toggle"
            aria-expanded={open}
            aria-controls={id}
            ref={trigger}
            onClick={() => setOpen((value) => !value)}
          >
            <SlidersHorizontal /> Display
          </button>
          <div id={id} className={"view-options" + (open ? " open" : "")}>
            <label data-name="Group" title="Group objects on the graph">
              <Layers3 />
              <select
                value={p.groupBy}
                aria-label="Group by"
                onChange={(e) => p.onGroupByChange(e.target.value as GroupByMode)}
              >
                <option value="none">No grouping</option>
                <option value="database">Database</option>
                <option value="schema">Schema</option>
                <option value="folder">Folder</option>
                <option value="layer">Layer</option>
              </select>
            </label>
            {p.groupBy === "folder" && (
              <label data-name="Depth">
                <select
                  aria-label="Folder depth"
                  value={p.folderDepth}
                  onChange={(e) => p.onFolderDepthChange(Number(e.target.value) as FolderDepth)}
                >
                  <option value={0}>All levels</option>
                  <option value={1}>Level 1</option>
                  <option value={2}>Level 2</option>
                </select>
              </label>
            )}
            <label data-name="Color" title="Color objects by">
              <Palette />
              <select
                value={p.colorLens}
                aria-label="Color by"
                onChange={(e) => p.onColorLensChange(e.target.value as ColorLens)}
              >
                <option value="layer">Layer</option>
                <option value="schema">Schema</option>
                <option value="database">Database</option>
                <option value="materialization">Materialization</option>
                <option value="blast_radius">Impact</option>
                <option value="owner">Owner</option>
              </select>
            </label>
            <label data-name="Links" title="Choose how to handle connections through hidden objects">
              <Waypoints />
              <select
                value={p.edgeMode}
                aria-label="Link mode"
                onChange={(e) => p.onEdgeModeChange(e.target.value as FilterEdgeMode)}
              >
                <option value="strict">Direct links</option>
                <option value="bridge">
                  Bridge hidden{p.bridgedEdgeCount ? " (" + p.bridgedEdgeCount + ")" : ""}
                </option>
                <option value="boundary">
                  Include neighbors{p.boundaryCount ? " (" + p.boundaryCount + ")" : ""}
                </option>
              </select>
            </label>
          </div>
        </>
      )}
    </nav>
  );
}
