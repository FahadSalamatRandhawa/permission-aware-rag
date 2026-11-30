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
    this.#maxRetries = opts.maxRetries ?? 6;
  }

  async post(path: string, payload: unknown): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      const res = await this.#fetch(`${this.#baseUrl}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.#apiKey}` },
        body: JSON.stringify(payload),
      });
      if (res.ok) return res.json();
      const text = await res.text();
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt >= this.#maxRetries) {
        // The detail is the provider's error text, never our request body, so
        // no key or document content ends up in logs.
        throw new Error(`OpenAI ${path} failed with ${res.status}: ${text.slice(0, 300)}`);
      }
      await new Promise((r) => setTimeout(r, retryDelayMs(res.headers, text, attempt)));
    }
  }
}

const MAX_DELAY_MS = 60_000;

/**
 * How long to wait before retrying: the server's Retry-After header, or the
 * "retryDelay" that Google puts in its 429 body, or exponential backoff from
 * one second. Free tiers limit requests per minute, so waits of tens of
 * seconds are normal.
 */
export function retryDelayMs(headers: Headers, body: string, attempt: number): number {
  const header = Number(headers.get("retry-after"));
  if (Number.isFinite(header) && header > 0) return Math.min(header * 1000, MAX_DELAY_MS);
  const hinted = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(body)?.[1];
  if (hinted) return Math.min(Number(hinted) * 1000 + 250, MAX_DELAY_MS);
  return Math.min(2 ** attempt * 1000, MAX_DELAY_MS);
}
