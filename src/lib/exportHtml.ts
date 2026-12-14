import type { DataFlowGraph } from "../types/graph";

function htmlEscape(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeJsonForScript(payload: string): string {
  return payload.replace(/</g, "\\u003c");
}

export async function renderStandaloneHtml(
  graph: DataFlowGraph,
  options: { title?: string; theme?: "auto" | "light" | "dark"; focus?: string[] } = {},
): Promise<string> {
  const { default: viewerHtmlTemplate } = await import("../../src-tauri/templates/viewer.html?raw");
  const resolvedTitle =
    options.title?.trim() ||
    graph.source.split(/[/\\]/).filter(Boolean).pop() ||
    "DataFlow";
  const resolvedTheme =
    options.theme === "light" || options.theme === "dark" ? options.theme : "auto";
  const focus = options.focus ?? [];

  const graphJson = JSON.stringify(graph);
  const focusJson = JSON.stringify(focus);
  const payloadJson = JSON.stringify({
    title: resolvedTitle,
    theme: resolvedTheme,
    focus,
    graph,
  });

  return viewerHtmlTemplate
    .replace("__DATAFLOW_PAYLOAD__", () => safeJsonForScript(payloadJson))
    .replace("__TITLE__", () => htmlEscape(resolvedTitle))
    .replace("__THEME__", () => resolvedTheme)
    .replace("__FOCUS_JSON__", () => safeJsonForScript(focusJson))
    .replace("__GRAPH_JSON__", () => safeJsonForScript(graphJson));
}
