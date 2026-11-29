// Migrates, validates the corpus, then chunks, embeds and stores it with
// chunk-level access lists. Safe to re-run: unchanged documents are not
// re-embedded, but their access lists are always refreshed.
import { loadSeedDirectory } from "../src/access/seedFileProvider.js";
import { runScript } from "../src/cli.js";
import { loadConfig } from "../src/config.js";
import { loadCorpus } from "../src/corpus/load.js";
import { validateCorpus } from "../src/corpus/validate.js";
import { migrate } from "../src/db/migrate.js";
import { createPool } from "../src/db/pool.js";
import { ingest } from "../src/ingest/ingest.js";
import { CORPUS_DIR, loadDotEnv, MIGRATIONS_DIR, USERS_FILE } from "../src/paths.js";
import { createEmbeddingProvider } from "../src/providers/index.js";

runScript(async () => {
  loadDotEnv();
  const config = loadConfig();
  const embedder = createEmbeddingProvider(config);

  const docs = await loadCorpus(CORPUS_DIR);
  const problems = validateCorpus(docs, await loadSeedDirectory(USERS_FILE));
  if (problems.length > 0) throw new Error("Corpus is invalid. Run `pnpm corpus:check` for details.");

  const pool = createPool(config.DATABASE_URL);
  try {
    await migrate(pool, MIGRATIONS_DIR);
    const r = await ingest(pool, docs, embedder);
    console.log(
      `Ingested ${r.documents} documents into ${r.chunks} chunks with ${embedder.model}: ` +
        `${r.embedded} embedded, ${r.unchanged} unchanged, ${r.removed} removed`,
    );
  } finally {
    await pool.end();
  }
});
