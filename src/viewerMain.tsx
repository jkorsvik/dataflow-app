import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import "./App.css";
import { Workbench } from "./Workbench";
import type { DataFlowGraph } from "./types/graph";

interface ViewerPayload {
  title: string;
  theme: "auto" | "light" | "dark";
  focus: string[];
  graph: DataFlowGraph;
}

function loadPayload(): ViewerPayload | null {
  const el = document.getElementById("dataflow-payload");
  if (!el) return null;
  const raw = (el.textContent || "").trim();
  if (!raw || !raw.startsWith("{")) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as ViewerPayload;
    if (parsed && parsed.graph && Array.isArray(parsed.graph.nodes)) {
      return parsed;
    }
  } catch (err) {
    console.error("Failed to parse DataFlow viewer payload:", err);
  }
  return null;
}

function ViewerApp({ payload }: { payload: ViewerPayload | null }) {
  const [isDark, setIsDark] = useState(
    () =>
      payload?.theme === "dark" ||
      (payload?.theme !== "light" && window.matchMedia?.("(prefers-color-scheme: dark)").matches),
  );

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
  }, [isDark]);

  if (!payload)
    return (
      <main className="grid h-full place-content-center p-6">
        <h1 className="mb-3 text-xl font-semibold">This viewer has no embedded graph</h1>
        <p>
          Use <code>dataflow build</code> or Export → Standalone HTML to create a populated viewer.
        </p>
      </main>
    );
  return (
    <div className="flex h-full flex-col">
      <Workbench
        isDark={isDark}
        onToggleTheme={() => setIsDark((dark) => !dark)}
        workspace={{ id: "embedded", label: payload.title, graph: payload.graph, focus: payload.focus }}
      />
    </div>
  );
}

function mount() {
  const root = document.getElementById("root");
  if (!root) return;
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <ViewerApp payload={loadPayload()} />
    </React.StrictMode>,
  );
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mount, { once: true });
} else {
  mount();
}
