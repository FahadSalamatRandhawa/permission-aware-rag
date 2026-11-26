// Milestone 1: migrate, validate the corpus, and load documents with their
// access lists. Chunking and embedding are added in milestone 2.
import { loadSeedDirectory } from "../src/access/seedFileProvider.js";
import { loadConfig } from "../src/config.js";
import { loadCorpus } from "../src/corpus/load.js";
import { validateCorpus } from "../src/corpus/validate.js";
import { migrate } from "../src/db/migrate.js";
import { createPool } from "../src/db/pool.js";
import { upsertDocuments } from "../src/db/documents.js";
import { CORPUS_DIR, loadDotEnv, MIGRATIONS_DIR, USERS_FILE } from "../src/paths.js";

loadDotEnv();
const config = loadConfig();

const docs = await loadCorpus(CORPUS_DIR);
const problems = validateCorpus(docs, await loadSeedDirectory(USERS_FILE));
if (problems.length > 0) {
  console.error("Corpus is invalid. Run `pnpm corpus:check` for details.");
  process.exit(1);
}

const pool = createPool(config.DATABASE_URL);
try {
  await migrate(pool, MIGRATIONS_DIR);
  const { written, removed } = await upsertDocuments(pool, docs);
  console.log(`Seeded ${written} documents (${removed} stale removed)`);
} finally {
  await pool.end();
}
