import { runScript } from "../src/cli.js";
import { loadConfig } from "../src/config.js";
import { migrate } from "../src/db/migrate.js";
import { createPool } from "../src/db/pool.js";
import { loadDotEnv, MIGRATIONS_DIR } from "../src/paths.js";

runScript(async () => {
  loadDotEnv();
  const pool = createPool(loadConfig().DATABASE_URL);
  try {
    const applied = await migrate(pool, MIGRATIONS_DIR);
    console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Schema is up to date");
  } finally {
    await pool.end();
  }
});
