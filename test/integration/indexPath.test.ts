import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canAccess, type Principal } from "../../src/access/acl.js";
import { loadSeedDirectory } from "../../src/access/seedFileProvider.js";
import { loadCorpus, type CorpusDocument } from "../../src/corpus/load.js";
import { ingest } from "../../src/ingest/ingest.js";
import { CORPUS_DIR, USERS_FILE } from "../../src/paths.js";
import { FakeEmbeddingProvider } from "../../src/providers/fake.js";
import { buildRetrievalQuery, retrieve } from "../../src/retrieval/retrieve.js";
import { createTestDatabase } from "./testDb.js";

// On 69 chunks Postgres picks an exact scan, so the other suites never touch
// the HNSW index. Here sequential scans are disabled for the whole database to
// force the plan a large deployment would use, and the same guarantees are
// checked: nothing unauthorised comes back, and selective filters still fill k.
// ef_search is set below k so that, without iterative scan, the index would
// hand back too few candidates; the recall assertion fails if that regresses.
const embedder = new FakeEmbeddingProvider(1536);
const K = 8;
let pool: pg.Pool;
let docs: CorpusDocument[];
let principals: Principal[];

beforeAll(async () => {
  pool = await createTestDatabase("rag_it_index", { enable_seqscan: "off", "hnsw.ef_search": "4" });
  docs = await loadCorpus(CORPUS_DIR);
  principals = (await loadSeedDirectory(USERS_FILE)).users.map((u) => ({ userId: u.id, groups: u.groups }));
  await ingest(pool, docs, embedder);
});

afterAll(async () => {
  await pool.end();
});

describe("secure retrieval through the HNSW index", () => {
  it("uses the vector index with the permission filter inside the index scan", async () => {
    const [vector = []] = await embedder.embed(["salary bands"]);
    const sql = buildRetrievalQuery(vector, K, "secure", { userId: "maya.okafor", groups: ["all-staff", "warehouse"] });
    const { rows } = await pool.query<{ "QUERY PLAN": string }>(`EXPLAIN (COSTS OFF) ${sql.text}`, sql.values);
    const plan = rows.map((r) => r["QUERY PLAN"]).join("\n");
    expect(plan).toMatch(/Index Scan using chunks_embedding_idx/);
    expect(plan).toMatch(/Filter: \(\(allowed_groups && /);
  });

  it("returns only readable chunks, and still fills k for selective users", async () => {
    const byId = new Map(docs.map((d) => [d.id, d]));
    for (const principal of principals) {
      const readable = docs.filter((d) => canAccess(principal, d.access));
      for (const query of ["salary bands and pay ranges", "quarterly revenue", "forklift safety", "badge office"]) {
        const results = await retrieve(pool, embedder, { query, principal, mode: "secure", k: K });
        for (const r of results) {
          const doc = byId.get(r.documentId);
          expect(doc && canAccess(principal, doc.access), `${r.chunkId} -> ${principal.userId}`).toBe(true);
        }
        // Iterative index scan keeps searching until k rows pass the filter.
        const { rows } = await pool.query<{ n: string }>(
          "SELECT count(*) AS n FROM chunks WHERE document_id = ANY($1::text[])",
          [readable.map((d) => d.id)],
        );
        expect(results.length, `${principal.userId}: "${query}"`).toBe(Math.min(K, Number(rows[0]?.n)));
      }
    }
  });
});
