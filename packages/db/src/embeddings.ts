export const VECTOR_DIMS = 1536;

export type EmbeddingProviderKind = "none" | "ollama" | "openai";

export interface EmbeddingProvider {
  readonly kind: EmbeddingProviderKind;
  readonly model: string;
  embed(text: string): Promise<number[] | null>;
}

/**
 * Normalizes and zero-pads any embedding vector <= 1536 dims to 1536 dims.
 * Zero-padding preserves exact cosine similarity while keeping a single HNSW index size.
 */
export function normalizeVector1536(raw: number[]): number[] {
  const out = new Array<number>(VECTOR_DIMS).fill(0);
  const limit = Math.min(raw.length, VECTOR_DIMS);
  let normSq = 0;
  for (let i = 0; i < limit; i++) {
    const val = Number(raw[i]) || 0;
    out[i] = val;
    normSq += val * val;
  }
  const norm = Math.sqrt(normSq);
  if (norm > 0) {
    for (let i = 0; i < limit; i++) {
      out[i] = out[i]! / norm;
    }
  }
  return out;
}

export function toPgVectorLiteral(vec: number[]): string {
  return `[${vec.map((v) => Number(v.toFixed(6))).join(",")}]`;
}

export function createEmbeddingProvider(env: NodeJS.ProcessEnv = process.env): EmbeddingProvider | null {
  const rawKind = (env.EMBEDDING_PROVIDER || "none").toLowerCase();
  if (rawKind !== "ollama" && rawKind !== "openai") {
    return null;
  }
  const kind: EmbeddingProviderKind = rawKind;
  const baseUrl = (env.EMBEDDING_BASE_URL || "http://localhost:11434/v1").replace(/\/+$/, "");
  const apiKey = env.EMBEDDING_API_KEY?.trim() || "";
  const model = env.EMBEDDING_MODEL?.trim() || (kind === "ollama" ? "nomic-embed-text" : "text-embedding-3-small");

  return {
    kind,
    model,
    async embed(text: string): Promise<number[] | null> {
      const input = text.trim().slice(0, 8000);
      if (!input) return null;
      try {
        const headers: Record<string, string> = {
          "content-type": "application/json",
        };
        if (apiKey) {
          headers.authorization = `Bearer ${apiKey}`;
        }
        const res = await fetch(`${baseUrl}/embeddings`, {
          method: "POST",
          headers,
          body: JSON.stringify({ model, input }),
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) return null;
        const json = (await res.json()) as { data?: Array<{ embedding?: number[] }> };
        const rawVec = json.data?.[0]?.embedding;
        if (!Array.isArray(rawVec) || rawVec.length === 0) return null;
        return normalizeVector1536(rawVec);
      } catch {
        return null;
      }
    },
  };
}
