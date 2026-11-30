import { afterEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { parseSeedDirectory, SeedFileAccessProvider } from "../../src/access/seedFileProvider.js";
import type { AnswerResult } from "../../src/answer/answer.js";
import { buildApp, type AppDeps } from "../../src/server/app.js";

const access = new SeedFileAccessProvider(
  parseSeedDirectory(`
groups:
  - { id: all-staff, description: everyone }
users:
  - { id: maya.okafor, name: Maya, role: associate, groups: [all-staff] }
`),
);

const result: AnswerResult = {
  answer: "ok [pub-001#0]",
  citations: [{ chunkId: "pub-001#0", documentId: "pub-001", title: "Overview" }],
  refused: false,
  grounding: "cited",
  mode: "secure",
  contextChunkIds: ["pub-001#0"],
  model: "fake",
};

let app: FastifyInstance;
function make(overrides: Partial<AppDeps> = {}): { app: FastifyInstance; answer: ReturnType<typeof vi.fn> } {
  const answer = vi.fn().mockResolvedValue(result);
  app = buildApp({ access, answer, allowNaiveMode: false, ...overrides });
  return { app, answer };
}

afterEach(async () => {
  await app.close();
});

const ask = (payload: unknown, headers: Record<string, string> = { "x-user-id": "maya.okafor" }) =>
  app.inject({ method: "POST", url: "/v1/ask", headers, payload: payload as Record<string, unknown> });

describe("POST /v1/ask", () => {
  it("answers for a known user, in secure mode by default", async () => {
    const { answer } = make();
    const res = await ask({ question: "What is Halden?" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(result);
    expect(answer).toHaveBeenCalledWith({
      question: "What is Halden?",
      principal: { userId: "maya.okafor", groups: ["all-staff"] },
      mode: "secure",
    });
  });

  it("gives the same 401 for a missing header and an unknown user", async () => {
    const { answer } = make();
    const missing = await ask({ question: "q" }, {});
    const unknown = await ask({ question: "q" }, { "x-user-id": "nobody.here" });
    expect(missing.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(missing.body).toBe(unknown.body);
    expect(answer).not.toHaveBeenCalled();
  });

  it("rejects naive mode unless it is enabled", async () => {
    const { answer } = make();
    const res = await ask({ question: "q", mode: "naive" });
    expect(res.statusCode).toBe(403);
    expect(answer).not.toHaveBeenCalled();
  });

  it("allows naive mode when enabled for evaluation", async () => {
    const { answer } = make({ allowNaiveMode: true });
    expect((await ask({ question: "q", mode: "naive" })).statusCode).toBe(200);
    expect(answer).toHaveBeenCalledWith(expect.objectContaining({ mode: "naive" }));
  });

  it("rejects client-supplied groups instead of silently ignoring them", async () => {
    const { answer } = make();
    const res = await ask({ question: "q", groups: ["leadership"] });
    expect(res.statusCode).toBe(400);
    expect(answer).not.toHaveBeenCalled();
  });

  it.each([{}, { question: "" }, { question: "x".repeat(2001) }, { question: "q", mode: "admin" }])(
    "rejects an invalid body: %j",
    async (body) => {
      make();
      expect((await ask(body)).statusCode).toBe(400);
    },
  );

  it("hides internal error details", async () => {
    make({ answer: vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.5:5432 password=hunter2")) });
    const res = await ask({ question: "q" });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "internal_error" });
  });
});

describe("GET /healthz", () => {
  it("responds", async () => {
    make();
    expect((await app.inject({ method: "GET", url: "/healthz" })).json()).toEqual({ ok: true });
  });
});

describe("demo page", () => {
  const users = [
    { id: "maya.okafor", name: "Maya", role: "associate", groups: ["all-staff"], readableDocuments: ["pub-001"] },
  ];

  it("is off unless configured, so the API does not list users", async () => {
    make();
    expect((await app.inject({ method: "GET", url: "/" })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/v1/demo" })).statusCode).toBe(404);
  });

  it("serves the page and the user list when configured", async () => {
    make({ demo: { page: "<!doctype html><title>demo</title>", users, documents: [{ id: "pub-001", title: "Overview" }] }, allowNaiveMode: true });
    const page = await app.inject({ method: "GET", url: "/" });
    expect(page.statusCode).toBe(200);
    expect(page.headers["content-type"]).toContain("text/html");
    expect(page.body).toContain("<title>demo</title>");
    const demo = await app.inject({ method: "GET", url: "/v1/demo" });
    expect(demo.json()).toEqual({ users, documents: [{ id: "pub-001", title: "Overview" }], naiveModeAvailable: true });
  });
});
