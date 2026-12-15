import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Code2,
  Download,
  FileCode2,
  FileJson,
  FileText,
  FolderOpen,
  GitCompareArrows,
  Grid3X3,
  Image,
  LayoutDashboard,
  Maximize2,
  Minimize2,
  Network,
  Save,
  Search,
  Trash2,
  Undo2,
} from "lucide-react";
import type { ViewPreset } from "../lib/presets";
import { DIALECT_OPTIONS, type Dialect, type ViewMode } from "../types/graph";
import { Brand, ThemeButton } from "./Primitives";

interface Props {
  graphSource: string;
  structureOnly: boolean;
  dialect: Dialect;
  onDialectChange?: (dialect: Dialect) => void;
  isDark: boolean;
  onToggleTheme: () => void;
  zenMode: boolean;
  onToggleZenMode: () => void;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  presets: ViewPreset[];
  onApplyPreset: (preset: ViewPreset) => void;
  droppedCount: number;
  canUndo: boolean;
  onUndo: () => void;
  onOpenFile?: () => void;
  onOpenFolder?: () => void;
  onOpenPaste?: () => void;
  onOpenSearch: () => void;
  onOpenDropModal: () => void;
  onCompare: () => void;
  onExportHtml?: (limited: boolean) => void;
  onExportMermaid: () => void;
  onExportSvg: () => void;
  onExportPng: () => void;
  onExportJson: (limited: boolean) => void;
  onSaveWorkspace?: () => void;
  onBackHome?: () => void;
}

const views = {
  graph: { icon: Network, label: "Graph" },
  matrix: { icon: Grid3X3, label: "Matrix" },
  coupling: { icon: LayoutDashboard, label: "Coupling" },
};

type Menu = "file" | "views" | "export";

export function TopBar(p: Props) {
  const [limited, setLimited] = useState(p.structureOnly);
  const [open, setOpen] = useState<Menu | null>(null);
  const ref = useRef<HTMLElement>(null);
  const toggle = (key: Menu) => setOpen((prev) => (prev === key ? null : key));
  const run = (action: () => void) => () => {
    ref.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus();
    setOpen(null);
    action();
  };
  useEffect(() => {
    if (!open) return;
    function close(e: Event) {
      if (e.target instanceof Element && !ref.current?.querySelector(".menu-open")?.contains(e.target))
        setOpen(null);
    }
    document.addEventListener("pointerdown", close);
    document.addEventListener("focusin", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("focusin", close);
    };
  }, [open]);
  const Active = views[p.viewMode].icon;
  const dialect = DIALECT_OPTIONS.find((d) => d.value === p.dialect)?.label || p.dialect;

  return (
    <header
      className="topbar"
      ref={ref}
      onKeyDown={(e) => {
        if (!open || e.key !== "Escape") return;
        e.preventDefault();
        ref.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus();
        setOpen(null);
      }}
    >
      <h1 className="sr-only">
        {p.graphSource} · DataFlow {views[p.viewMode].label}
      </h1>
      <Brand onHome={p.onBackHome} />
      <div className={"menu-wrap source-wrap " + (open === "file" ? "menu-open" : "")}>
        <button
          className="file-trigger"
          onClick={() => toggle("file")}
          aria-expanded={open === "file"}
          title={p.graphSource}
          aria-label={"Source options for " + p.graphSource}
        >
          <span>
            <b>{p.graphSource}</b>
            <small>
              {dialect}
              {!p.onOpenFile && " · Offline viewer"}
            </small>
          </span>
          <ChevronDown />
        </button>
        {open === "file" && (
          <div className="df-menu source-menu">
            <b>{p.graphSource}</b>
            {p.onDialectChange ? (
              <label>
                Dialect
                <select
                  className="control"
                  value={p.dialect}
                  onChange={(e) => {
                    setOpen(null);
                    p.onDialectChange?.(e.target.value as Dialect);
                  }}
                >
                  {DIALECT_OPTIONS.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p>{dialect} · Saved snapshot</p>
            )}
            {p.onOpenFile && (
              <button onClick={run(p.onOpenFile)}>
                <FileCode2 /> Open file <kbd>Ctrl O</kbd>
              </button>
            )}
            {p.onOpenFolder && (
              <button onClick={run(p.onOpenFolder)}>
                <FolderOpen /> Open folder
              </button>
            )}
            {p.onOpenPaste && (
              <button onClick={run(p.onOpenPaste)}>
                <Code2 /> Paste SQL / VQL
              </button>
            )}
            {p.onSaveWorkspace && (
              <button title="Includes SQL and metadata in local storage" onClick={run(p.onSaveWorkspace)}>
                <Save /> Save workspace locally
              </button>
            )}
            <hr />
            <button onClick={run(p.onToggleZenMode)}>
              {p.zenMode ? (
                <>
                  <Minimize2 /> Show panels
                </>
              ) : (
                <>
                  <Maximize2 /> Hide panels
                </>
              )}
              <kbd>Ctrl \</kbd>
            </button>
            {!p.droppedCount && (
              <button onClick={run(p.onOpenDropModal)}>
                <Trash2 /> Review DROP script
              </button>
            )}
          </div>
        )}
      </div>
      <button
        type="button"
        className="quick-search"
        onClick={p.onOpenSearch}
        aria-label="Search lineage"
        title="Search lineage (Ctrl K)"
      >
        <Search />
        <span className="search-prompt">Search objects, columns or SQL</span>
        <span className="search-short">
          Search<span> lineage</span>
        </span>
        <kbd>{navigator.platform.startsWith("Mac") ? "⌘ K" : "Ctrl K"}</kbd>
      </button>
      <div className="top-actions edit-actions">
        {p.zenMode && (
          <button className="btn icon" title="Show panels" onClick={p.onToggleZenMode}>
            <Minimize2 />
          </button>
        )}
        {p.canUndo && (
          <button className="btn icon ghost" title="Undo last DROP mark" onClick={p.onUndo}>
            <Undo2 />
          </button>
        )}
        {p.droppedCount > 0 && (
          <button
            className="btn danger"
            title="Review DROP script"
            aria-label={"Review DROP script, " + p.droppedCount + " marked"}
            onClick={p.onOpenDropModal}
          >
            <Trash2 />
            <span>DROP</span> {p.droppedCount}
          </button>
        )}
      </div>
      <div className="top-actions view-actions">
        <div className={"menu-wrap " + (open === "views" ? "menu-open" : "")}>
          <button
            className="btn ghost"
            title="Saved architectural views & lenses"
            onClick={() => toggle("views")}
            aria-label="Views"
            aria-expanded={open === "views"}
          >
            <Active />
            <span>{views[p.viewMode].label}</span>
            <ChevronDown />
          </button>
          {open === "views" && (
            <div className="df-menu views-menu">
              <p>Views</p>
              {(Object.keys(views) as ViewMode[]).map((key) => {
                const Icon = views[key].icon;
                return (
                  <button key={key} onClick={run(() => p.onViewModeChange(key))}>
                    <Icon /> {views[key].label}
                    {p.viewMode === key && <Check className="ml-auto" />}
                  </button>
                );
              })}
              <hr />
              <p>Graph presets</p>
              {p.presets
                .filter((preset) => preset.viewMode === "graph")
                .map((preset) => (
                  <button
                    key={preset.id}
                    onClick={run(() => p.onApplyPreset(preset))}
                    title={preset.description}
                  >
                    {preset.label}
                  </button>
                ))}
              <hr />
              {p.onSaveWorkspace && (
                <button
                  title="Stores this graph and its SQL in local storage"
                  onClick={run(p.onSaveWorkspace)}
                >
                  <Save /> Save workspace locally
                </button>
              )}
              <button onClick={run(p.onToggleZenMode)}>
                {p.zenMode ? (
                  <>
                    <Minimize2 /> Show panels
                  </>
                ) : (
                  <>
                    <Maximize2 /> Hide panels
                  </>
                )}
                <kbd>Ctrl \</kbd>
              </button>
            </div>
          )}
        </div>
        <button
          type="button"
          className="btn ghost"
          title="Compare snapshots"
          aria-label="Compare snapshots"
          onClick={p.onCompare}
        >
          <GitCompareArrows />
          <span>Compare</span>
        </button>
        <div className={"menu-wrap " + (open === "export" ? "menu-open" : "")}>
          <button
            type="button"
            className="btn primary"
            aria-expanded={open === "export"}
            aria-label="Export"
            onClick={() => toggle("export")}
          >
            <Download />
            <span>Export</span>
            <ChevronDown />
          </button>
          {open === "export" && (
            <div className="df-menu export-menu">
              {p.viewMode === "graph" && (
                <>
                  <p>Current diagram</p>
                  <button onClick={run(p.onExportSvg)}>
                    <FileCode2 /> Vector SVG
                  </button>
                  <button onClick={run(p.onExportPng)}>
                    <Image /> PNG image · up to 2×
                  </button>
                  <hr />
                </>
              )}
              <p>Full graph</p>
              <button onClick={run(p.onExportMermaid)}>
                <FileText /> Mermaid
              </button>
              {p.onExportHtml && (
                <button onClick={run(() => p.onExportHtml?.(limited))}>
                  <FileCode2 /> Standalone HTML
                </button>
              )}
              <button onClick={run(() => p.onExportJson(limited))}>
                <FileJson /> Graph JSON
              </button>
              <hr />
              <label className="share-scope">
                Structure only
                <input
                  type="checkbox"
                  disabled={p.structureOnly}
                  checked={limited}
                  onChange={(e) => setLimited(e.target.checked)}
                />
              </label>
              <small>
                {limited
                  ? "Omits definitions and descriptive metadata from HTML and JSON. All object and column names remain visible."
                  : "HTML and JSON include stored SQL and metadata, even for hidden objects."}
              </small>
            </div>
          )}
        </div>
      </div>
      <ThemeButton isDark={p.isDark} onToggleTheme={p.onToggleTheme} />
    </header>
  );
}
