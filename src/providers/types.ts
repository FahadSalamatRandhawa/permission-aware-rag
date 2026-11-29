/**
 * Model providers sit behind these small interfaces so the pipeline never
 * imports a vendor SDK. Adding Anthropic later means one new class per role.
 */
export interface EmbeddingProvider {
  /** Recorded with every stored chunk, so switching models forces a re-embed. */
  readonly model: string;
  readonly dimensions: number;
  /** Returns one vector per input, in input order. */
  embed(texts: readonly string[]): Promise<number[][]>;
}

/**
 * A single-turn completion with no tools. The interface has no way to pass
 * tools on purpose: retrieved text is untrusted, and a model with nothing to
 * call cannot be talked into calling it.
 */
export interface ChatRequest {
  system: string;
  user: string;
  maxTokens: number;
}

export interface ChatResponse {
  text: string;
  /** The model that actually answered, as reported by the provider. */
  model: string;
}

export interface ChatProvider {
  readonly model: string;
  complete(req: ChatRequest): Promise<ChatResponse>;
}
