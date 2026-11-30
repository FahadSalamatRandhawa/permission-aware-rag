import { describe, expect, it, vi } from "vitest";
import { FakeEmbeddingProvider } from "../../src/providers/fake.js";
import { OpenAIChatProvider, OpenAIEmbeddingProvider } from "../../src/providers/openai.js";
import { retryDelayMs } from "../../src/providers/openaiClient.js";

const cosine = (a: number[], b: number[]): number => a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);

describe("FakeEmbeddingProvider", () => {
  const fake = new FakeEmbeddingProvider(256);

  it("is deterministic and unit length", async () => {
    const [a, b] = await fake.embed(["forklift safety rules", "forklift safety rules"]);
    expect(a).toEqual(b);
    expect(Math.hypot(...(a ?? []))).toBeCloseTo(1, 10);
    expect(a).toHaveLength(256);
  });

  it("scores texts that share words above texts that do not", async () => {
    const [q, near, far] = await fake.embed(["forklift speed limit", "Forklift speed limit in aisles", "parental leave weeks"]);
    expect(cosine(q ?? [], near ?? [])).toBeGreaterThan(cosine(q ?? [], far ?? []));
  });

  it("returns a zero vector for text with no tokens", async () => {
    const [v] = await fake.embed(["   "]);
    expect(v?.every((x) => x === 0)).toBe(true);
  });
});

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("OpenAIEmbeddingProvider", () => {
  const opts = { apiKey: "sk-test", model: "text-embedding-3-small", dimensions: 2 };

  it("sends the model and dimensions, and restores input order", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(200, { data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }] }),
    );
    const p = new OpenAIEmbeddingProvider({ ...opts, fetch: fetchMock });
    expect(await p.embed(["a", "b"])).toEqual([[1, 0], [0, 1]]);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://api.openai.com/v1/embeddings");
    expect(JSON.parse(init?.body as string)).toEqual({ model: "text-embedding-3-small", input: ["a", "b"], dimensions: 2 });
  });

  it("batches large inputs", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((_url, init) => {
      const { input } = JSON.parse(init?.body as string) as { input: string[] };
      return Promise.resolve(jsonResponse(200, { data: input.map((_, index) => ({ index, embedding: [1, 0] })) }));
    });
    const p = new OpenAIEmbeddingProvider({ ...opts, fetch: fetchMock });
    expect(await p.embed(Array.from({ length: 200 }, String))).toHaveLength(200);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("retries rate limits, then succeeds", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(429, { error: "slow down" }))
      .mockResolvedValueOnce(jsonResponse(200, { data: [{ index: 0, embedding: [1, 0] }] }));
    const p = new OpenAIEmbeddingProvider({ ...opts, fetch: fetchMock });
    const result = p.embed(["a"]);
    await vi.runAllTimersAsync();
    expect(await result).toEqual([[1, 0]]);
    vi.useRealTimers();
  });

  it("fails fast on a client error without echoing the API key", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(401, { error: "bad key" }));
    const p = new OpenAIEmbeddingProvider({ ...opts, fetch: fetchMock });
    const err: unknown = await p.embed(["a"]).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/failed with 401/);
    expect((err as Error).message).not.toContain("sk-test");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects vectors of the wrong size", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(200, { data: [{ index: 0, embedding: [1, 0, 0] }] }));
    const p = new OpenAIEmbeddingProvider({ ...opts, fetch: fetchMock });
    await expect(p.embed(["a"])).rejects.toThrow(/3 dimensions, expected 2/);
  });
});

describe("OpenAIChatProvider", () => {
  const completion = { model: "gpt-4o-mini-2024-07-18", choices: [{ message: { content: "Hi [a-001#0]" }, finish_reason: "stop" }] };

  it("sends system and user messages with no tools, and reports the serving model", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(200, completion));
    const p = new OpenAIChatProvider({ apiKey: "k", model: "gpt-4o-mini", temperature: 0, fetch: fetchMock });
    expect(await p.complete({ system: "S", user: "U", maxTokens: 100 })).toEqual({
      text: "Hi [a-001#0]",
      model: "gpt-4o-mini-2024-07-18",
    });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://api.openai.com/v1/chat/completions");
    expect(JSON.parse(init?.body as string)).toEqual({
      model: "gpt-4o-mini",
      messages: [
        { role: "system", content: "S" },
        { role: "user", content: "U" },
      ],
      max_completion_tokens: 100,
      temperature: 0,
    });
  });

  it("omits temperature when not configured", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(200, completion));
    await new OpenAIChatProvider({ apiKey: "k", model: "o-model", fetch: fetchMock }).complete({ system: "S", user: "U", maxTokens: 10 });
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string)).not.toHaveProperty("temperature");
  });

  it("treats a null message content as an empty answer", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(200, { model: "m", choices: [{ message: { content: null }, finish_reason: "length" }] }),
    );
    const r = await new OpenAIChatProvider({ apiKey: "k", model: "m", fetch: fetchMock }).complete({ system: "S", user: "U", maxTokens: 10 });
    expect(r.text).toBe("");
  });
});

describe("retryDelayMs", () => {
  const none = new Headers();

  it("prefers the Retry-After header", () => {
    expect(retryDelayMs(new Headers({ "retry-after": "7" }), "", 0)).toBe(7000);
  });

  it("uses the retryDelay hint in a Google 429 body", () => {
    const body = JSON.stringify([{ error: { details: [{ retryDelay: "17s" }] } }]);
    expect(retryDelayMs(none, body, 0)).toBe(17_250);
  });

  it("falls back to exponential backoff, capped at a minute", () => {
    expect(retryDelayMs(none, "", 0)).toBe(1000);
    expect(retryDelayMs(none, "", 3)).toBe(8000);
    expect(retryDelayMs(none, "", 10)).toBe(60_000);
    expect(retryDelayMs(new Headers({ "retry-after": "3600" }), "", 0)).toBe(60_000);
  });
});
