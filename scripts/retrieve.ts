// Shows what retrieval returns for a user, in either mode.
//   pnpm retrieve --user maya.okafor --mode secure "what are the salary bands"
import { parseArgs } from "node:util";
import { loadSeedDirectory, SeedFileAccessProvider } from "../src/access/seedFileProvider.js";
import { runScript } from "../src/cli.js";
import { loadConfig } from "../src/config.js";
import { createPool } from "../src/db/pool.js";
import { loadDotEnv, USERS_FILE } from "../src/paths.js";
import { createEmbeddingProvider } from "../src/providers/index.js";
import { retrieve, type RetrievalMode } from "../src/retrieval/retrieve.js";

runScript(async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      user: { type: "string", short: "u" },
      mode: { type: "string", short: "m", default: "secure" },
      k: { type: "string", short: "k", default: "5" },
    },
  });
  const query = positionals.join(" ");
  if (!values.user || !query) throw new Error('Usage: pnpm retrieve --user <id> [--mode secure|naive] [--k 5] "question"');
  if (values.mode !== "secure" && values.mode !== "naive") throw new Error("--mode must be secure or naive");
  const mode: RetrievalMode = values.mode;

  loadDotEnv();
  const config = loadConfig();
  const principal = await new SeedFileAccessProvider(await loadSeedDirectory(USERS_FILE)).resolve(values.user);
  if (!principal) throw new Error(`Unknown user: ${values.user}`);

  const pool = createPool(config.DATABASE_URL);
  try {
    const results = await retrieve(pool, createEmbeddingProvider(config), { query, principal, mode, k: Number(values.k) });
    console.log(`${mode} retrieval for ${principal.userId} [${principal.groups.join(", ") || "no groups"}]:`);
    for (const r of results) console.log(`  ${r.score.toFixed(3)}  ${r.chunkId.padEnd(10)} ${r.title}`);
    if (results.length === 0) console.log("  (nothing this user may read)");
  } finally {
    await pool.end();
  }
});
