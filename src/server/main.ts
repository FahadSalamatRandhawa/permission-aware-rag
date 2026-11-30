import { readFile } from "node:fs/promises";
import path from "node:path";
import { canAccess } from "../access/acl.js";
import { loadSeedDirectory, SeedFileAccessProvider, type SeedDirectory } from "../access/seedFileProvider.js";
import { answerQuestion } from "../answer/answer.js";
import { loadConfig } from "../config.js";
import { loadCorpus } from "../corpus/load.js";
import { createPool } from "../db/pool.js";
import { CORPUS_DIR, loadDotEnv, REPO_ROOT, USERS_FILE } from "../paths.js";
import { createChatProvider, createEmbeddingProvider } from "../providers/index.js";
import { retrieve } from "../retrieval/retrieve.js";
import { buildApp, type DemoUser } from "./app.js";

async function demo(directory: SeedDirectory): Promise<{ page: string; users: DemoUser[]; documents: { id: string; title: string }[] }> {
  const docs = await loadCorpus(CORPUS_DIR);
  return {
    page: await readFile(path.join(REPO_ROOT, "web", "index.html"), "utf8"),
    users: directory.users.map((u) => ({
      ...u,
      readableDocuments: docs.filter((d) => canAccess({ userId: u.id, groups: u.groups }, d.access)).map((d) => d.id),
    })),
    documents: docs.map((d) => ({ id: d.id, title: d.title })),
  };
}

loadDotEnv();
const config = loadConfig();
const pool = createPool(config.DATABASE_URL);
const embedder = createEmbeddingProvider(config);
const chat = createChatProvider(config);

const directory = await loadSeedDirectory(USERS_FILE);

const app = buildApp({
  access: new SeedFileAccessProvider(directory),
  answer: (input) =>
    answerQuestion(
      { retrieve: (opts) => retrieve(pool, embedder, opts), chat, k: config.RETRIEVAL_K, maxTokens: config.ANSWER_MAX_TOKENS },
      input,
    ),
  allowNaiveMode: config.ALLOW_NAIVE_MODE,
  logger: { level: "info" },
  demo: config.DEMO_UI ? await demo(directory) : undefined,
});

app.addHook("onClose", async () => {
  await pool.end();
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void app.close());
}

await app.listen({ port: config.PORT, host: config.HOST });
if (config.DEMO_UI) app.log.info(`Demo page: http://${config.HOST}:${config.PORT}/`);
app.log.info({ chatModel: chat.model, embeddingModel: embedder.model, k: config.RETRIEVAL_K }, "ready");
if (config.ALLOW_NAIVE_MODE) {
  app.log.warn("ALLOW_NAIVE_MODE is on: requests may bypass the permission filter. Use only for evaluation.");
}
