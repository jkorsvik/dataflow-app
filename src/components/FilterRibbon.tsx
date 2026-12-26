import React, { useState } from "react";
import {
  ChevronRight,
  HelpCircle,
  Palette,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import type { SelectorResult } from "../lib/selectors";
import type {
  ColorLens,
  DrillScopeItem,
  FilterEdgeMode,
} from "../types/graph";

interface FilterRibbonProps {
  totalNodes: number;
  visibleCount: number;
  drillScope: DrillScopeItem[];
  onDrillScopePop: (toIndex: number) => void;
  selectorQuery: string;
  onSelectorChange: (q: string) => void;
  selectorResult?: SelectorResult;
  edgeMode: FilterEdgeMode;
  onEdgeModeChange: (mode: FilterEdgeMode) => void;
  bridgedEdgeCount: number;
  boundaryCount: number;
  colorLens: ColorLens;
  onColorLensChange: (lens: ColorLens) => void;
  hasActiveFilters: boolean;
  onResetAllFilters: () => void;
}

const EDGE_MODE_ITEMS: { value: FilterEdgeMode; label: string; title: string }[] = [
  { value: "strict", label: "Strict", title: "Show direct edges only within filtered nodes" },
  {
    value: "bridge",
    label: "Bridge ⇢",
    title: "Keep transitive lineage edges across hidden intermediate layers",
  },
  {
    value: "boundary",
    label: "±1 Stubs",
    title: "Include direct upstream/downstream boundary nodes outside filter",
  },
];

const LENS_OPTIONS: { value: ColorLens; label: string }[] = [
  { value: "layer", label: "Layer / Class" },
  { value: "schema", label: "Schema" },
  { value: "database", label: "Database" },
  { value: "materialization", label: "Materialization" },
  { value: "blast_radius", label: "Blast Radius" },
  { value: "owner", label: "Owner" },
];

export const FilterRibbon: React.FC<FilterRibbonProps> = ({
  totalNodes,
  visibleCount,
  drillScope,
  onDrillScopePop,
  selectorQuery,
  onSelectorChange,
  selectorResult,
  edgeMode,
  onEdgeModeChange,
  bridgedEdgeCount,
  boundaryCount,
  colorLens,
  onColorLensChange,
  hasActiveFilters,
  onResetAllFilters,
}) => {
  const [helpOpen, setHelpOpen] = useState(false);

  return (
    <div className="h-9 shrink-0 px-3 border-b border-[var(--df-border)] bg-[var(--df-surface)] flex items-center justify-between gap-2 select-none z-30">
      {/* Left: Drilldown Breadcrumbs & Filter Indicator */}
      <div className="flex items-center gap-1 min-w-0 max-w-[30%] overflow-x-auto">
        <button
          type="button"
          onClick={() => onDrillScopePop(-1)}
          className={`px-2 py-0.5 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
            drillScope.length === 0
              ? "text-[var(--df-text)] font-semibold bg-[var(--df-surface-2)]"
              : "text-[var(--df-accent)] hover:bg-[var(--df-accent-soft)]"
          }`}
        >
          All ({totalNodes})
        </button>

        {drillScope.map((sc, idx) => (
          <React.Fragment key={`${sc.kind}-${sc.value}-${idx}`}>
            <ChevronRight className="w-3 h-3 text-[var(--df-text-subtle)] shrink-0" />
            <button
              type="button"
              onClick={() => onDrillScopePop(idx)}
              className={`px-1.5 py-0.5 rounded text-[11px] font-mono whitespace-nowrap ${
                idx === drillScope.length - 1
                  ? "bg-[var(--df-accent-soft)] text-[var(--df-accent)] font-semibold"
                  : "text-[var(--df-text-muted)] hover:bg-[var(--df-surface-2)]"
              }`}
              title={`${sc.kind}: ${sc.value}`}
            >
              {sc.value}
            </button>
          </React.Fragment>
        ))}

        {drillScope.length > 0 && (
          <button
            type="button"
            onClick={() => onDrillScopePop(-1)}
            title="Exit scope drilldown"
            className="p-0.5 rounded hover:bg-[var(--df-surface-2)] text-[var(--df-text-subtle)] shrink-0"
          >
            <X className="w-3 h-3" />
          </button>
        )}

        {hasActiveFilters && (
          <button
            type="button"
            onClick={onResetAllFilters}
            title="Clear active filters"
            className="ml-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--df-accent-soft)] text-[var(--df-accent)] text-[10.5px] font-medium whitespace-nowrap"
          >
            <SlidersHorizontal className="w-2.5 h-2.5" />
            <span>
              {visibleCount}/{totalNodes}
            </span>
            <X className="w-2.5 h-2.5" />
          </button>
        )}
      </div>

      {/* Center: Composable dbt-style Selector Bar */}
      <div className="flex-1 max-w-md relative flex items-center">
        <div
          className={`w-full h-7 px-2 rounded-lg border flex items-center gap-1.5 bg-[var(--df-surface-2)] transition-colors ${
            selectorResult && !selectorResult.valid
              ? "border-amber-500/70"
              : selectorQuery.trim()
                ? "border-[var(--df-accent)]"
                : "border-[var(--df-border)] focus-within:border-[var(--df-accent)]"
          }`}
        >
          <Sparkles className="w-3 h-3 text-[var(--df-accent)] shrink-0" />
          <input
            type="text"
            aria-label="dbt selector filter"
            value={selectorQuery}
            onChange={(e) => onSelectorChange(e.target.value)}
            placeholder="Selector: +model+2 · schema:raw_vault · tag:regulatory · -mat:view"
            className="flex-1 min-w-0 bg-transparent text-[11.5px] font-mono text-[var(--df-text)] placeholder:text-[var(--df-text-subtle)] outline-none"
          />
          {selectorQuery.trim() !== "" && selectorResult && (
            <span
              className={`px-1.5 py-0.2 rounded text-[10px] font-mono font-semibold whitespace-nowrap ${
                selectorResult.valid
                  ? "bg-[var(--df-accent-soft)] text-[var(--df-accent)]"
                  : "bg-amber-500/15 text-amber-500"
              }`}
              title={selectorResult.error ?? selectorResult.summary}
            >
              {selectorResult.valid ? selectorResult.summary : "syntax?"}
            </span>
          )}
          {selectorQuery !== "" && (
            <button
              type="button"
              onClick={() => onSelectorChange("")}
              title="Clear selector"
              className="p-0.5 rounded hover:bg-[var(--df-border)] text-[var(--df-text-subtle)]"
            >
              <X className="w-3 h-3" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setHelpOpen((v) => !v)}
            title="Selector syntax cheatsheet"
            className="p-0.5 rounded hover:bg-[var(--df-border)] text-[var(--df-text-subtle)]"
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </button>
        </div>

        {helpOpen && (
          <div className="absolute top-8 left-0 right-0 z-50 rounded-xl border border-[var(--df-border-strong)] bg-[var(--df-surface)] shadow-2xl p-3 text-[11px] space-y-1.5">
            <div className="flex items-center justify-between font-semibold text-[var(--df-text)]">
              <span>Composable Selector Syntax</span>
              <button
                type="button"
                onClick={() => setHelpOpen(false)}
                className="text-[var(--df-text-subtle)] hover:text-[var(--df-text)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-1 font-mono text-[10.5px] text-[var(--df-text-muted)]">
              {[
                ["+rv_likviditet_seg_aggr+2", "All upstream + 2 hops downstream"],
                ["schema:raw_vault,marts", "Multi-schema filter"],
                ["layer:source,mart -mat:view", "Include layers, exclude views"],
                ["strategy:merge lang:python", "Filter by write strategy or language"],
                ["cache:full", "Filter Denodo cached views"],
                ["tag:regulatory owner:treasury*", "Tag + owner wildcard match"],
              ].map(([ex, desc]) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => {
                    onSelectorChange(ex);
                    setHelpOpen(false);
                  }}
                  className="text-left px-2 py-1 rounded hover:bg-[var(--df-surface-2)] flex items-center justify-between gap-2"
                >
                  <code className="text-[var(--df-accent)]">{ex}</code>
                  <span className="font-sans text-[10px] text-[var(--df-text-subtle)]">{desc}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Right: Edge Behavior Mode + Color Lens */}
      <div className="flex items-center gap-2 shrink-0">
        <div
          className="inline-flex items-center rounded-lg border border-[var(--df-border)] bg-[var(--df-surface-2)] p-0.5"
          role="group"
          aria-label="Filter edge mode"
        >
          {EDGE_MODE_ITEMS.map((item) => {
            const active = edgeMode === item.value;
            const badge =
              item.value === "bridge" && bridgedEdgeCount > 0 && active
                ? ` (${bridgedEdgeCount})`
                : item.value === "boundary" && boundaryCount > 0 && active
                  ? ` (+${boundaryCount})`
                  : "";
            return (
              <button
                key={item.value}
                type="button"
                onClick={() => onEdgeModeChange(item.value)}
                title={item.title}
                className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium whitespace-nowrap transition-colors ${
                  active
                    ? "bg-[var(--df-surface)] text-[var(--df-accent)] shadow-sm font-semibold"
                    : "text-[var(--df-text-muted)] hover:text-[var(--df-text)]"
                }`}
              >
                {item.label}
                {badge}
              </button>
            );
          })}
        </div>

        <div className="h-7 px-2 inline-flex items-center gap-1 rounded-lg border border-[var(--df-border)] bg-[var(--df-surface-2)] text-[11px]">
          <Palette className="w-3 h-3 text-[var(--df-accent)] shrink-0" />
          <select
            aria-label="Color lens"
            value={colorLens}
            onChange={(e) => onColorLensChange(e.target.value as ColorLens)}
            className="bg-transparent text-[11px] font-medium text-[var(--df-text)] outline-none cursor-pointer"
          >
            {LENS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                Color: {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
};
