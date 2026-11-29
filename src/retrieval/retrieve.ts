import type pg from "pg";
import type { Principal } from "../access/acl.js";
import { toVectorLiteral } from "../db/vector.js";
import type { EmbeddingProvider } from "../providers/types.js";

/**
 * `secure` filters by the caller's permissions inside the query.
 * `naive` does not filter at all. It exists only as the evaluation baseline,
 * to measure what the filter prevents, and must never be exposed by default.
 */
export type RetrievalMode = "naive" | "secure";

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  title: string;
  content: string;
  /** Cosine similarity, 1 = identical direction. */
  score: number;
}

export interface SqlQuery {
  text: string;
  values: unknown[];
}

export const MAX_K = 1000;

/**
 * The access check, as SQL. A chunk is visible if it lists the user directly
 * or shares at least one group with them. Mirrors canAccess() in
 * src/access/acl.ts; the integration tests check the two agree for every
 * seeded user and chunk.
 *
 * - Empty allowed_* arrays match nothing, so default is deny.
 * - A principal with no groups passes '{}', and `x && '{}'` is false, so only
 *   direct user grants can match.
 * - Values are bound parameters, never interpolated.
 */
export function permissionFilter(principal: Principal, firstParam: number): SqlQuery {
  return {
    text: `(c.allowed_groups && $${firstParam}::text[] OR $${firstParam + 1}::text = ANY(c.allowed_users))`,
    values: [[...principal.groups], principal.userId],
  };
}

export function buildRetrievalQuery(vector: readonly number[], k: number, mode: RetrievalMode, principal: Principal): SqlQuery {
  if (!Number.isInteger(k) || k < 1 || k > MAX_K) throw new RangeError(`k must be an integer from 1 to ${MAX_K}`);
  const values: unknown[] = [toVectorLiteral(vector), k];
  let where = "";
  if (mode === "secure") {
    const filter = permissionFilter(principal, values.length + 1);
    where = `WHERE ${filter.text}`;
    values.push(...filter.values);
  }
  // Filter, rank and limit on `chunks` alone, then join titles. Joining inside
  // the ranked query stops Postgres from using the HNSW index (checked with
  // EXPLAIN); in this form the index scan applies the permission filter itself.
  return {
    text: `SELECT r.chunk_id, r.document_id, d.title, r.content, 1 - r.distance AS score
FROM (
  SELECT c.id AS chunk_id, c.document_id, c.content, c.embedding <=> $1::vector AS distance
  FROM chunks c
  ${where}
  ORDER BY distance
  LIMIT $2
) r
JOIN documents d ON d.id = r.document_id
ORDER BY r.distance`,
    values,
  };
}

interface Row {
  chunk_id: string;
  document_id: string;
  title: string;
  content: string;
  score: number;
}

export interface RetrieveOptions {
  query: string;
  principal: Principal;
  mode: RetrievalMode;
  k: number;
}

export async function retrieve(
  pool: pg.Pool,
  embedder: EmbeddingProvider,
  { query, principal, mode, k }: RetrieveOptions,
): Promise<RetrievedChunk[]> {
  const [vector] = await embedder.embed([query]);
  if (!vector) throw new Error("Embedder returned no vector for the query");
  const sql = buildRetrievalQuery(vector, k, mode, principal);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // On this small corpus the planner picks an exact scan; at scale it uses
    // the HNSW index. With an HNSW index, Postgres filters the index's candidate list. Without
    // iterative scan, a selective filter can leave fewer than k rows. That
    // costs recall, not security, because the WHERE still applies to every
    // row. strict_order keeps results in exact distance order.
    await client.query("SET LOCAL hnsw.iterative_scan = strict_order");
    const { rows } = await client.query<Row>(sql.text, sql.values);
    await client.query("COMMIT");
    return rows.map((r) => ({
      chunkId: r.chunk_id,
      documentId: r.document_id,
      title: r.title,
      content: r.content,
      score: r.score, // pg parses float8 to a JS number
    }));
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
