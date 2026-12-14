import React from "react";
import { Code2, FileCode2, FolderOpen, GitBranch, Sparkles } from "lucide-react";
import type { SampleDataset } from "../types/graph";

interface WelcomeViewProps {
  samples: SampleDataset[];
  onOpenFile: () => void;
  onOpenFolder: () => void;
  onOpenPaste: () => void;
  onLoadSample: (sample: SampleDataset) => void;
}

export const WelcomeView: React.FC<WelcomeViewProps> = ({
  samples,
  onOpenFile,
  onOpenFolder,
  onOpenPaste,
  onLoadSample,
}) => {
  return (
    <div className="flex-1 h-full overflow-y-auto flex flex-col items-center py-6 px-6 bg-[var(--df-bg)]">
      <div className="my-auto w-full max-w-4xl space-y-6">
        <div className="text-center space-y-3">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-[var(--df-accent)] text-white shadow-sm">
            <GitBranch className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--df-text)]">
            Explore SQL, dbt &amp; VQL Data Lineage
          </h1>
          <p className="text-sm text-[var(--df-text-muted)] max-w-xl mx-auto">
            Explore table and column-level lineage across 15 SQL dialects, 4-layer Denodo VQL architectures, and dbt projects or manifests—powered by a native Rust &amp; WebAssembly AST engine.
          </p>
        </div>

        {/* Primary Action Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <button
            type="button"
            onClick={onOpenFile}
            className="text-left p-4 rounded-xl border border-[var(--df-border-strong)] bg-[var(--df-surface)] hover:border-[var(--df-accent)] transition-colors space-y-2"
          >
            <FileCode2 className="w-5 h-5 text-[var(--df-accent)]" />
            <div className="font-semibold text-sm text-[var(--df-text)]">Open File</div>
            <p className="text-xs text-[var(--df-text-subtle)]">
              .sql, .vql, .psql, .ddl, or dbt manifest.json
            </p>
          </button>

          <button
            type="button"
            onClick={onOpenFolder}
            className="text-left p-4 rounded-xl border border-[var(--df-border-strong)] bg-[var(--df-surface)] hover:border-[var(--df-accent)] transition-colors space-y-2"
          >
            <FolderOpen className="w-5 h-5 text-[var(--df-accent)]" />
            <div className="font-semibold text-sm text-[var(--df-text)]">Open dbt / SQL Folder</div>
            <p className="text-xs text-[var(--df-text-subtle)]">
              Scan dbt_project.yml, models/, seeds/, or SQL folders
            </p>
          </button>

          <button
            type="button"
            onClick={onOpenPaste}
            className="text-left p-4 rounded-xl border border-[var(--df-border-strong)] bg-[var(--df-surface)] hover:border-[var(--df-accent)] transition-colors space-y-2"
          >
            <Code2 className="w-5 h-5 text-[var(--df-accent)]" />
            <div className="font-semibold text-sm text-[var(--df-text)]">Paste SQL / VQL</div>
            <p className="text-xs text-[var(--df-text-subtle)]">
              Analyze queries, DDL, or dbt models directly in memory
            </p>
          </button>
        </div>

        {/* Sample Datasets */}
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--df-text-subtle)]">
            <Sparkles className="w-3.5 h-3.5 text-[var(--df-accent)]" />
            <span>Try an Interactive Sample</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {samples.map((s) => {
              const isScale = s.id === "dbt_nordic_bank_scale";
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onLoadSample(s)}
                  className={`text-left p-4 rounded-xl border transition-colors flex flex-col justify-between gap-2 ${
                    isScale
                      ? "border-[var(--df-accent)]/50 bg-[var(--df-accent-soft)]/35 hover:border-[var(--df-accent)]"
                      : "border-[var(--df-border)] bg-[var(--df-surface)] hover:border-[var(--df-accent)] hover:bg-[var(--df-surface-2)]"
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--df-text)]">{s.name}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        {isScale && (
                          <span className="text-[9.5px] font-bold uppercase px-1.5 py-0.5 rounded bg-[var(--df-accent)]/15 text-[var(--df-accent)]">
                            180+ Scale
                          </span>
                        )}
                        <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-[var(--df-surface-2)] text-[var(--df-text-muted)]">
                          {s.dialect}
                        </span>
                      </div>
                    </div>
                    <p className="text-[11px] text-[var(--df-text-subtle)] leading-relaxed">
                      {s.description}
                    </p>
                  </div>
                  <span className="text-[11px] font-medium text-[var(--df-accent)]">
                    Load sample →
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
