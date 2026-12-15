import { quantity } from "../lib/format";
import { version } from "../../package.json";
import { useState } from "react";
import {
  ArrowRight,
  Box,
  Boxes,
  Braces,
  ChevronRight,
  Code2,
  Columns3,
  Database,
  FileUp,
  FolderOpen,
  GitBranch,
  History,
  Layers3,
  LockKeyhole,
  Snowflake,
  Table2,
  X,
} from "lucide-react";
import { Brand, ThemeButton } from "./Primitives";
import { DIALECT_OPTIONS } from "../types/graph";
import type { Dialect, SampleDataset } from "../types/graph";
import type { Workspace } from "../lib/workspaces";

const examples = {
  postgres_ecommerce: { icon: Database, detail: "From order tables to reporting views" },
  dbt_manifest: { icon: Box, detail: "Models, sources and exposures" },
  denodo_enterprise: { icon: Layers3, detail: "Four layers of virtual views" },
  snowflake_medallion: { icon: Snowflake, detail: "Sales data from raw orders to KPIs" },
  bigquery_clickstream: { icon: Braces, detail: "Sessions and funnel conversions" },
  dbt_nordic_bank_scale: { icon: Boxes, detail: "Owners, schemas and 180 objects" },
};

interface Props {
  saved: Workspace[];
  recent: Workspace[];
  onRestore: (workspace: Workspace) => void;
  onRemove: (id: string) => void;
  samples: SampleDataset[];
  onOpenFile: () => void;
  onOpenFolder?: () => void;
  onOpenPaste: () => void;
  onLoadSample: (sample: SampleDataset, column?: string) => void;
  isDark: boolean;
  onToggleTheme: () => void;
  dialect: Dialect;
  onDialectChange: (dialect: Dialect) => void;
}

// A small, interactive excerpt from the bundled Snowflake sample.
const mappings = [
  ["order_ts", "order_day", "Expression"],
  ["region", "region", "Pass-through"],
  ["amount_usd", "gmv_usd", "Aggregation"],
  ["order_id", "orders_count", "Aggregation"],
];

function SampleTrace({ open }: { open: (column: string) => void }) {
  const [selected, setSelected] = useState(2);
  return (
    <section className="example-trace" aria-label="Interactive Snowflake example">
      <div className="example-head">
        <GitBranch /> Column lineage <span>Snowflake sample</span>
      </div>
      <div className="example-graph">
        {[0, 1].map((side) => (
          <div key={side} className="example-node">
            <b>
              {side ? <Layers3 /> : <Table2 />}
              {side ? "mv_daily_gmv" : "fct_orders"}
            </b>
            {mappings.map((mapping, i) => (
              <button type="button" key={i} aria-pressed={selected === i} onClick={() => setSelected(i)}>
                <Columns3 />
                {mapping[side]}
                {!side && <span aria-hidden="true" className="demo-edge" />}
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="example-foot">
        <span>{mappings[selected][2]}</span>
        <button className="text-action" onClick={() => open(mappings[selected][1])}>
          Trace {mappings[selected][1]} <ArrowRight />
        </button>
      </div>
    </section>
  );
}

export function WelcomeView(p: Props) {
  const snowflake = p.samples.find((s) => s.id === "snowflake_medallion");
  const samples = [...p.samples].sort(
    (a, b) => Object.keys(examples).indexOf(a.id) - Object.keys(examples).indexOf(b.id),
  );
  return (
    <>
      <header className="topbar home-head">
        <Brand version={version} />
        <span title="Parsing and analysis happen on this device.">
          <LockKeyhole /> Local processing
        </span>
        <ThemeButton {...p} />
      </header>
      <main className="home">
        <div className="home-inner">
          <section className="home-hero">
            <div className="hero-copy">
              <h1>
                Explore your
                <br />
                data lineage
              </h1>
              <p>
                Trace a column to its source and see what a change could affect. Start with SQL, dbt or
                Denodo VQL.
              </p>
              <div className="home-actions">
                <button className="btn primary" onClick={p.onOpenFile}>
                  <FileUp /> Open file
                </button>
                <button className="btn" onClick={p.onOpenPaste}>
                  <Code2 /> Paste SQL
                </button>
                {p.onOpenFolder && (
                  <button className="btn" onClick={p.onOpenFolder}>
                    <FolderOpen /> Folder
                  </button>
                )}
              </div>
              <div className="dialect-picker">
                <span>or drop a file here</span>
                <select
                  value={p.dialect}
                  onChange={(e) => p.onDialectChange(e.target.value as Dialect)}
                  aria-label="Source dialect"
                  title="Choose a dialect when opening a file"
                >
                  {DIALECT_OPTIONS.map(({ value, label }) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {snowflake ? (
              <SampleTrace open={(column) => p.onLoadSample(snowflake, column)} />
            ) : (
              <div className="example-trace" aria-label="Loading samples" />
            )}
          </section>
          {[p.saved, p.recent].map(
            (items, index) =>
              !!items.length && (
                <section className="home-section" key={index}>
                  <h2>{index ? "Recent this session" : "Saved workspaces"}</h2>
                  <div className="example-grid workspace-grid">
                    {items.map((w) => (
                      <div className="saved-row" key={w.id}>
                        <button type="button" onClick={() => p.onRestore(w)}>
                          <span className="sample-icon">{index ? <History /> : <GitBranch />}</span>
                          <span>
                            <b>{w.label}</b>
                            <small>
                              {quantity(w.graph.nodes.length, "object")} · {w.graph.dialect}
                              {w.savedAt && " · " + new Date(w.savedAt).toLocaleString()}
                            </small>
                          </span>
                        </button>
                        <button
                          className="btn icon ghost"
                          title={"Remove " + w.label}
                          aria-label={"Remove " + w.label}
                          onClick={() => p.onRemove(w.id)}
                        >
                          <X />
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              ),
          )}
          <section className="home-section">
            <h2>Explore a sample</h2>
            <div className="example-grid">
              {samples.map((sample) => {
                const data = examples[sample.id as keyof typeof examples];
                const Icon = data?.icon ?? Database;
                return (
                  <button key={sample.id} type="button" onClick={() => p.onLoadSample(sample)}>
                    <span className="sample-icon" data-sample={sample.id}>
                      <Icon />
                    </span>
                    <span>
                      <b>{sample.name}</b>
                      <small>{data?.detail || sample.description}</small>
                    </span>
                    <ChevronRight />
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </main>
    </>
  );
}
