import { SOURCE_EXTENSIONS } from "./sources";
import { downloadFile } from "./download";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { writeFile, writeTextFile } from "@tauri-apps/plugin-fs";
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

export async function pickSourcePaths(directory = false): Promise<string[]> {
  if (!isTauriRuntime()) return [];
  const selected = await open({
    directory,
    multiple: !directory,
    filters: directory
      ? undefined
      : [
          {
            name: "DataFlow Sources",
            extensions: SOURCE_EXTENSIONS,
          },
        ],
  });
  if (!selected) return [];
  return Array.isArray(selected) ? selected : [selected];
}

export async function savePngOutput(filename: string, blob: Blob): Promise<boolean> {
  if (isTauriRuntime()) {
    const path = await save({
      defaultPath: filename,
      filters: [{ name: "PNG image", extensions: ["png"] }],
    });
    if (!path) return false;
    await writeFile(path, new Uint8Array(await blob.arrayBuffer()));
  } else downloadFile(filename, blob);
  return true;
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
  downloadFile(defaultFilename, new Blob([content], { type: mime }));
  return true;
}
