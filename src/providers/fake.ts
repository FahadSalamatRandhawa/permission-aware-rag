import type { EmbeddingProvider } from "./types.js";

/**
 * Deterministic, offline embeddings for tests and CI: a hashed bag of words
 * (the "hashing trick"), L2-normalised. Texts that share words score higher,
 * which is enough to exercise ranking and filtering. It is not a semantic
 * model and is never used for evaluation runs.
 */
export class FakeEmbeddingProvider implements EmbeddingProvider {
  readonly model = "fake-hashed-bow-v1";

  constructor(readonly dimensions: number) {}

  embed(texts: readonly string[]): Promise<number[][]> {
    return Promise.resolve(texts.map((t) => this.#embedOne(t)));
  }

  #embedOne(text: string): number[] {
    const v = new Array<number>(this.dimensions).fill(0);
    const tokens = (text.toLowerCase().match(/[a-z0-9$%.]+/g) ?? []).map((t) => t.replace(/\.+$/, ""));
    for (const token of tokens) {
      if (!token) continue;
      const h = fnv1a(token);
      const index = h % this.dimensions;
      v[index] = (v[index] ?? 0) + ((h >>> 31) === 0 ? 1 : -1);
    }
    const norm = Math.hypot(...v);
    return norm === 0 ? v : v.map((x) => x / norm);
  }
}

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
