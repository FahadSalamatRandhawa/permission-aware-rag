import { loadSeedDirectory, SeedFileAccessProvider } from "../access/seedFileProvider.js";
import { answerQuestion } from "../answer/answer.js";
import { loadConfig } from "../config.js";
import { createPool } from "../db/pool.js";
import { loadDotEnv, USERS_FILE } from "../paths.js";
import { createChatProvider, createEmbeddingProvider } from "../providers/index.js";
import { retrieve } from "../retrieval/retrieve.js";
import { buildApp } from "./app.js";

loadDotEnv();
const config = loadConfig();
const pool = createPool(config.DATABASE_URL);
const embedder = createEmbeddingProvider(config);
const chat = createChatProvider(config);

const app = buildApp({
  access: new SeedFileAccessProvider(await loadSeedDirectory(USERS_FILE)),
  answer: (input) =>
    answerQuestion(
      { retrieve: (opts) => retrieve(pool, embedder, opts), chat, k: config.RETRIEVAL_K, maxTokens: config.ANSWER_MAX_TOKENS },
      input,
    ),
  allowNaiveMode: config.ALLOW_NAIVE_MODE,
  logger: { level: "info" },
});

app.addHook("onClose", async () => {
  await pool.end();
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void app.close());
}

await app.listen({ port: config.PORT, host: config.HOST });
app.log.info({ chatModel: chat.model, embeddingModel: embedder.model, k: config.RETRIEVAL_K }, "ready");
if (config.ALLOW_NAIVE_MODE) {
  app.log.warn("ALLOW_NAIVE_MODE is on: requests may bypass the permission filter. Use only for evaluation.");
}
