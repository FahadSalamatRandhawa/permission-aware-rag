import type { Config } from "../config.js";
import { FakeEmbeddingProvider } from "./fake.js";
import { OpenAIEmbeddingProvider } from "./openai.js";
import type { EmbeddingProvider } from "./types.js";

export function createEmbeddingProvider(config: Config): EmbeddingProvider {
  switch (config.PROVIDER) {
    case "fake":
      return new FakeEmbeddingProvider(config.EMBEDDING_DIM);
    case "openai":
      if (!config.OPENAI_API_KEY) {
        throw new Error("PROVIDER=openai needs OPENAI_API_KEY. Set it in .env, or use PROVIDER=fake for offline runs.");
      }
      return new OpenAIEmbeddingProvider({
        apiKey: config.OPENAI_API_KEY,
        model: config.OPENAI_EMBEDDING_MODEL,
        dimensions: config.EMBEDDING_DIM,
      });
  }
}
