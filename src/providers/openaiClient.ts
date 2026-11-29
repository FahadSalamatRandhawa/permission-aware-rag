export interface OpenAIClientOptions {
  apiKey: string;
  baseUrl?: string;
  /** Injected in tests. */
  fetch?: typeof fetch;
  maxRetries?: number;
}

/** Minimal JSON-over-HTTP client for the OpenAI REST API, shared by the chat and embedding providers. */
export class OpenAIClient {
  readonly #apiKey: string;
  readonly #baseUrl: string;
  readonly #fetch: typeof fetch;
  readonly #maxRetries: number;

  constructor(opts: OpenAIClientOptions) {
    this.#apiKey = opts.apiKey;
    this.#baseUrl = opts.baseUrl ?? "https://api.openai.com/v1";
    this.#fetch = opts.fetch ?? fetch;
    this.#maxRetries = opts.maxRetries ?? 3;
  }

  async post(path: string, payload: unknown): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      const res = await this.#fetch(`${this.#baseUrl}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.#apiKey}` },
        body: JSON.stringify(payload),
      });
      if (res.ok) return res.json();
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt >= this.#maxRetries) {
        // The detail is OpenAI's error text, never our request body, so no key
        // or document content ends up in logs.
        const detail = (await res.text()).slice(0, 300);
        throw new Error(`OpenAI ${path} failed with ${res.status}: ${detail}`);
      }
      await new Promise((r) => setTimeout(r, 2 ** attempt * 500));
    }
  }
}
