/** Search keys ignore accents, case, punctuation and repeated whitespace. */
export function normalizeSearch(value: string): string {
  return value.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(" ") ?? "";
}

/** Bounded optimal-string-alignment distance, also accepting a prefix of the target word. */
function prefixDistance(query: string, word: string, limit: number): number {
  if (word.length < 4 || query.length > 64 || word.length > 64) return limit + 1;
  // A typo must not change a quantity, size or model number.
  if ((query.match(/\d+/g) ?? []).join("|") !== (word.match(/\d+/g) ?? []).join("|")) return limit + 1;
  const target = word.slice(0, query.length + limit);
  let previous = Array.from({ length: target.length + 1 }, (_, index) => index);
  let beforePrevious: number[] | undefined;
  for (let i = 1; i <= query.length; i++) {
    const row: number[] = Array(target.length + 1).fill(limit + 1);
    row[0] = i;
    for (let j = Math.max(1, i - limit); j <= Math.min(target.length, i + limit); j++) {
      row[j] = Math.min(previous[j]! + 1, row[j - 1]! + 1, previous[j - 1]! + Number(query[i - 1] !== target[j - 1]));
      if (i > 1 && j > 1 && query[i - 1] === target[j - 2] && query[i - 2] === target[j - 1]) {
        row[j] = Math.min(row[j]!, beforePrevious![j - 2]! + 1);
      }
    }
    if (Math.min(...row) > limit) return limit + 1;
    beforePrevious = previous;
    previous = row;
  }
  return Math.min(...previous.slice(Math.max(1, query.length - limit)));
}

/** Prepare once per query; every query word must match. Lower scores are more relevant. */
export function createSearchScorer(query: string): (text: string) => number | null {
  const key = normalizeSearch(query);
  const terms = [...new Set(key.split(" ").filter(Boolean))];
  return (text) => {
    const normalized = normalizeSearch(text);
    if (!key || normalized.includes(key)) return 0;
    const words = normalized.split(" ").filter(Boolean);
    let score = 0;
    for (const term of terms) {
      let best = Infinity;
      const tolerance = term.length < 4 ? 0 : term.length < 8 ? 1 : 2;
      for (const word of words) {
        if (word.startsWith(term)) { best = 1; break; }
        if (word.includes(term)) best = Math.min(best, 2);
        else if (tolerance) {
          const distance = prefixDistance(term, word, tolerance);
          if (distance <= tolerance) best = Math.min(best, 10 + distance);
        }
      }
      if (!Number.isFinite(best)) return null;
      score += best;
    }
    return score;
  };
}

/** Exact matches first; ties retain the caller's order (open merchants, menu order, etc.). */
export function rankSearchResults<T>(items: readonly T[], query: string, text: (item: T) => string): T[] {
  const score = createSearchScorer(query);
  return items.flatMap((item, index) => {
    const relevance = score(text(item));
    return relevance === null ? [] : [{ item, index, relevance }];
  }).sort((a, b) => a.relevance - b.relevance || a.index - b.index).map(({ item }) => item);
}
