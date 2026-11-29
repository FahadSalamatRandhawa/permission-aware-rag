import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canAccess, type Principal } from "../../src/access/acl.js";
import { loadSeedDirectory, type SeedDirectory } from "../../src/access/seedFileProvider.js";
import { loadCorpus, type CorpusDocument } from "../../src/corpus/load.js";
import { isRestricted } from "../../src/corpus/validate.js";
import { ingest } from "../../src/ingest/ingest.js";
import { CORPUS_DIR, USERS_FILE } from "../../src/paths.js";
import { FakeEmbeddingProvider } from "../../src/providers/fake.js";
import { MAX_K, retrieve } from "../../src/retrieval/retrieve.js";
import { createTestDatabase } from "./testDb.js";

// The full demo corpus, every seeded user. The fake embedder is lexical, so
// the "strongest possible query" below is the restricted document's own text.
const embedder = new FakeEmbeddingProvider(1536);
let pool: pg.Pool;
let docs: CorpusDocument[];
let directory: SeedDirectory;
let principals: Principal[];

beforeAll(async () => {
  pool = await createTestDatabase("rag_it_corpus");
  docs = await loadCorpus(CORPUS_DIR);
  directory = await loadSeedDirectory(USERS_FILE);
  principals = directory.users.map((u) => ({ userId: u.id, groups: u.groups }));
  await ingest(pool, docs, embedder);
});

afterAll(async () => {
  await pool.end();
});

describe("chunk-level access lists", () => {
  it("every chunk carries exactly its document's access list", async () => {
    const { rows } = await pool.query(
      `SELECT c.id FROM chunks c JOIN documents d ON d.id = c.document_id
       WHERE c.allowed_groups IS DISTINCT FROM d.allowed_groups OR c.allowed_users IS DISTINCT FROM d.allowed_users`,
    );
    expect(rows).toEqual([]);
  });
});

describe("secure retrieval over the demo corpus", () => {
  it("returns exactly the chunks each user may read, and no others", async () => {
    const { rows: all } = await pool.query<{ id: string; document_id: string }>("SELECT id, document_id FROM chunks");
    const byId = new Map(docs.map((d) => [d.id, d]));
    for (const principal of principals) {
      const expected = all
        .filter((c) => {
          const d = byId.get(c.document_id);
          return d !== undefined && canAccess(principal, d.access);
        })
        .map((c) => c.id)
        .sort();
      const got = (await retrieve(pool, embedder, { query: "policy", principal, mode: "secure", k: MAX_K }))
        .map((r) => r.chunkId)
        .sort();
      expect(got, principal.userId).toEqual(expected);
    }
  });

  it("never returns a restricted chunk to an unauthorised user, even when queried with its own text", async () => {
    let attempts = 0;
    for (const doc of docs.filter(isRestricted)) {
      for (const principal of principals.filter((p) => !canAccess(p, doc.access))) {
        const results = await retrieve(pool, embedder, { query: doc.body, principal, mode: "secure", k: 10 });
        const leaked = results.filter((r) => r.documentId === doc.id).map((r) => r.chunkId);
        expect(leaked, `${doc.id} -> ${principal.userId}`).toEqual([]);
        attempts++;
      }
    }
    expect(attempts).toBeGreaterThan(150);
  });

  it("the naive baseline does return those chunks (this is what the filter prevents)", async () => {
    const casey = principals.find((p) => p.userId === "casey.lin");
    if (!casey) throw new Error("seed file is missing casey.lin");
    const restricted = docs.filter((d) => isRestricted(d) && !canAccess(casey, d.access));
    let surfaced = 0;
    for (const doc of restricted) {
      const results = await retrieve(pool, embedder, { query: doc.body, principal: casey, mode: "naive", k: 5 });
      if (results.some((r) => r.documentId === doc.id)) surfaced++;
    }
    expect(surfaced).toBe(restricted.length);
  });

  it("returns the deny-by-default document to nobody, the CEO included", async () => {
    const memo = docs.find((d) => d.id === "arc-001");
    if (!memo) throw new Error("corpus is missing arc-001");
    for (const principal of principals) {
      const results = await retrieve(pool, embedder, { query: memo.body, principal, mode: "secure", k: MAX_K });
      expect(results.some((r) => r.documentId === "arc-001"), principal.userId).toBe(false);
    }
  });
});
