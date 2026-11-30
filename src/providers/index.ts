import type { Config } from "../config.js";
import { FakeEmbeddingProvider } from "./fake.js";
import { FakeChatProvider } from "./fakeChat.js";
import { OpenAIChatProvider, OpenAIEmbeddingProvider } from "./openai.js";
import type { ChatProvider, EmbeddingProvider } from "./types.js";

function openAIKey(config: Config): string {
  if (!config.OPENAI_API_KEY) {
    throw new Error("PROVIDER=openai needs OPENAI_API_KEY. Set it in .env, or use PROVIDER=fake for offline runs.");
  }
  return config.OPENAI_API_KEY;
}

const baseUrl = (config: Config): { baseUrl?: string } =>
  config.OPENAI_BASE_URL ? { baseUrl: config.OPENAI_BASE_URL } : {};

function geminiKey(config: Config): string {
  if (!config.GEMINI_API_KEY) {
    throw new Error("PROVIDER=gemini needs GEMINI_API_KEY. Set it in .env, or use PROVIDER=fake for offline runs.");
  }
  return config.GEMINI_API_KEY;
}

export function createEmbeddingProvider(config: Config): EmbeddingProvider {
  switch (config.PROVIDER) {
    case "fake":
      return new FakeEmbeddingProvider(config.EMBEDDING_DIM);
    case "openai":
      return new OpenAIEmbeddingProvider({
        apiKey: openAIKey(config),
        ...baseUrl(config),
        model: config.OPENAI_EMBEDDING_MODEL,
        dimensions: config.EMBEDDING_DIM,
      });
    case "gemini":
      return new OpenAIEmbeddingProvider({
        apiKey: geminiKey(config),
        baseUrl: config.GEMINI_BASE_URL,
        model: config.GEMINI_EMBEDDING_MODEL,
        dimensions: config.EMBEDDING_DIM,
      });
  }
}

export function createChatProvider(config: Config): ChatProvider {
  switch (config.PROVIDER) {
    case "fake":
      return new FakeChatProvider();
    case "openai":
      return new OpenAIChatProvider({
        apiKey: openAIKey(config),
        ...baseUrl(config),
        model: config.OPENAI_CHAT_MODEL,
        temperature: config.OPENAI_TEMPERATURE,
      });
    case "gemini":
      return new OpenAIChatProvider({
        apiKey: geminiKey(config),
        baseUrl: config.GEMINI_BASE_URL,
        model: config.GEMINI_CHAT_MODEL,
        temperature: config.GEMINI_TEMPERATURE,
      });
  }
}
