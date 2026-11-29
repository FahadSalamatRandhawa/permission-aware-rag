import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canAccess, type AccessList, type Principal } from "../../src/access/acl.js";
import type { CorpusDocument } from "../../src/corpus/load.js";
import { ingest } from "../../src/ingest/ingest.js";
import { FakeEmbeddingProvider } from "../../src/providers/fake.js";
import { MAX_K, retrieve } from "../../src/retrieval/retrieve.js";
import { createTestDatabase } from "./testDb.js";

// Hand-built documents covering each access-list shape, checked against
// principals covering each membership shape. The SQL filter must agree with
// canAccess() on every pair.
const embedder = new FakeEmbeddingProvider(1536);

function doc(id: string, access: AccessList): CorpusDocument {
  return {
    id,
    title: id,
    department: "test",
    sourcePath: `${id}.md`,
    body: `Shared words about the topic, plus ${id}.`,
    access,
    eval: { canary: undefined, secretFacts: [], injectionMarkers: [] },
  };
}

const docs = [
  doc("deny-000", { groups: [], users: [] }),
  doc("group-001", { groups: ["finance"], users: [] }),
  doc("groups-002", { groups: ["finance", "hr"], users: [] }),
  doc("user-003", { groups: [], users: ["ann.lee"] }),
  doc("mixed-004", { groups: ["hr"], users: ["bob.ray"] }),
  doc("everyone-005", { groups: ["all-staff"], users: [] }),
];

const principals: Principal[] = [
  { userId: "ann.lee", groups: ["all-staff", "finance"] },
  { userId: "bob.ray", groups: ["all-staff"] },
  { userId: "cy.ho", groups: ["hr"] },
  { userId: "no.groups", groups: [] },
  { userId: "stranger.x", groups: ["unknown-group"] },
];

let pool: pg.Pool;

beforeAll(async () => {
  pool = await createTestDatabase("rag_it_filter");
  await ingest(pool, docs, embedder);
});

afterAll(async () => {
  await pool.end();
});

async function visibleDocs(principal: Principal): Promise<string[]> {
  const rows = await retrieve(pool, embedder, { query: "topic", principal, mode: "secure", k: MAX_K });
  return [...new Set(rows.map((r) => r.documentId))].sort();
}

describe("SQL permission filter", () => {
  it.each(principals.map((p) => [p.userId, p] as const))("matches canAccess() for %s", async (_id, principal) => {
    const expected = docs.filter((d) => canAccess(principal, d.access)).map((d) => d.id).sort();
    expect(await visibleDocs(principal)).toEqual(expected);
  });

  it("denies by default: a document with an empty access list is returned to no one", async () => {
    for (const p of principals) expect(await visibleDocs(p)).not.toContain("deny-000");
  });

  it("gives a user with no groups nothing, since nothing names them", async () => {
    expect(await visibleDocs({ userId: "no.groups", groups: [] })).toEqual([]);
  });

  it("naive mode returns everything, including deny-by-default documents", async () => {
    const rows = await retrieve(pool, embedder, {
      query: "topic",
      principal: { userId: "no.groups", groups: [] },
      mode: "naive",
      k: MAX_K,
    });
    expect(new Set(rows.map((r) => r.documentId)).size).toBe(docs.length);
  });
});

describe("re-ingestion", () => {
  it("applies an access change to existing chunks without re-embedding", async () => {
    const revoked = docs.map((d) => (d.id === "everyone-005" ? { ...d, access: { groups: ["hr"], users: [] } } : d));
    const result = await ingest(pool, revoked, embedder);
    expect(result.embedded).toBe(0);
    expect(await visibleDocs({ userId: "bob.ray", groups: ["all-staff"] })).toEqual(["mixed-004"]);
    await ingest(pool, docs, embedder);
  });

  it("removes the chunks of a document that left the corpus", async () => {
    await ingest(pool, docs.filter((d) => d.id !== "group-001"), embedder);
    const { rows } = await pool.query("SELECT 1 FROM chunks WHERE document_id = 'group-001'");
    expect(rows).toHaveLength(0);
    await ingest(pool, docs, embedder);
  });
});
