import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { viteSingleFile } from "vite-plugin-singlefile";
import { version } from "./package.json";

// The report embeds a graph. The portable app includes the full local SQL
// parser and can create reports, so it must also carry the viewer template.
export default defineConfig(({ mode }) => {
  const portable = mode === "portable";
  return {
    // Vite normally emits HTML as a separate file even with an unlimited
    // asset size. Force the export template to use a local data URL.
    resolve: portable
      ? { alias: [{ find: /\/viewer\.html\?url$/, replacement: "/viewer.html?url&inline" }] }
      : undefined,
    define: portable
      ? {
          "import.meta.env.DATAFLOW_WASM_URL": JSON.stringify(
            "data:application/wasm;base64," + readFileSync("public/dataflow_wasm.wasm", "base64"),
          ),
        }
      : undefined,
    plugins: [
      react(),
      tailwindcss(),
      {
        name: "embed-offline-notices",
        transformIndexHtml(html) {
          const files = ["LICENSE", "public/THIRD_PARTY_NOTICES.txt"];
          if (portable) files.push("public/WASM_NOTICES.txt");
          const notices = files.map((file) => readFileSync(file, "utf8")).join("\n\n");
          return html.replace(
            "</head>",
            () =>
              `<meta name="generator" content="DataFlow ${version}">\n` +
              '<script type="text/plain" id="third-party-notices">' +
              notices.replaceAll("<", "&lt;") +
              "</script></head>",
          );
        },
      },
      viteSingleFile(portable ? { outputFileName: "DataFlow.html" } : undefined),
    ],
    build: {
      outDir: portable ? "dist-portable" : "dist-viewer",
      emptyOutDir: true,
      copyPublicDir: false,
      assetsInlineLimit: 100_000_000,
      cssCodeSplit: false,
      rollupOptions: {
        input: portable ? "index.html" : "viewer.html",
      },
    },
  };
});
