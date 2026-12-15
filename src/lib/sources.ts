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
