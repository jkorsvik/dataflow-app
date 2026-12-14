import React, { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  Code2,
  Download,
  FileCode2,
  FileJson,
  FileText,
  FolderOpen,
  GitBranch,
  Image as ImageIcon,
  Layers,
  Maximize,
  Minimize,
  Moon,
  Search,
  Sparkles,
  Sun,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import type { Dialect, GroupByMode } from "../types/graph";

interface TopBarProps {
  hasGraph: boolean;
  graphSource?: string;
  dialect: Dialect;
  onDialectChange?: (dialect: Dialect) => void;
  isDark: boolean;
  onToggleTheme: () => void;
  zenMode: boolean;
  onToggleZenMode: () => void;
  groupBy?: GroupByMode;
  onGroupByChange?: (mode: GroupByMode) => void;
  groupBySchema: boolean;
  onToggleGroupBySchema: () => void;
  focusCount: number;
  onClearFocus: () => void;
  droppedCount: number;
  canUndo: boolean;
  onUndo?: () => void;
  onOpenFile?: () => void;
  onOpenFolder?: () => void;
  onOpenPaste?: () => void;
  onOpenSearch: () => void;
  onOpenDropModal: () => void;
  onExportHtml?: () => void;
  onExportMermaid: () => void;
  onExportSvg: () => void;
  onExportPng: () => void;
  onExportJson: () => void;
  onBackHome?: () => void;
  readOnly?: boolean;
}

export const DIALECT_OPTIONS: { value: Dialect; label: string }[] = [
  { value: "auto", label: "Auto Detect" },
  { value: "denodo", label: "Denodo VQL" },
  { value: "dbt", label: "dbt" },
  { value: "postgres", label: "PostgreSQL" },
  { value: "snowflake", label: "Snowflake" },
  { value: "redshift", label: "Redshift" },
  { value: "bigquery", label: "BigQuery" },
  { value: "duckdb", label: "DuckDB" },
  { value: "spark", label: "Spark / Databricks" },
  { value: "clickhouse", label: "ClickHouse" },
  { value: "trino", label: "Trino / Presto" },
  { value: "mysql", label: "MySQL" },
  { value: "tsql", label: "T-SQL" },
  { value: "oracle", label: "Oracle" },
  { value: "sqlite", label: "SQLite" },
  { value: "ansi", label: "ANSI SQL" },
];

export const TopBar: React.FC<TopBarProps> = ({
  hasGraph,
  graphSource,
  dialect,
  onDialectChange,
  isDark,
  onToggleTheme,
  zenMode,
  onToggleZenMode,
  groupBy,
  onGroupByChange,
  groupBySchema,
  onToggleGroupBySchema,
  focusCount,
  onClearFocus,
  droppedCount,
  canUndo,
  onUndo,
  onOpenFile,
  onOpenFolder,
  onOpenPaste,
  onOpenSearch,
  onOpenDropModal,
  onExportHtml,
  onExportMermaid,
  onExportSvg,
  onExportPng,
  onExportJson,
  onBackHome,
  readOnly = false,
}) => {
  const [exportOpen, setExportOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, []);

  return (
    <header className="h-12 shrink-0 px-3 border-b border-[var(--df-border)] bg-[var(--df-surface)] flex items-center justify-between gap-2 select-none">
      {/* Brand + Source Path */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onBackHome}
          disabled={!onBackHome}
          className="inline-flex items-center gap-2 px-2 py-1 rounded-lg hover:bg-[var(--df-surface-2)] transition-colors disabled:pointer-events-none"
        >
          <span className="w-6 h-6 rounded-lg bg-[var(--df-accent)] text-white flex items-center justify-center shadow-sm">
            <GitBranch className="w-3.5 h-3.5" />
          </span>
          <span className="text-sm font-bold tracking-tight text-[var(--df-text)]">DataFlow</span>
        </button>

        {graphSource && (
          <span
            title={graphSource}
            className="hidden lg:inline-block max-w-xs truncate px-2 py-0.5 rounded-md bg-[var(--df-surface-2)] border border-[var(--df-border)] text-[11px] font-mono text-[var(--df-text-muted)]"
          >
            {graphSource}
          </span>
        )}

        {hasGraph && focusCount > 0 && (
          <button
            type="button"
            onClick={onClearFocus}
            title="Clear focus subgraph"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--df-accent-soft)] text-[var(--df-accent)] text-[11px] font-semibold"
          >
            <span>Focus ({focusCount})</span>
            <X className="w-3 h-3" />
          </button>
        )}
      </div>

      {/* Center Actions: File / Folder / Paste / Search */}
      <div className="flex items-center gap-1.5">
        {!readOnly && (
          <>
            {onDialectChange && (
              <select
                aria-label="Dialect"
                value={dialect}
                onChange={(e) => onDialectChange(e.target.value as Dialect)}
                className="h-8 px-2 rounded-lg border border-[var(--df-border-strong)] bg-[var(--df-surface-2)] text-xs font-medium text-[var(--df-text)] outline-none focus:border-[var(--df-accent)]"
              >
                {DIALECT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            )}

            {onOpenFile && (
              <button
                type="button"
                onClick={onOpenFile}
                className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-lg border border-[var(--df-border-strong)] bg-[var(--df-surface)] hover:bg-[var(--df-surface-2)] text-xs font-medium text-[var(--df-text)]"
              >
                <FileCode2 className="w-3.5 h-3.5 text-[var(--df-accent)]" />
                <span className="hidden md:inline">File</span>
              </button>
            )}

            {onOpenFolder && (
              <button
                type="button"
                onClick={onOpenFolder}
                className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-lg border border-[var(--df-border-strong)] bg-[var(--df-surface)] hover:bg-[var(--df-surface-2)] text-xs font-medium text-[var(--df-text)]"
              >
                <FolderOpen className="w-3.5 h-3.5 text-[var(--df-accent)]" />
                <span className="hidden md:inline">Folder</span>
              </button>
            )}

            {onOpenPaste && (
              <button
                type="button"
                onClick={onOpenPaste}
                className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-lg border border-[var(--df-border-strong)] bg-[var(--df-surface)] hover:bg-[var(--df-surface-2)] text-xs font-medium text-[var(--df-text)]"
              >
                <Code2 className="w-3.5 h-3.5 text-[var(--df-accent)]" />
                <span className="hidden sm:inline">Paste</span>
              </button>
            )}
          </>
        )}

        {hasGraph && (
          <button
            type="button"
            onClick={onOpenSearch}
            className="h-8 px-2.5 inline-flex items-center gap-2 rounded-lg border border-[var(--df-border-strong)] bg-[var(--df-surface-2)] hover:border-[var(--df-accent)] text-xs text-[var(--df-text-muted)]"
          >
            <Search className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Search</span>
            <kbd className="hidden md:inline px-1.5 py-0.5 text-[10px] rounded bg-[var(--df-surface)] border border-[var(--df-border)] font-mono">
              ⌘K
            </kbd>
          </button>
        )}
      </div>

      {/* Right Tools: Group / Zen / Undo / DROP / Export / Theme */}
      <div className="flex items-center gap-1.5">
        {hasGraph && (
          <>
            {onGroupByChange ? (
              <div className="inline-flex items-center h-8 px-2 gap-1.5 rounded-lg border border-[var(--df-border-strong)] bg-[var(--df-surface)] text-xs text-[var(--df-text)]">
                <Layers className="w-3.5 h-3.5 text-[var(--df-accent)] shrink-0" />
                <select
                  aria-label="Cluster grouping mode"
                  value={groupBy ?? (groupBySchema ? "schema" : "none")}
                  onChange={(e) => onGroupByChange(e.target.value as GroupByMode)}
                  className="bg-transparent text-xs font-medium text-[var(--df-text)] outline-none cursor-pointer"
                >
                  <option value="none">Flat</option>
                  <option value="folder">By Folder</option>
                  <option value="layer">By Layer</option>
                  <option value="schema">By Schema</option>
                </select>
              </div>
            ) : (
              <button
                type="button"
                onClick={onToggleGroupBySchema}
                title="Toggle schema swimlane containers"
                className={`h-8 px-2.5 inline-flex items-center gap-1.5 rounded-lg border text-xs font-medium transition-colors ${
                  groupBySchema
                    ? "border-[var(--df-accent)] bg-[var(--df-accent-soft)] text-[var(--df-accent)]"
                    : "border-[var(--df-border-strong)] bg-[var(--df-surface)] hover:bg-[var(--df-surface-2)] text-[var(--df-text)]"
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">Schemas</span>
              </button>
            )}

            <button
              type="button"
              onClick={onToggleZenMode}
              title="Toggle Zen canvas mode (Ctrl+\)"
              className={`h-8 w-8 inline-flex items-center justify-center rounded-lg border transition-colors ${
                zenMode
                  ? "border-[var(--df-accent)] bg-[var(--df-accent-soft)] text-[var(--df-accent)]"
                  : "border-[var(--df-border-strong)] bg-[var(--df-surface)] hover:bg-[var(--df-surface-2)] text-[var(--df-text-muted)]"
              }`}
            >
              {zenMode ? <Minimize className="w-3.5 h-3.5" /> : <Maximize className="w-3.5 h-3.5" />}
            </button>

            {canUndo && onUndo && (
              <button
                type="button"
                onClick={onUndo}
                title="Undo last graph edit"
                className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-[var(--df-border-strong)] bg-[var(--df-surface)] hover:bg-[var(--df-surface-2)] text-[var(--df-text)]"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={onOpenDropModal}
              className={`h-8 px-2.5 inline-flex items-center gap-1.5 rounded-lg border text-xs font-medium transition-colors ${
                droppedCount > 0
                  ? "border-rose-500/40 bg-rose-500/10 text-rose-500"
                  : "border-[var(--df-border-strong)] bg-[var(--df-surface)] hover:bg-[var(--df-surface-2)] text-[var(--df-text)]"
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">DROP</span>
              {droppedCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[10px] font-bold">
                  {droppedCount}
                </span>
              )}
            </button>

            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setExportOpen((v) => !v)}
                className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-lg bg-[var(--df-accent)] text-white text-xs font-medium shadow-sm hover:opacity-95"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Export</span>
                <ChevronDown className="w-3 h-3 opacity-80" />
              </button>

              {exportOpen && (
                <div className="absolute right-0 mt-1.5 w-48 rounded-xl border border-[var(--df-border-strong)] bg-[var(--df-surface)] shadow-xl py-1 z-50 text-xs">
                  {onExportHtml && (
                    <button
                      type="button"
                      onClick={() => {
                        setExportOpen(false);
                        onExportHtml();
                      }}
                      className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-[var(--df-surface-2)] text-[var(--df-text)]"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-[var(--df-accent)]" />
                      <span>Standalone HTML</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setExportOpen(false);
                      onExportSvg();
                    }}
                    className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-[var(--df-surface-2)] text-[var(--df-text)]"
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Vector SVG</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExportOpen(false);
                      onExportPng();
                    }}
                    className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-[var(--df-surface-2)] text-[var(--df-text)]"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-sky-500" />
                    <span>HiDPI 2× PNG</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExportOpen(false);
                      onExportMermaid();
                    }}
                    className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-[var(--df-surface-2)] text-[var(--df-text)]"
                  >
                    <FileText className="w-3.5 h-3.5 text-amber-500" />
                    <span>Mermaid Flowchart</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExportOpen(false);
                      onExportJson();
                    }}
                    className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-[var(--df-surface-2)] text-[var(--df-text)]"
                  >
                    <FileJson className="w-3.5 h-3.5 text-violet-500" />
                    <span>Schema v2.1 JSON</span>
                  </button>
                </div>
              )}
            </div>
          </>
        )}

        <button
          type="button"
          onClick={onToggleTheme}
          title={isDark ? "Switch to light theme" : "Switch to dark theme"}
          className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-[var(--df-border-strong)] bg-[var(--df-surface)] hover:bg-[var(--df-surface-2)] text-[var(--df-text-muted)]"
        >
          {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
        </button>
      </div>
    </header>
  );
};
