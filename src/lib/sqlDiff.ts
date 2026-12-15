import { tokenizeSql, type SqlToken } from "./sqlHighlight";

export type ReviewToken = SqlToken & { change?: "removed" | "added" };

// Keep strings and comments intact. Split plain SQL so an edited identifier
// or operator can be highlighted without coloring its neighboring columns.
function words(sql: string): ReviewToken[] {
  return tokenizeSql(sql).flatMap((token) =>
    token.kind === "plain"
      ? (token.text.match(/[\p{L}\p{N}_$]+|\s+|\S/gu) ?? []).map((text) => ({ kind: token.kind, text }))
      : [token],
  );
}

function compact(tokens: ReviewToken[]) {
  const output: ReviewToken[] = [];
  for (const token of tokens) {
    const last = output[output.length - 1];
    if (last && last.kind === token.kind && last.change === token.change) last.text += token.text;
    else output.push(token);
  }
  return output;
}

/** A textual comparison for the two code panes. No SQL is rewritten.
 * Trim matching ends first. Cap the longest common subsequence table at
 * 1 MiB and mark the changed block for large rewrites. */
export function diffSql(baseline: string, current: string) {
  const a = words(baseline),
    b = words(current);
  let start = 0,
    endA = a.length,
    endB = b.length;
  while (start < Math.min(endA, endB) && a[start].text === b[start].text) start++;
  while (endA > start && endB > start && a[endA - 1].text === b[endB - 1].text) {
    endA--;
    endB--;
  }
  const width = endB - start + 1;
  const cells = (endA - start + 1) * width;
  let i = start,
    j = start;
  if (endA > start && endB > start && cells <= 262144) {
    const lcs = new Uint32Array(cells);
    const index = (x: number, y: number) => (x - start) * width + y - start;
    for (let x = endA - 1; x >= start; x--) {
      for (let y = endB - 1; y >= start; y--) {
        const k = index(x, y);
        lcs[k] = a[x].text === b[y].text ? lcs[k + width + 1] + 1 : Math.max(lcs[k + width], lcs[k + 1]);
      }
    }
    while (i < endA && j < endB) {
      const k = index(i, j);
      if (a[i].text === b[j].text) {
        i++;
        j++;
      } else if (lcs[k + width] >= lcs[k + 1]) a[i++].change = "removed";
      else b[j++].change = "added";
    }
  }
  while (i < endA) a[i++].change = "removed";
  while (j < endB) b[j++].change = "added";
  return { before: compact(a), after: compact(b) };
}
