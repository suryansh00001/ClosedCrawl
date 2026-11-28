import type { SearchHit } from "@closedcrawl/shared";

export interface RankedCandidate {
  key: string;
  hit: Omit<SearchHit, "score" | "matchType">;
  ftsRank?: number;
  vectorRank?: number;
  trigramRank?: number;
}

/**
 * Combines full-text search, pgvector semantic search, and pg_trgm rankings
 * using Reciprocal Rank Fusion (RRF, k = 60).
 */
export function fuseHybridResults(candidates: RankedCandidate[], limit: number): SearchHit[] {
  const K = 60;
  const scored: SearchHit[] = candidates.map((c) => {
    let score = 0;
    const signals: string[] = [];

    if (c.ftsRank !== undefined) {
      score += 1.2 / (K + c.ftsRank);
      signals.push("fts");
    }
    if (c.vectorRank !== undefined) {
      score += 1.1 / (K + c.vectorRank);
      signals.push("vector");
    }
    if (c.trigramRank !== undefined) {
      score += 0.6 / (K + c.trigramRank);
      signals.push("trigram");
    }

    const matchType: SearchHit["matchType"] =
      signals.includes("vector") && (signals.includes("fts") || signals.includes("trigram"))
        ? "hybrid"
        : signals.includes("vector")
        ? "vector"
        : signals.includes("fts")
        ? "fts"
        : "trigram";

    return {
      ...c.hit,
      score: Number(score.toFixed(6)),
      matchType,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

export function buildSnippet(text: string, query: string, maxLen = 280): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  const lower = clean.toLowerCase();
  let hitIdx = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term);
    if (idx !== -1 && (hitIdx === -1 || idx < hitIdx)) {
      hitIdx = idx;
    }
  }
  if (hitIdx <= Math.floor(maxLen / 3)) return `${clean.slice(0, maxLen - 3)}...`;
  const window = Math.max(20, maxLen - 6);
  const start = Math.max(0, hitIdx - Math.floor(window / 3));
  const slice = clean.slice(start, start + window);
  return `${start > 0 ? "..." : ""}${slice}${start + window < clean.length ? "..." : ""}`;
}
