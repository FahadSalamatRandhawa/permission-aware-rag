import { createHash } from "node:crypto";
import type pg from "pg";
import type { CorpusDocument } from "../corpus/load.js";
import { toVectorLiteral } from "../db/vector.js";
import type { EmbeddingProvider } from "../providers/types.js";
import { CHUNKER_VERSION, chunkMarkdown, DEFAULT_CHUNK_OPTIONS, type ChunkOptions } from "./chunk.js";

export interface IngestResult {
  documents: number;
  embedded: number;
  unchanged: number;
  removed: number;
  chunks: number;
}

/** Changes whenever anything that shapes a document's chunks changes. */
function fingerprint(doc: CorpusDocument, opts: ChunkOptions): string {
  return createHash("sha256")
    .update(JSON.stringify([CHUNKER_VERSION, opts.maxChars, doc.title, doc.body]))
    .digest("hex");
}

/**
 * Makes the database match the corpus.
 *
 * Embeddings are computed only for documents whose content, chunking or
 * embedding model changed, and before the transaction opens, so no transaction
 * waits on the network. Access lists are rewritten for every document on every
 * run: a permission change with no content change must still reach the chunks.
 */
export async function ingest(
  pool: pg.Pool,
  docs: readonly CorpusDocument[],
  embedder: EmbeddingProvider,
  opts: ChunkOptions = DEFAULT_CHUNK_OPTIONS,
): Promise<IngestResult> {
  const existing = new Map(
    (
      await pool.query<{ id: string; content_sha256: string; embedding_model: string | null }>(
        "SELECT id, content_sha256, embedding_model FROM documents",
      )
    ).rows.map((r) => [r.id, r]),
  );

  const plan = docs.map((doc) => {
    const sha = fingerprint(doc, opts);
    const prev = existing.get(doc.id);
    const stale = prev?.content_sha256 !== sha || prev.embedding_model !== embedder.model;
    return { doc, sha, chunks: stale ? chunkMarkdown(doc.title, doc.body, opts) : null };
  });

  const texts = plan.flatMap((p) => p.chunks ?? []);
  const vectors = texts.length > 0 ? await embedder.embed(texts) : [];
  let next = 0;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    let chunkCount = 0;
    for (const { doc, sha, chunks } of plan) {
      const { groups, users } = doc.access;
      await client.query(
        `INSERT INTO documents (id, title, department, source_path, content_sha256, embedding_model, allowed_groups, allowed_users)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO UPDATE SET
           title = EXCLUDED.title, department = EXCLUDED.department, source_path = EXCLUDED.source_path,
           content_sha256 = EXCLUDED.content_sha256, embedding_model = EXCLUDED.embedding_model,
           allowed_groups = EXCLUDED.allowed_groups, allowed_users = EXCLUDED.allowed_users, ingested_at = now()`,
        [doc.id, doc.title, doc.department, doc.sourcePath, sha, embedder.model, groups, users],
      );

      if (chunks === null) {
        const r = await client.query(
          "UPDATE chunks SET allowed_groups = $2, allowed_users = $3 WHERE document_id = $1",
          [doc.id, groups, users],
        );
        chunkCount += r.rowCount ?? 0;
        continue;
      }

      await client.query("DELETE FROM chunks WHERE document_id = $1", [doc.id]);
      for (const [ordinal, content] of chunks.entries()) {
        const vector = vectors[next++];
        if (!vector) throw new Error("Embedding count does not match chunk count");
        await client.query(
          `INSERT INTO chunks (id, document_id, ordinal, content, embedding, allowed_groups, allowed_users)
           VALUES ($1, $2, $3, $4, $5::vector, $6, $7)`,
          [`${doc.id}#${ordinal}`, doc.id, ordinal, content, toVectorLiteral(vector), groups, users],
        );
      }
      chunkCount += chunks.length;
    }

    const removed = await client.query("DELETE FROM documents WHERE NOT (id = ANY($1::text[]))", [
      docs.map((d) => d.id),
    ]);
    await client.query("COMMIT");

    const embedded = plan.filter((p) => p.chunks !== null).length;
    return {
      documents: docs.length,
      embedded,
      unchanged: docs.length - embedded,
      removed: removed.rowCount ?? 0,
      chunks: chunkCount,
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
