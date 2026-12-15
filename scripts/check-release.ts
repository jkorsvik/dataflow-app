// Run before packaging and pass the pushed Git tag, if any.
import { strict as assert } from "node:assert";
import { version } from "../package.json";
import config from "../src-tauri/tauri.conf.json";

const [, , tag] = Bun.argv;
const match = /^(\d+\.\d+\.\d+)(?:-rc\.(\d+))?$/.exec(version);
assert.ok(match, "Expected a release or release candidate version");
if (tag !== undefined) assert.equal(tag, "v" + version, "Git tag and app version disagree");
assert.equal(config.version, version, "Tauri and npm versions disagree");
for (const crate of ["src-tauri", "src-tauri/crates/dataflow-core", "src-tauri/crates/dataflow-wasm"]) {
  const manifest = Bun.TOML.parse(await Bun.file(crate + "/Cargo.toml").text());
  assert.equal(manifest.package.version, version, "Version mismatch in " + crate);
}

// WiX can't parse the rc.N suffix. Stable releases must use the default MSI version.
const wix = config.bundle.windows?.wix?.version;
const expected = match[2] ? match[1] + "." + match[2] : undefined;
assert.equal(wix, expected, "Incorrect WiX version override");
const parts = (wix ?? version).split(".").map(Number);
assert.ok(parts.every((n, i) => n <= (i < 2 ? 255 : 65535)), "WiX version out of range");
const template = await Bun.file("src-tauri/templates/viewer.html").text();
assert.ok(template.includes('content="DataFlow ' + version + '"'), "Rebuild the embedded viewer");
console.log("Verified desktop, Rust, WASM and viewer versions for DataFlow " + version);
