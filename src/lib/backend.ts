import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import type {
  ColumnTraceResult,
  DataFlowGraph,
  Dialect,
  LayoutDirection,
  PathsBetweenResult,
  SampleDataset,
} from "../types/graph";
import { renderStandaloneHtml } from "./exportHtml";
import {
  wasmExportMermaid,
  wasmGenerateDropScript,
  wasmGetSamples,
  wasmParseSqlText,
  wasmPathsBetween,
  wasmTraceColumnLineage,
} from "./wasmEngine";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function getSampleDatasets(): Promise<SampleDataset[]> {
  if (isTauriRuntime()) {
    return invoke<SampleDataset[]>("get_sample_datasets");
  }
  return wasmGetSamples();
}

export async function parsePath(path: string, dialect: Dialect = "auto"): Promise<DataFlowGraph> {
  if (isTauriRuntime()) {
    return invoke<DataFlowGraph>("parse_path", { path, dialect });
  }
  throw new Error("Filesystem path parsing requires desktop Tauri runtime.");
}

export async function parsePaths(paths: string[], dialect: Dialect = "auto"): Promise<DataFlowGraph> {
  if (isTauriRuntime()) {
    return invoke<DataFlowGraph>("parse_paths", { paths, dialect });
  }
  throw new Error("Filesystem path parsing requires desktop Tauri runtime.");
}

export async function parseSqlText(
  content: string,
  dialect: Dialect = "auto",
  sourceName = "pasted_sql",
): Promise<DataFlowGraph> {
  if (isTauriRuntime()) {
    return invoke<DataFlowGraph>("parse_sql_text", { content, dialect, sourceName });
  }
  return wasmParseSqlText(content, dialect, sourceName);
}

export async function exportHtml(
  graph: DataFlowGraph,
  options: { title?: string; theme?: "auto" | "light" | "dark"; focus?: string[] } = {},
): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("export_html", {
      graph,
      title: options.title,
      theme: options.theme ?? "auto",
      focus: options.focus ?? [],
    });
  }
  return renderStandaloneHtml(graph, options);
}

export async function exportMermaid(
  graph: DataFlowGraph,
  direction: LayoutDirection = "LR",
): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("export_mermaid", { graph, direction });
  }
  return wasmExportMermaid(graph, direction);
}

export async function generateDropScript(
  graph: DataFlowGraph,
  targets: string[],
  options: { cascade?: boolean; includeDependents?: boolean; dialect?: Dialect } = {},
): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("generate_drop_script", {
      graph,
      targets,
      cascade: options.cascade ?? false,
      includeDependents: options.includeDependents ?? true,
      dialect: options.dialect,
    });
  }
  return wasmGenerateDropScript(graph, targets, options);
}

export async function traceColumnLineageRpc(
  graph: DataFlowGraph,
  nodeId: string,
  columnName: string,
): Promise<ColumnTraceResult> {
  if (isTauriRuntime()) {
    return invoke<ColumnTraceResult>("trace_column_lineage", {
      graph,
      nodeId,
      columnName,
    });
  }
  return wasmTraceColumnLineage(graph, nodeId, columnName);
}

export async function pathsBetweenRpc(
  graph: DataFlowGraph,
  startId: string,
  endId: string,
): Promise<PathsBetweenResult> {
  if (isTauriRuntime()) {
    return invoke<PathsBetweenResult>("paths_between", {
      graph,
      startId,
      endId,
    });
  }
  return wasmPathsBetween(graph, startId, endId);
}

export async function pickAndParseSource(
  dialect: Dialect = "auto",
  directory = false,
): Promise<DataFlowGraph | null> {
  if (!isTauriRuntime()) return null;
  const selected = await open({
    directory,
    multiple: !directory,
    filters: directory
      ? undefined
      : [
          {
            name: "DataFlow Sources",
            extensions: [
              "sql",
              "vql",
              "ddl",
              "psql",
              "pgdump",
              "tsql",
              "ora",
              "sqlite",
              "bq",
              "duckdb",
              "hql",
              "ch",
              "json",
            ],
          },
        ],
  });
  if (!selected) return null;
  if (Array.isArray(selected)) {
    return selected.length ? parsePaths(selected, dialect) : null;
  }
  return parsePath(selected, dialect);
}

export async function saveTextOutput(
  defaultFilename: string,
  content: string,
  mime = "text/plain",
): Promise<boolean> {
  if (isTauriRuntime()) {
    const ext = defaultFilename.split(".").pop() || "txt";
    const filePath = await save({
      defaultPath: defaultFilename,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (!filePath) return false;
    await writeTextFile(filePath, content);
    return true;
  }
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = defaultFilename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return true;
}

export function saveBlobOutput(defaultFilename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = defaultFilename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
