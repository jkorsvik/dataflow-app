import { getNodeOwner } from "./graphUtils";
import type { GraphNode } from "../types/graph";

/**
 * Normalize underscores, hyphens, spaces, '@', and '.' for case-insensitive fuzzy search.
 */
export function normalizeFuzzy(value: string): string {
  return value
    .toLowerCase()
    .replace(/[_\-\s@.]+/g, " ")
    .trim();
}

export function fuzzyScore(query: string, candidate: string): number {
  const qRaw = query.toLowerCase().trim();
  const cRaw = candidate.toLowerCase();
  if (!qRaw || !cRaw) return 0;

  if (cRaw === qRaw) return 1000;
  const rawIdx = cRaw.indexOf(qRaw);
  if (rawIdx !== -1) return Math.max(1, 780 - rawIdx);

  const qNorm = normalizeFuzzy(qRaw);
  const cNorm = normalizeFuzzy(cRaw);
  if (!qNorm) return 0;

  if (cNorm === qNorm) return 900;
  const normIdx = cNorm.indexOf(qNorm);
  if (normIdx !== -1) return Math.max(1, 660 - normIdx);

  const tokens = qNorm.split(" ").filter(Boolean);
  if (tokens.length > 1 && tokens.every((tok) => cNorm.includes(tok))) {
    return Math.max(1, 520 - cNorm.length * 0.2);
  }

  const qCompact = qNorm.replace(/\s+/g, "");
  const cCompact = cNorm.replace(/\s+/g, "");
  let qi = 0;
  let streak = 0;
  let maxStreak = 0;

  for (let ci = 0; ci < cCompact.length && qi < qCompact.length; ci++) {
    if (cCompact[ci] === qCompact[qi]) {
      qi++;
      streak++;
      if (streak > maxStreak) maxStreak = streak;
    } else {
      streak = 0;
    }
  }

  if (qi === qCompact.length) {
    return Math.max(10, 240 + maxStreak * 18 - (cCompact.length - qCompact.length) * 0.4);
  }
  return 0;
}

export interface FuzzyMatch {
  node: GraphNode;
  score: number;
}

export function searchNodes(nodes: GraphNode[], query: string, limit = 30): FuzzyMatch[] {
  const q = query.trim();
  if (!q) return [];
  const scored: FuzzyMatch[] = [];
  for (const node of nodes) {
    const score = Math.max(
      fuzzyScore(q, node.label) * 1.15,
      fuzzyScore(q, node.full_name),
      fuzzyScore(q, node.id),
      fuzzyScore(q, `${node.database} ${node.schema} ${node.folder} ${node.tags.join(" ")}`),
    );
    if (score > 0) {
      scored.push({ node, score });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.node.label.localeCompare(b.node.label));
  return scored.slice(0, limit);
}

export interface CatalogMatch {
  node: GraphNode;
  column?: string;
  kind: "object" | "column" | "code";
  reason: string;
  score: number;
}

function snippet(value: string, pos: number) {
  const start = Math.max(0, pos - 24);
  const end = start + 94;
  return (
    (start ? "…" : "") +
    value.slice(start, end).replace(/\s+/g, " ").trim() +
    (end < value.length ? "…" : "")
  );
}

/** Rank exact fields above partial object names, and literal SQL above weak fuzzy hits. */
export function searchCatalog(nodes: GraphNode[], query: string): CatalogMatch[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const split = Math.max(q.lastIndexOf("."), q.lastIndexOf(" "));
  const qualifier = split > 0 ? normalizeFuzzy(q.slice(0, split)) : "";
  const suffix = q.slice(split + 1);
  const hits: CatalogMatch[] = [];
  for (const node of nodes) {
    const name = Math.max(
      fuzzyScore(q, node.label) * 1.08,
      fuzzyScore(q, node.full_name),
      fuzzyScore(q, node.id),
    );
    const description = node.description.toLowerCase().indexOf(q);
    const tag = node.tags.find((t) => t.toLowerCase().includes(q));
    const owner = getNodeOwner(node);
    let score = name;
    // dbt resources can share a display name across packages. Show the unique ID
    // when a second copy of the label would hide which package owns the field.
    const context = node.full_name === node.label ? node.id : node.full_name;
    let reason = context;
    if (name < 500) {
      if (tag) {
        score = 560;
        reason = "Tag · " + tag;
      } else if (owner.toLowerCase().includes(q)) {
        score = 550;
        reason = "Owner · " + owner;
      } else if (description !== -1) {
        score = 510;
        reason = snippet(node.description, description);
      } else if ([node.schema, node.database, node.folder].some((v) => v.toLowerCase().includes(q))) {
        score = 490;
        reason = node.folder || node.full_name;
      }
    }
    if (score) hits.push({ kind: "object", node, score, reason });
    const qualified =
      qualifier && suffix &&
      (normalizeFuzzy(node.full_name).includes(qualifier) || normalizeFuzzy(node.id).includes(qualifier));
    for (const column of node.columns ?? []) {
      const bare = fuzzyScore(q, column.name);
      // Match a qualified name only if part of the query belongs to the field.
      const pos = column.description.toLowerCase().indexOf(q);
      const fieldScore = Math.max(
        bare,
        qualified && column.name.toLowerCase().includes(suffix) ? 980 : 0,
        pos >= 0 ? 505 : 0,
      );
      if (fieldScore)
        hits.push({
          kind: "column",
          node,
          column: column.name,
          score: fieldScore,
          reason: context + (pos >= 0 && bare < 500 ? " · " + snippet(column.description, pos) : ""),
        });
    }
    if (node.definition) {
      const pos = node.definition.toLowerCase().indexOf(q);
      if (pos !== -1) hits.push({ kind: "code", node, score: 450, reason: snippet(node.definition, pos) });
    }
  }
  return hits.sort(
    (a, b) =>
      b.score - a.score ||
      a.node.full_name.localeCompare(b.node.full_name) ||
      (a.column ?? "").localeCompare(b.column ?? ""),
  );
}
