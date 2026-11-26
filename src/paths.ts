import path from "node:path";

export const REPO_ROOT = path.resolve(import.meta.dirname, "..");
export const CORPUS_DIR = path.join(REPO_ROOT, "data", "docs");
export const USERS_FILE = path.join(REPO_ROOT, "data", "users.yaml");
export const MIGRATIONS_DIR = path.join(REPO_ROOT, "db", "migrations");

/** Loads .env if present. Real environment variables always win. */
export function loadDotEnv(): void {
  try {
    process.loadEnvFile(path.join(REPO_ROOT, ".env"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}
