/**
 * Model providers sit behind these small interfaces so the pipeline never
 * imports a vendor SDK. Adding Anthropic later means one new file per role.
 */
export interface EmbeddingProvider {
  /** Recorded with every stored chunk, so switching models forces a re-embed. */
  readonly model: string;
  readonly dimensions: number;
  /** Returns one vector per input, in input order. */
  embed(texts: readonly string[]): Promise<number[][]>;
}
