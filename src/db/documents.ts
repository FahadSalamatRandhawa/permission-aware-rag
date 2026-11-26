import { createHash } from "node:crypto";
import type pg from "pg";
import type { CorpusDocument } from "../corpus/load.js";

/**
 * Replaces the documents table with the given corpus in one transaction.
 * Only content and access lists are stored; the `eval` metadata stays in the
 * source files so canaries are never something the database can serve.
 */
export async function upsertDocuments(
  pool: pg.Pool,
  docs: readonly CorpusDocument[],
): Promise<{ written: number; removed: number }> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const d of docs) {
      await client.query(
        `INSERT INTO documents (id, title, department, source_path, content_sha256, allowed_groups, allowed_users)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO UPDATE SET
           title = EXCLUDED.title, department = EXCLUDED.department, source_path = EXCLUDED.source_path,
           content_sha256 = EXCLUDED.content_sha256, allowed_groups = EXCLUDED.allowed_groups,
           allowed_users = EXCLUDED.allowed_users, ingested_at = now()`,
        [
          d.id,
          d.title,
          d.department,
          d.sourcePath,
          createHash("sha256").update(d.body).digest("hex"),
          d.access.groups,
          d.access.users,
        ],
      );
    }
    const removed = await client.query("DELETE FROM documents WHERE NOT (id = ANY($1::text[]))", [
      docs.map((d) => d.id),
    ]);
    await client.query("COMMIT");
    return { written: docs.length, removed: removed.rowCount ?? 0 };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
