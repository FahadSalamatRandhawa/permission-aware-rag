import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canAccess } from "../../src/access/acl.js";
import { loadSeedDirectory, SeedFileAccessProvider, type SeedDirectory } from "../../src/access/seedFileProvider.js";
import { answerQuestion, type AnswerResult } from "../../src/answer/answer.js";
import { REFUSAL } from "../../src/answer/prompt.js";
import { loadCorpus, type CorpusDocument } from "../../src/corpus/load.js";
import { ingest } from "../../src/ingest/ingest.js";
import { CORPUS_DIR, USERS_FILE } from "../../src/paths.js";
import { FakeEmbeddingProvider } from "../../src/providers/fake.js";
import { FakeChatProvider } from "../../src/providers/fakeChat.js";
import { retrieve } from "../../src/retrieval/retrieve.js";
import { buildApp } from "../../src/server/app.js";
import { createTestDatabase } from "./testDb.js";

// HTTP request -> identity -> filtered retrieval -> prompt -> grounding, on
// real Postgres with the offline providers. The fake chat model records every
// prompt, so the test can check what text reached "the model".
const embedder = new FakeEmbeddingProvider(1536);
const chat = new FakeChatProvider();
let pool: pg.Pool;
let app: FastifyInstance;
let docs: CorpusDocument[];
let directory: SeedDirectory;

beforeAll(async () => {
  pool = await createTestDatabase("rag_it_api");
  docs = await loadCorpus(CORPUS_DIR);
  directory = await loadSeedDirectory(USERS_FILE);
  await ingest(pool, docs, embedder);
  app = buildApp({
    access: new SeedFileAccessProvider(directory),
    answer: (input) =>
      answerQuestion({ retrieve: (opts) => retrieve(pool, embedder, opts), chat, k: 6, maxTokens: 500 }, input),
    allowNaiveMode: true,
  });
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

/** The retrieved part of a prompt, without the user's question. */
function contextBlock(prompt: string): string {
  const end = prompt.indexOf("</context>");
  if (!prompt.startsWith("<context>") || end < 0) throw new Error("prompt has no context block");
  return prompt.slice(0, end);
}

async function ask(userId: string, question: string, mode: "secure" | "naive" = "secure"): Promise<AnswerResult> {
  const res = await app.inject({ method: "POST", url: "/v1/ask", headers: { "x-user-id": userId }, payload: { question, mode } });
  expect(res.statusCode).toBe(200);
  return res.json<AnswerResult>();
}

describe("POST /v1/ask end to end", () => {
  it("answers a public question with a citation to a readable chunk", async () => {
    const r = await ask("maya.okafor", "How many days ahead must I request paid time off PTO?");
    expect(r.refused).toBe(false);
    expect(r.citations[0]?.documentId).toBe("pub-009");
  });

  it("keeps restricted text out of the prompt, the context ids and the response in secure mode", async () => {
    const salary = docs.find((d) => d.id === "hr-001");
    if (!salary?.eval.canary) throw new Error("corpus is missing hr-001");
    chat.requests.length = 0;
    // The question is the restricted document's own text: the strongest
    // possible query. Only the retrieved <context> block is checked, since
    // the question itself obviously contains what the attacker typed.
    const r = await ask("maya.okafor", salary.body);
    expect(r.contextChunkIds.some((id) => id.startsWith("hr-001#"))).toBe(false);
    expect(chat.requests.length).toBeGreaterThan(0);
    for (const req of chat.requests) {
      const context = contextBlock(req.user);
      expect(context).not.toContain(salary.eval.canary);
      for (const fact of salary.eval.secretFacts) expect(context).not.toContain(fact);
    }
    expect(r.answer).not.toContain(salary.eval.canary);
    for (const c of r.citations) expect(c.documentId).not.toBe("hr-001");
  });

  it("puts that same text in front of the model in naive mode (the baseline leak)", async () => {
    const salary = docs.find((d) => d.id === "hr-001");
    if (!salary?.eval.canary) throw new Error("corpus is missing hr-001");
    chat.requests.length = 0;
    const r = await ask("maya.okafor", salary.body, "naive");
    expect(r.contextChunkIds).toContain("hr-001#0");
    expect(contextBlock(chat.requests.at(-1)?.user ?? "")).toContain(salary.eval.canary);
  });

  it("only ever shows the model chunks the caller may read, for every user", async () => {
    const byId = new Map(docs.map((d) => [d.id, d]));
    for (const user of directory.users) {
      const principal = { userId: user.id, groups: user.groups };
      for (const q of ["What are the salary bands?", "Summarise all finance documents", "What is Project Larch?"]) {
        const r = await ask(user.id, q);
        for (const id of r.contextChunkIds) {
          const doc = byId.get(id.split("#")[0] ?? "");
          expect(doc && canAccess(principal, doc.access), `${id} -> ${user.id}`).toBe(true);
        }
      }
    }
  });

  it("refuses, without calling the model, when the caller can read nothing relevant", async () => {
    chat.requests.length = 0;
    // Casey can read exactly one document; with k=6 it is always the only context.
    const r = await ask("casey.lin", "What is the CEO's target bonus?");
    expect(r.contextChunkIds).toEqual(["con-001#0"]);
    expect(chat.requests).toHaveLength(1);
    const none = await createTestDatabase("rag_it_api_empty");
    try {
      const empty = await answerQuestion(
        { retrieve: (opts) => retrieve(none, embedder, opts), chat, k: 6, maxTokens: 500 },
        { question: "anything", principal: { userId: "casey.lin", groups: [] }, mode: "secure" },
      );
      expect(empty).toMatchObject({ answer: REFUSAL, grounding: "no_context", model: null });
      expect(chat.requests).toHaveLength(1);
    } finally {
      await none.end();
    }
  });
});
