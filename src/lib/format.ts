/** A count followed by a regular English noun, e.g. "1 link" or "5 links". */
export function quantity(count: number, noun: string) {
  return count + " " + noun + (count === 1 ? "" : "s");
}
