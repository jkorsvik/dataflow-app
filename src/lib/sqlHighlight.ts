export type SqlTokenKind = "kw" | "str" | "num" | "cmt" | "jinja" | "plain";

export interface SqlToken {
  kind: SqlTokenKind;
  text: string;
}

const TOKEN_RE =
  /(\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}|\{#[\s\S]*?#\}|--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|\b\d+(?:\.\d+)?\b|\b(?:CREATE|OR|REPLACE|VIEW|INTERFACE|MATERIALIZED|DYNAMIC|SECURE|TABLE|AS|WITH|RECURSIVE|SELECT|DISTINCT|FROM|FLATTEN|WHERE|JOIN|LEFT|RIGHT|INNER|OUTER|FULL|CROSS|ON|USING|GROUP|BY|HAVING|ORDER|ASC|DESC|LIMIT|UNION|ALL|INTERSECT|EXCEPT|INSERT|INTO|VALUES|UPDATE|SET|MERGE|ALTER|ADD|CONSTRAINT|PRIMARY|FOREIGN|KEY|REFERENCES|DROP|IF|EXISTS|CASCADE|AND|OR|NOT|IN|IS|NULL|CASE|WHEN|THEN|ELSE|END|CAST|OVER|PARTITION|DESCRIPTION|FOLDER|DATA_LOAD_QUERY|IMPLEMENTATION|CONTEXT|PARAMETERS|COMMENT)\b)/gi;

export function tokenizeSql(input: string): SqlToken[] {
  if (!input) return [];
  const tokens: SqlToken[] = [];
  let lastIndex = 0;

  for (const match of input.matchAll(TOKEN_RE)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      tokens.push({ kind: "plain", text: input.slice(lastIndex, idx) });
    }
    const text = match[0];
    let kind: SqlTokenKind = "kw";
    if (text.startsWith("{{") || text.startsWith("{%")) {
      kind = "jinja";
    } else if (text.startsWith("--") || text.startsWith("/*") || text.startsWith("{#")) {
      kind = "cmt";
    } else if (text.startsWith("'")) {
      kind = "str";
    } else if (/^\d/.test(text)) {
      kind = "num";
    }
    tokens.push({
      kind,
      text: kind === "kw" ? text.toUpperCase() : text,
    });
    lastIndex = idx + text.length;
  }

  if (lastIndex < input.length) {
    tokens.push({ kind: "plain", text: input.slice(lastIndex) });
  }
  return tokens;
}
