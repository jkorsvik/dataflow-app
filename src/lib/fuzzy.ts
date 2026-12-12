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
  if (rawIdx !== -1) return 780 - rawIdx;

  const qNorm = normalizeFuzzy(qRaw);
  const cNorm = normalizeFuzzy(cRaw);
  if (!qNorm) return 0;

  if (cNorm === qNorm) return 900;
  const normIdx = cNorm.indexOf(qNorm);
  if (normIdx !== -1) return 660 - normIdx;

  const tokens = qNorm.split(" ").filter(Boolean);
  if (tokens.length > 1 && tokens.every((tok) => cNorm.includes(tok))) {
    return 520 - cNorm.length * 0.2;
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
