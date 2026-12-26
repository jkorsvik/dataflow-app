import {
  bfsLineage,
  buildAdjacency,
  getNodeAccess,
  getNodeCacheMode,
  getNodeDatabase,
  getNodeGroup,
  getNodeLanguage,
  getNodeMaterialization,
  getNodeObjectClass,
  getNodeOwner,
  getNodePackage,
  getNodeStrategy,
  nodeSchemaKey,
} from "./graphUtils";
import type { DataFlowGraph, GraphNode } from "../types/graph";

export interface SelectorResult {
  matchedIds: Set<string>;
  valid: boolean;
  summary: string;
  tokenCount: number;
  error?: string;
}

const KNOWN_SELECTOR_KEYS = new Set([
  "schema",
  "db",
  "database",
  "folder",
  "path",
  "layer",
  "class",
  "mat",
  "materialized",
  "strategy",
  "lang",
  "language",
  "cache",
  "tag",
  "tags",
  "owner",
  "group",
  "pkg",
  "package",
  "access",
  "type",
]);

export function isSelectorSyntax(query: string): boolean {
  const q = query.trim();
  if (!q) return false;
  if (q.includes(":")) return true;
  if (q.includes("*")) return true;
  if (/^[-+]/.test(q)) return true;
  if (/(^|\s)(\d*\+|\-\S+|\S+\+\d*)/.test(q)) return true;
  return false;
}

function tokenizeQuery(query: string): string[] {
  const tokens: string[] = [];
  let cur = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < query.length; i++) {
    const ch = query[i];
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur.length > 0) {
        tokens.push(cur);
        cur = "";
      }
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0) tokens.push(cur);
  return tokens;
}

function globToRegex(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const regexStr = "^" + escaped.replace(/\*/g, ".*").replace(/\?/g, ".") + "$";
  return new RegExp(regexStr, "i");
}

function matchValue(candidate: string, pattern: string, prefixPath = false): boolean {
  const c = candidate.trim().toLowerCase();
  const p = pattern.trim().toLowerCase();
  if (!p) return false;
  if (p.includes("*") || p.includes("?")) {
    return globToRegex(p).test(c);
  }
  if (c === p) return true;
  if (prefixPath && (c.startsWith(`${p}/`) || c.endsWith(`/${p}`))) return true;
  return false;
}

function matchKeyValueClause(
  nodes: GraphNode[],
  rawKey: string,
  rawValues: string,
): { ids: Set<string>; error?: string } {
  const key = rawKey.trim().toLowerCase();
  if (!KNOWN_SELECTOR_KEYS.has(key)) {
    return { ids: new Set(), error: `Unknown selector key '${rawKey}'` };
  }
  const values = rawValues
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  if (values.length === 0) {
    return { ids: new Set(), error: `Empty value for '${rawKey}:'` };
  }

  const out = new Set<string>();
  for (const n of nodes) {
    let matched = false;
    for (const v of values) {
      switch (key) {
        case "schema":
          matched =
            matchValue(n.schema, v) ||
            matchValue(nodeSchemaKey(n), v) ||
            (nodeSchemaKey(n).toLowerCase().endsWith(`.${v.toLowerCase()}`));
          break;
        case "db":
        case "database":
          matched = matchValue(getNodeDatabase(n), v);
          break;
        case "folder":
        case "path": {
          const clean = n.folder.replace(/^\/+|\/+$/g, "");
          matched = matchValue(clean, v, true);
          break;
        }
        case "layer":
        case "class":
          matched = matchValue(getNodeObjectClass(n), v);
          break;
        case "mat":
        case "materialized":
          matched = matchValue(getNodeMaterialization(n), v);
          break;
        case "strategy":
          matched = matchValue(getNodeStrategy(n), v);
          break;
        case "lang":
        case "language": {
          const explicit = getNodeLanguage(n);
          const inferred =
            explicit ||
            ([
              "dbt_model",
              "table",
              "view",
              "materialized_view",
              "dynamic_table",
              "function",
              "procedure",
            ].includes(n.type)
              ? "sql"
              : "");
          matched = matchValue(inferred, v);
          break;
        }
        case "cache":
          matched = matchValue(getNodeCacheMode(n), v);
          break;
        case "tag":
        case "tags":
          matched = (n.tags ?? []).some((t) => matchValue(t, v));
          break;
        case "owner":
          matched = matchValue(getNodeOwner(n), v);
          break;
        case "group":
          matched = matchValue(getNodeGroup(n), v);
          break;
        case "pkg":
        case "package":
          matched = matchValue(getNodePackage(n), v);
          break;
        case "access":
          matched = matchValue(getNodeAccess(n), v);
          break;
        case "type":
          matched = matchValue(n.type, v);
          break;
      }
      if (matched) break;
    }
    if (matched) out.add(n.id);
  }
  return { ids: out };
}

function matchBareClause(nodes: GraphNode[], pattern: string): Set<string> {
  const p = pattern.trim();
  const out = new Set<string>();
  if (!p) return out;
  if (p.includes("*") || p.includes("?")) {
    const re = globToRegex(p);
    for (const n of nodes) {
      if (re.test(n.label) || re.test(n.full_name) || re.test(n.id)) {
        out.add(n.id);
      }
    }
    return out;
  }
  const low = p.toLowerCase();
  // Exact match gets priority if unique/present, otherwise substring
  for (const n of nodes) {
    if (
      n.label.toLowerCase() === low ||
      n.id.toLowerCase() === low ||
      n.full_name.toLowerCase() === low
    ) {
      out.add(n.id);
    }
  }
  if (out.size > 0) return out;
  for (const n of nodes) {
    if (
      n.label.toLowerCase().includes(low) ||
      n.full_name.toLowerCase().includes(low) ||
      n.id.toLowerCase().includes(low)
    ) {
      out.add(n.id);
    }
  }
  return out;
}

function evaluateClause(
  graph: DataFlowGraph,
  clause: string,
  upAdj: Map<string, Set<string>>,
  downAdj: Map<string, Set<string>>,
): { ids: Set<string>; error?: string } {
  let expr = clause.trim();
  if (!expr) return { ids: new Set() };

  // Parse optional +graph operators around expr
  let upDepth: number | null = null;
  let downDepth: number | null = null;
  let hasUp = false;
  let hasDown = false;

  const bothMatch = expr.match(/^(\d*)\+(.+?)\+(\d*)$/);
  if (bothMatch) {
    hasUp = true;
    hasDown = true;
    upDepth = bothMatch[1] ? parseInt(bothMatch[1], 10) : null;
    downDepth = bothMatch[3] ? parseInt(bothMatch[3], 10) : null;
    expr = bothMatch[2];
  } else {
    const upMatch = expr.match(/^(\d*)\+(.+)$/);
    const dnMatch = expr.match(/^(.+?)\+(\d*)$/);
    if (upMatch && !expr.endsWith("+")) {
      hasUp = true;
      upDepth = upMatch[1] ? parseInt(upMatch[1], 10) : null;
      expr = upMatch[2];
    } else if (dnMatch && !expr.startsWith("+")) {
      hasDown = true;
      downDepth = dnMatch[2] ? parseInt(dnMatch[2], 10) : null;
      expr = dnMatch[1];
    }
  }

  let seeds: Set<string>;
  const colonIdx = expr.indexOf(":");
  if (colonIdx !== -1) {
    const rawKey = expr.slice(0, colonIdx);
    const rawVal = expr.slice(colonIdx + 1);
    const res = matchKeyValueClause(graph.nodes, rawKey, rawVal);
    if (res.error) return res;
    seeds = res.ids;
  } else {
    seeds = matchBareClause(graph.nodes, expr);
  }

  if (!hasUp && !hasDown) {
    return { ids: seeds };
  }

  const expanded = new Set<string>(seeds);
  for (const sid of seeds) {
    if (hasUp) {
      for (const a of bfsLineage(upAdj, sid, upDepth)) expanded.add(a);
    }
    if (hasDown) {
      for (const d of bfsLineage(downAdj, sid, downDepth)) expanded.add(d);
    }
  }
  return { ids: expanded };
}

export function evaluateSelector(graph: DataFlowGraph, query: string): SelectorResult {
  const trimmed = query.trim();
  if (!trimmed) {
    return {
      matchedIds: new Set(graph.nodes.map((n) => n.id)),
      valid: true,
      summary: "",
      tokenCount: 0,
    };
  }

  const tokens = tokenizeQuery(trimmed);
  const posTokens: string[] = [];
  const negTokens: string[] = [];
  for (const t of tokens) {
    if (t.startsWith("-") && t.length > 1) {
      negTokens.push(t.slice(1));
    } else if (t === "-") {
      return {
        matchedIds: new Set(),
        valid: false,
        summary: "Incomplete '-' exclusion token",
        tokenCount: tokens.length,
        error: "Incomplete '-' exclusion",
      };
    } else {
      posTokens.push(t);
    }
  }

  const { up, down } = buildAdjacency(graph.nodes, graph.edges);
  const matchedIds = new Set<string>();

  if (posTokens.length === 0) {
    for (const n of graph.nodes) matchedIds.add(n.id);
  } else {
    for (const pt of posTokens) {
      const res = evaluateClause(graph, pt, up, down);
      if (res.error) {
        return {
          matchedIds: new Set(),
          valid: false,
          summary: res.error,
          tokenCount: tokens.length,
          error: res.error,
        };
      }
      for (const id of res.ids) matchedIds.add(id);
    }
  }

  for (const nt of negTokens) {
    const res = evaluateClause(graph, nt, up, down);
    if (res.error) {
      return {
        matchedIds: new Set(),
        valid: false,
        summary: res.error,
        tokenCount: tokens.length,
        error: res.error,
      };
    }
    for (const id of res.ids) matchedIds.delete(id);
  }

  return {
    matchedIds,
    valid: true,
    summary: `${matchedIds.size}/${graph.nodes.length} selected`,
    tokenCount: tokens.length,
  };
}
