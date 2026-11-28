import { describe, expect, it } from "vitest";
import { buildSnippet, fuseHybridResults, normalizeVector1536, toPgVectorLiteral } from "./index.js";

describe("@closedcrawl/db", () => {
  it("normalizes and pads embeddings to 1536 dims while preserving cosine direction", () => {
    const vec = normalizeVector1536([3, 4]);
    expect(vec).toHaveLength(1536);
    expect(vec[0]).toBeCloseTo(0.6, 5);
    expect(vec[1]).toBeCloseTo(0.8, 5);
    expect(vec[2]).toBe(0);
    expect(toPgVectorLiteral([0.1, 0.2]).startsWith("[0.1,0.2]")).toBe(true);
  });

  it("fuses FTS, vector, and trigram rankings using Reciprocal Rank Fusion", () => {
    const results = fuseHybridResults(
      [
        {
          key: "chunk:1",
          ftsRank: 2,
          hit: {
            passageId: "chunk:1",
            source: "session",
            snippet: "FTS only",
            createdAt: "2026-11-28T00:00:00Z",
          },
        },
        {
          key: "chunk:2",
          ftsRank: 1,
          vectorRank: 1,
          hit: {
            passageId: "chunk:2",
            source: "session",
            snippet: "Both FTS and Vector",
            createdAt: "2026-11-28T00:00:00Z",
          },
        },
      ],
      10
    );

    expect(results[0]?.passageId).toBe("chunk:2");
    expect(results[0]?.matchType).toBe("hybrid");
    expect(results[1]?.matchType).toBe("fts");
  });

  it("builds centered snippets around query terms", () => {
    const long = `${"a".repeat(200)} Fix pgvector cosine similarity crash ${"b".repeat(200)}`;
    const snippet = buildSnippet(long, "pgvector cosine", 100);
    expect(snippet).toContain("pgvector cosine");
    expect(snippet.length).toBeLessThanOrEqual(105);
  });
});
