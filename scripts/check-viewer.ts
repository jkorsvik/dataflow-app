// Keep the exported file usable from disk, with no server or external font requests.
import { strict as assert } from "node:assert";
import { version } from "../package.json";
const portable = Bun.argv.includes("--portable");
const html = await Bun.file(portable ? "dist-portable/DataFlow.html" : "dist-viewer/viewer.html").text();
assert.ok(html.includes(`content="DataFlow ${version}"`), "Missing build version");
assert.ok(html.includes("SIL Open Font License"), "Missing embedded font notices");
assert.ok(html.includes("Lucide Contributors"), "Missing embedded icon notices");
assert.ok(html.includes("data:font/woff2"), "Expected embedded fonts");
assert.match(html, /<link\b[^>]*rel="icon"[^>]*href="data:image\/svg\+xml/, "Missing local icon");
assert.ok(!/<(?:script|img)\b[^>]*\bsrc\s*=\s*["'](?!data:)/i.test(html), "External script or image");
assert.ok(!/<link\b[^>]*rel=["']stylesheet/i.test(html), "External stylesheet");
if (portable) {
  const wasm = await Bun.file("public/dataflow_wasm.wasm").bytes();
  assert.ok(html.includes("DataFlow WebAssembly parser"), "Missing parser notices");
  assert.ok(
    html.includes("data:application/wasm;base64," + Buffer.from(wasm).toString("base64")),
    "Missing parser",
  );
  const viewer = await Bun.file("src-tauri/templates/viewer.html").bytes();
  assert.ok(html.includes(Buffer.from(viewer).toString("base64")), "Missing embedded report template");
  console.log("Verified portable app with its parser, notices and report template.");
} else {
  for (const marker of ["__TITLE__", "__DATAFLOW_PAYLOAD__"]) {
    assert.equal(html.split(marker).length - 1, 1, "Expected one slot for " + marker);
  }
  assert.ok(!html.includes("__TAURI_INTERNALS__"), "Unexpected desktop API in standalone viewer");
  console.log("Verified standalone viewer resources, notices and payload slots.");
}
