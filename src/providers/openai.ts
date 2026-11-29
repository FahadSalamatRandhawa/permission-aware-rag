import type { EmbeddingProvider } from "./types.js";

export interface OpenAIOptions {
  apiKey: string;
  model: string;
  dimensions: number;
  baseUrl?: string;
  /** Injected in tests. */
  fetch?: typeof fetch;
  maxRetries?: number;
}

const BATCH_SIZE = 96;

interface EmbeddingResponse {
  data: { index: number; embedding: number[] }[];
}

/** OpenAI embeddings over plain fetch. No SDK: one endpoint does not justify one. */
export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  readonly model: string;
  readonly dimensions: number;
  readonly #apiKey: string;
  readonly #baseUrl: string;
  readonly #fetch: typeof fetch;
  readonly #maxRetries: number;

  constructor(opts: OpenAIOptions) {
    this.model = opts.model;
    this.dimensions = opts.dimensions;
    this.#apiKey = opts.apiKey;
    this.#baseUrl = opts.baseUrl ?? "https://api.openai.com/v1";
    this.#fetch = opts.fetch ?? fetch;
    this.#maxRetries = opts.maxRetries ?? 3;
  }

  async embed(texts: readonly string[]): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
      out.push(...(await this.#embedBatch(texts.slice(i, i + BATCH_SIZE))));
    }
    return out;
  }

  async #embedBatch(input: readonly string[]): Promise<number[][]> {
    const body = await this.#post("/embeddings", { model: this.model, input, dimensions: this.dimensions });
    const data = (body as EmbeddingResponse).data;
    if (data.length !== input.length) {
      throw new Error(`OpenAI returned ${data.length} embeddings for ${input.length} inputs`);
    }
    return [...data]
      .sort((a, b) => a.index - b.index)
      .map(({ embedding }) => {
        if (embedding.length !== this.dimensions) {
          throw new Error(`OpenAI returned ${embedding.length} dimensions, expected ${this.dimensions}`);
        }
        return embedding;
      });
  }

  async #post(path: string, payload: unknown): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      const res = await this.#fetch(`${this.#baseUrl}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.#apiKey}` },
        body: JSON.stringify(payload),
      });
      if (res.ok) return res.json();
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt >= this.#maxRetries) {
        // The error body is OpenAI's message, never our request, so no key or document text leaks into logs.
        const detail = (await res.text()).slice(0, 300);
        throw new Error(`OpenAI ${path} failed with ${res.status}: ${detail}`);
      }
      await new Promise((r) => setTimeout(r, 2 ** attempt * 500));
    }
  }
}
