import { useEffect, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import "./App.css";
import { Workbench } from "./Workbench";
import { PasteSqlModal } from "./components/PasteSqlModal";
import { WelcomeView } from "./components/WelcomeView";
import { readWorkspaces, workspaceId, writeWorkspaces, type Workspace } from "./lib/workspaces";
import { parseSnapshot } from "./lib/snapshots";
import { readGraphSource, readSourceFile, SOURCE_ACCEPT } from "./lib/sources";
import {
  exportHtml,
  exportMermaid,
  generateDropScript,
  getSampleDatasets,
  isTauriRuntime,
  parsePaths,
  parseSqlText,
  pickSourcePaths,
  savePngOutput,
  saveTextOutput,
} from "./lib/backend";
import type { DataFlowGraph, Dialect, SampleDataset } from "./types/graph";

type Source = { kind: "text"; value: string } | { kind: "paths"; paths: string[] };
type Session = { workspace: Workspace; source?: Source };

export function App() {
  const [session, setSession] = useState<Session>();
  const [recent, setRecent] = useState<Workspace[]>([]);
  const [saved, setSaved] = useState(readWorkspaces);
  const [samples, setSamples] = useState<SampleDataset[]>([]);
  const [dialect, setDialect] = useState<Dialect>("auto");
  const [isDark, setIsDark] = useState(() => window.matchMedia?.("(prefers-color-scheme: dark)").matches);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [error, setError] = useState<string>();
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const desktop = isTauriRuntime();
  const busy = useRef(false);
  const dialectRef = useRef(dialect);
  dialectRef.current = dialect;

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
  }, [isDark]);

  useEffect(() => {
    getSampleDatasets()
      .then(setSamples)
      .catch((e) => setError(String(e)));
  }, []);

  function openWorkspace(workspace: Workspace, source?: Source) {
    if (!workspace.graph.nodes.length) {
      throw new Error(
        workspace.graph.warnings[0] ||
          "No objects found. Check the dialect or include a table, view or query with a source.",
      );
    }
    setSession({ workspace, source });
    setRecent((items) => [workspace, ...items.filter((w) => w.graph !== workspace.graph)].slice(0, 4));
    setError(undefined);
    setPasteOpen(false);
  }

  function load(graph: DataFlowGraph, label: string, source?: Source) {
    openWorkspace({ id: workspaceId(), graph, label }, source);
  }

  async function run(action: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    setError(undefined);
    try {
      await action();
    } catch (e) {
      setError(String(e));
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }

  async function loadPaths(paths: string[]) {
    if (!paths.length) return;
    const name = paths[0].split(/[/\\]/).pop() || "Source";
    const label = paths.length === 1 ? name : name + " + " + (paths.length - 1) + " more";
    const graph = await parsePaths(paths, dialectRef.current);
    // A snapshot's source is descriptive metadata. Re-read only user-selected paths.
    load(parseSnapshot(graph), label, { kind: "paths", paths });
  }

  function openFile(folder = false) {
    if (!desktop) return fileInput.current?.click();
    run(async () => loadPaths(await pickSourcePaths(folder)));
  }

  useEffect(() => {
    if (!desktop) return;
    const listener = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (document.querySelector("dialog[open]")) {
        setDragging(false);
        return;
      }
      setDragging(payload.type === "enter" || payload.type === "over");
      if (payload.type === "drop") run(() => loadPaths(payload.paths));
    });
    return () => {
      void listener.then((unlisten) => unlisten());
    };
  }, [desktop]);

  function openBrowserFile(file: File) {
    run(async () => {
      const text = await readSourceFile(file);
      const { graph, snapshot } = await readGraphSource(text, file.name, dialect, parseSqlText);
      load(graph, file.name, snapshot ? undefined : { kind: "text", value: text });
    });
  }

  function changeDialect(next: Dialect) {
    if (!session?.source) return;
    const { workspace, source } = session;
    run(async () => {
      const graph =
        source.kind === "paths"
          ? parseSnapshot(await parsePaths(source.paths, next))
          : await parseSqlText(source.value, next, workspace.graph.source);
      load(graph, workspace.label, source);
    });
  }

  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") {
        e.preventDefault();
        openFile();
      }
    }
    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  });

  const sourceActions = {
    isDark,
    onToggleTheme: () => setIsDark((d) => !d),
    onOpenFile: () => openFile(),
    onOpenFolder: desktop ? () => openFile(true) : undefined,
  };

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden"
      onDragOver={(e) => {
        if (desktop || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        if (!document.querySelector("dialog[open]")) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (desktop || document.querySelector("dialog[open]")) return;
        const files = e.dataTransfer.files;
        if (files.length > 1)
          setError("Drop one file at a time. To scan a project, open its folder in the desktop app.");
        else if (files[0]) openBrowserFile(files[0]);
      }}
    >
      <input
        ref={fileInput}
        type="file"
        className="hidden"
        accept={SOURCE_ACCEPT}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) openBrowserFile(file);
        }}
      />
      {loading && <div className="load-bar" role="status" aria-label="Reading lineage" />}
      {error && !pasteOpen && (
        <div role="alert" className="error-bar">
          <span>{error}</span>
          <button onClick={() => setError(undefined)}>Dismiss</button>
        </div>
      )}
      {session ? (
        <Workbench
          key={session.workspace.id}
          workspace={session.workspace}
          {...sourceActions}
          onPaste={() => setPasteOpen(true)}
          onHome={() => {
            setSession(undefined);
            setError(undefined);
          }}
          onDialectChange={session.source ? changeDialect : undefined}
          saved={saved}
          onSave={(item) => {
            const next = [item, ...saved];
            writeWorkspaces(next);
            setSaved(next);
          }}
          onExportHtml={exportHtml}
          onParse={parseSqlText}
          onSaveText={saveTextOutput}
          onSavePng={savePngOutput}
          onExportMermaid={desktop ? exportMermaid : undefined}
          onGenerateScript={desktop ? generateDropScript : undefined}
        />
      ) : (
        <WelcomeView
          {...sourceActions}
          samples={samples}
          saved={saved}
          dialect={dialect}
          onDialectChange={setDialect}
          onOpenPaste={() => setPasteOpen(true)}
          recent={recent.filter((w) => !saved.some((s) => s.graph === w.graph))}
          onRemove={(id) => {
            const next = saved.filter((w) => w.id !== id);
            try {
              if (next.length !== saved.length) writeWorkspaces(next);
              setSaved(next);
              setRecent((items) =>
                items.filter((w) => w.id !== id && w.graph !== saved.find((s) => s.id === id)?.graph),
              );
            } catch {
              setError("Could not update local storage.");
            }
          }}
          onRestore={openWorkspace}
          onLoadSample={(sample, column) =>
            run(async () => {
              const ext = sample.dialect === "dbt" ? "json" : sample.dialect === "denodo" ? "vql" : "sql";
              const graph = await parseSqlText(
                sample.content,
                sample.dialect as Dialect,
                sample.id + "." + ext,
              );
              const view = column && graph.nodes.find((n) => n.label === "mv_daily_gmv");
              const trace: [string, string] | undefined = view && column ? [view.id, column] : undefined;
              openWorkspace(
                { id: workspaceId(), graph, label: sample.name, trace },
                { kind: "text", value: sample.content },
              );
            })
          }
        />
      )}
      {pasteOpen && (
        <PasteSqlModal
          defaultDialect={dialect}
          loading={loading}
          error={error}
          onClose={() => {
            setPasteOpen(false);
            setError(undefined);
          }}
          onSubmit={(text, selected) =>
            run(async () => {
              const { graph, snapshot } = await readGraphSource(text, "pasted_sql", selected, parseSqlText);
              load(
                graph,
                snapshot ? "Pasted graph" : "Pasted SQL",
                snapshot ? undefined : { kind: "text", value: text },
              );
            })
          }
        />
      )}
      {dragging && (
        <div className="file-overlay">Drop SQL, VQL, a dbt manifest or Graph JSON to open it</div>
      )}
    </div>
  );
}

export default App;
