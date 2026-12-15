import { describe, expect, it } from "vitest";
import { diffSql, type ReviewToken } from "../sqlDiff";

function changedText(tokens: ReviewToken[]) {
  return tokens
    .filter((token) => token.change)
    .map((token) => token.text)
    .join("");
}

describe("SQL review", () => {
  it("pins separated changes while preserving the raw definition on both sides", () => {
    const baseline = "SELECT MAX(amount) AS total, COUNT(*) FROM sales WHERE status = 'draft'";
    const current = "SELECT SUM(amount) AS total, COUNT(*) FROM sales WHERE status = 'paid'";
    const { before, after } = diffSql(baseline, current);
    expect(changedText(before)).toBe("MAX'draft'");
    expect(changedText(after)).toBe("SUM'paid'");
    expect(before.map((t) => t.text).join("")).toBe(baseline);
    expect(after.map((t) => t.text).join("")).toBe(current);
    expect(changedText(diffSql(current, current).before)).toBe("");
  });
  it("handles additions, removals and a large replacement in bounded space", () => {
    expect(changedText(diffSql("", "A").after)).toBe("A");
    expect(changedText(diffSql("A", "").before)).toBe("A");
    const old = "a, ".repeat(10000) + "b";
    const replacement = "x, ".repeat(10000) + "y";
    const { before, after } = diffSql("SELECT " + old + " FROM t", "SELECT " + replacement + " FROM t");
    expect(changedText(before)).toBe(old);
    expect(changedText(after)).toBe(replacement);
  });
});
