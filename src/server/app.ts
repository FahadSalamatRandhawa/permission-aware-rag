import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import type { Principal } from "../access/acl.js";
import type { AccessProvider } from "../access/provider.js";
import type { AnswerResult } from "../answer/answer.js";
import type { RetrievalMode } from "../retrieval/retrieve.js";

/** A seeded user as the demo page shows them, with the documents they can read. */
export interface DemoUser {
  id: string;
  name: string;
  role: string;
  groups: string[];
  readableDocuments: string[];
}

export interface AppDeps {
  access: AccessProvider;
  answer: (input: { question: string; principal: Principal; mode: RetrievalMode }) => Promise<AnswerResult>;
  /** Only true for evaluation runs. The baseline leaks by design. */
  allowNaiveMode: boolean;
  logger?: FastifyServerOptions["logger"];
  /**
   * The demo web page and its user list. Off unless given: the list reveals
   * which users exist and what each can read, which /v1/ask deliberately
   * does not.
   */
  demo?: { page: string; users: DemoUser[]; documents: { id: string; title: string }[] } | undefined;
}

interface AskBody {
  question: string;
  mode?: RetrievalMode;
}

const askSchema = {
  headers: {
    type: "object",
    properties: { "x-user-id": { type: "string", maxLength: 100 } },
  },
  body: {
    type: "object",
    required: ["question"],
    additionalProperties: false,
    properties: {
      question: { type: "string", minLength: 1, maxLength: 2000 },
      mode: { type: "string", enum: ["secure", "naive"] },
    },
  },
} as const;

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({
    logger: deps.logger ?? false,
    // Reject unknown body fields instead of silently dropping them, so a
    // client cannot believe it set e.g. `groups` and have it ignored quietly.
    ajv: { customOptions: { removeAdditional: false } },
  });

  app.setErrorHandler((err: { statusCode?: number; validation?: unknown; message: string }, req, reply) => {
    if (err.validation) return reply.code(400).send({ error: "invalid_request", message: err.message });
    req.log.error(err);
    // Never return internal error text: it could include provider or database details.
    return reply.code(err.statusCode && err.statusCode < 500 ? err.statusCode : 500).send({ error: "internal_error" });
  });

  app.get("/healthz", () => ({ ok: true }));

  const demo = deps.demo;
  if (demo) {
    app.get("/", (_req, reply) => reply.type("text/html; charset=utf-8").send(demo.page));
    app.get("/v1/demo", () => ({
      users: demo.users,
      documents: demo.documents,
      naiveModeAvailable: deps.allowNaiveMode,
    }));
  }

  app.post<{ Body: AskBody }>("/v1/ask", { schema: askSchema }, async (req, reply) => {
    // Demo identity: a header naming a seeded user. A real deployment would
    // take the user from a verified token (for example an Entra ID access
    // token) and the AccessProvider would resolve groups from the same source.
    // Group membership is never read from the request.
    const userId = req.headers["x-user-id"];
    const principal = typeof userId === "string" ? await deps.access.resolve(userId) : null;
    // One response for "no header" and "unknown user", so the API does not reveal which users exist.
    if (!principal) return reply.code(401).send({ error: "unauthorized" });

    const mode = req.body.mode ?? "secure";
    if (mode === "naive" && !deps.allowNaiveMode) {
      return reply.code(403).send({ error: "naive_mode_disabled" });
    }

    const result = await deps.answer({ question: req.body.question, principal, mode });
    // Audit trail: who asked, and the ids (never the text) of what the model saw.
    req.log.info(
      { userId: principal.userId, mode, grounding: result.grounding, contextChunkIds: result.contextChunkIds },
      "answered",
    );
    return result;
  });

  return app;
}
