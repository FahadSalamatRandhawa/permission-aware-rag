import pg from "pg";
import { migrate } from "../../src/db/migrate.js";
import { createPool } from "../../src/db/pool.js";
import { MIGRATIONS_DIR } from "../../src/paths.js";

const BASE_URL = process.env.DATABASE_URL ?? "postgres://rag:rag@localhost:5433/rag";

/**
 * Creates (or recreates) a throwaway database on the Docker Postgres and
 * applies the migrations. Each test file uses its own name, so test runs
 * never touch the dev database.
 */
export async function createTestDatabase(name: string, settings: Record<string, string> = {}): Promise<pg.Pool> {
  if (!/^[a-z_]+$/.test(name)) throw new Error(`Unsafe database name: ${name}`);
  const admin = new pg.Client({ connectionString: BASE_URL });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${name}`);
    // Per-database defaults, applied to every connection the pool opens later.
    for (const [key, value] of Object.entries(settings)) {
      if (!/^[a-z_.]+$/.test(key) || !/^[a-z0-9_]+$/.test(value)) throw new Error(`Unsafe setting: ${key}=${value}`);
      await admin.query(`ALTER DATABASE ${name} SET ${key} = ${value}`);
    }
  } finally {
    await admin.end();
  }
  const url = new URL(BASE_URL);
  url.pathname = `/${name}`;
  const pool = createPool(url.toString());
  await migrate(pool, MIGRATIONS_DIR);
  return pool;
}
