import { copyFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";

// Rust embeds paths to dependency sources in panic messages. Keep private
// build paths out of the portable HTML and make the parser reproducible.
const cargoHome = resolve(process.env.CARGO_HOME || resolve(homedir(), ".cargo"));
const flags = process.env.CARGO_ENCODED_RUSTFLAGS?.split("\x1f") ??
  process.env.RUSTFLAGS?.split(/\s+/).filter(Boolean) ?? [];
flags.push("--remap-path-prefix=" + process.cwd() + "=/dataflow");
flags.push("--remap-path-prefix=" + cargoHome + "=/cargo");

const build = Bun.spawnSync(
  [
    "cargo", "build", "--locked",
    "--manifest-path", "src-tauri/crates/dataflow-wasm/Cargo.toml",
    "--target", "wasm32-unknown-unknown", "--profile", "wasm-release",
    "--message-format=json-render-diagnostics",
  ],
  {
    env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join("\x1f") },
    stderr: "inherit",
  },
);
if (!build.success) process.exit(build.exitCode || 1);

const artifact = build.stdout.toString().trim().split("\n")
  .map((line) => JSON.parse(line))
  .find((entry) => entry.reason === "compiler-artifact" && entry.target.name === "dataflow_wasm");
const parser = artifact?.filenames.find((name: string) => name.endsWith(".wasm"));
if (!parser) throw new Error("Cargo did not produce dataflow_wasm.wasm");
mkdirSync("public", { recursive: true });
copyFileSync(parser, "public/dataflow_wasm.wasm");
