import type { DataFlowGraph, Dialect } from "../types/graph";
import { parseSnapshot } from "./snapshots";

export const SOURCE_EXTENSIONS = [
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
];
export const SOURCE_ACCEPT = SOURCE_EXTENSIONS.map((ext) => "." + ext).join(",");

/** Use the byte order mark emitted by Windows tools. Decoding with replacement
 * can turn two distinct identifiers into the same name. */
export async function readSourceFile(file: Blob): Promise<string> {
  const data = new Uint8Array(await file.arrayBuffer());
  const encoding =
    data[0] === 0xff && data[1] === 0xfe
      ? "utf-16le"
      : data[0] === 0xfe && data[1] === 0xff
        ? "utf-16be"
        : "utf-8";
  let text: string;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(data);
  } catch {
    throw new Error("Could not decode this file. Save it as UTF-8 or UTF-16 with a byte order mark.");
  }
  if (text.includes("\0"))
    throw new Error("Choose a text file saved as UTF-8 or UTF-16 with a byte order mark.");
  return text.replace(/\r\n?/g, "\n");
}

type SourceParser = (text: string, dialect: Dialect, name: string) => Promise<DataFlowGraph>;

/** Open and Compare should accept the same sources. A downloaded viewer has
 * no parser and can only compare previously exported graph snapshots. */
export async function readGraphSource(text: string, name: string, dialect: Dialect, parse?: SourceParser) {
  // Jinja models can start with {{ config(...) }}, {% set ... %} or {# ... #}.
  if (!parse || /\.json$/i.test(name) || /^\s*\{\s*"/.test(text)) {
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      throw new Error(
        "Could not read this JSON file. Choose a valid graph snapshot" +
          (parse ? " or dbt manifest." : "."),
      );
    }
    const manifest =
      value?.metadata?.dbt_schema_version ||
      (value?.nodes &&
        !Array.isArray(value.nodes) &&
        (value.sources || value.parent_map || value.child_map));
    if (!parse || !manifest) return { graph: parseSnapshot(value), snapshot: true };
    dialect = "dbt";
  }
  return { graph: await parse(text, dialect, name), snapshot: false };
}
