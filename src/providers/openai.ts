import { OpenAIClient, type OpenAIClientOptions } from "./openaiClient.js";
import type { ChatProvider, ChatRequest, ChatResponse, EmbeddingProvider } from "./types.js";

const EMBEDDING_BATCH_SIZE = 96;

interface EmbeddingResponse {
  data: { index: number; embedding: number[] }[];
}

/** OpenAI embeddings over plain fetch. No SDK: two endpoints do not justify one. */
export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  readonly model: string;
  readonly dimensions: number;
  readonly #client: OpenAIClient;

  constructor(opts: OpenAIClientOptions & { model: string; dimensions: number }) {
    this.model = opts.model;
    this.dimensions = opts.dimensions;
    this.#client = new OpenAIClient(opts);
  }

  async embed(texts: readonly string[]): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += EMBEDDING_BATCH_SIZE) {
      out.push(...(await this.#embedBatch(texts.slice(i, i + EMBEDDING_BATCH_SIZE))));
    }
    return out;
  }

  async #embedBatch(input: readonly string[]): Promise<number[][]> {
    const body = await this.#client.post("/embeddings", { model: this.model, input, dimensions: this.dimensions });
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
}

interface ChatCompletionResponse {
  model: string;
  choices: { message: { content: string | null }; finish_reason: string }[];
}

/**
 * OpenAI chat completions. No tools are ever sent, so there is nothing a
 * prompt injection could make the model call.
 */
export class OpenAIChatProvider implements ChatProvider {
  readonly model: string;
  readonly #temperature: number | undefined;
  readonly #client: OpenAIClient;

  constructor(opts: OpenAIClientOptions & { model: string; temperature?: number | undefined }) {
    this.model = opts.model;
    this.#temperature = opts.temperature;
    this.#client = new OpenAIClient(opts);
  }

  async complete(req: ChatRequest): Promise<ChatResponse> {
    const body = (await this.#client.post("/chat/completions", {
      model: this.model,
      messages: [
        { role: "system", content: req.system },
        { role: "user", content: req.user },
      ],
      max_completion_tokens: req.maxTokens,
      // Reasoning models reject a temperature, so it is only sent when configured.
      ...(this.#temperature === undefined ? {} : { temperature: this.#temperature }),
    })) as ChatCompletionResponse;
    const choice = body.choices[0];
    if (!choice) throw new Error("OpenAI returned no choices");
    return { text: choice.message.content ?? "", model: body.model };
  }
}
