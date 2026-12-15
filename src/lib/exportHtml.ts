import type { DataFlowGraph } from "../types/graph";

function htmlEscape(input: string): string {
  return input.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function safeJsonForScript(payload: string): string {
  return payload.replace(/</g, "\\u003c");
}

async function viewerTemplate(): Promise<string> {
  // The hosted app fetches the HTML asset on export. In the portable app
  // the URL embeds its contents. Vite rewrites served HTML in development.
  if (import.meta.env.DEV || import.meta.env.SSR) {
    return (await import("../../src-tauri/templates/viewer.html?raw")).default;
  }
  const { default: url } = await import("../../src-tauri/templates/viewer.html?url");
  const response = await fetch(url);
  if (!response.ok)
    throw new Error("Unable to load the packaged viewer. Please reload DataFlow and retry.");
  return response.text();
}

export async function renderStandaloneHtml(
  graph: DataFlowGraph,
  options: { title?: string; theme?: "auto" | "light" | "dark"; focus?: string[] } = {},
): Promise<string> {
  const viewerHtmlTemplate = await viewerTemplate();
  if (!viewerHtmlTemplate.includes("__DATAFLOW_PAYLOAD__"))
    throw new Error("The packaged viewer is missing its graph slot.");
  const resolvedTitle =
    options.title?.trim() || graph.source.split(/[/\\]/).filter(Boolean).pop() || "DataFlow";
  const resolvedTheme = options.theme === "light" || options.theme === "dark" ? options.theme : "auto";
  const focus = options.focus ?? [];

  const payloadJson = JSON.stringify({
    title: resolvedTitle,
    theme: resolvedTheme,
    focus,
    graph,
  });

  // Interpolate the template once. SQL and titles may contain literal marker names.
  return viewerHtmlTemplate.replace(/__DATAFLOW_PAYLOAD__|__TITLE__/g, (marker) =>
    marker === "__TITLE__" ? htmlEscape(resolvedTitle) : safeJsonForScript(payloadJson),
  );
}
