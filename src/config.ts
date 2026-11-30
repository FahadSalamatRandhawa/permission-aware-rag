import { z } from "zod";

const flag = z.enum(["true", "false"]).default("false").transform((v) => v === "true");

const EnvSchema = z.object({
  DATABASE_URL: z.url().default("postgres://rag:rag@localhost:5433/rag"),
  PROVIDER: z.enum(["openai", "gemini", "fake"]).default("openai"),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.url().optional(),
  OPENAI_CHAT_MODEL: z.string().default("gpt-4o-mini"),
  OPENAI_EMBEDDING_MODEL: z.string().default("text-embedding-3-small"),
  /** Optional: reasoning models reject a temperature. */
  OPENAI_TEMPERATURE: z.coerce.number().min(0).max(2).optional(),
  GEMINI_API_KEY: z.string().optional(),
  /** Google's OpenAI-compatible endpoint, so one client serves both providers. */
  GEMINI_BASE_URL: z.url().default("https://generativelanguage.googleapis.com/v1beta/openai"),
  GEMINI_CHAT_MODEL: z.string().default("gemini-3.5-flash-lite"),
  /** Supports 768, 1536 or 3072 output dimensions, so the 1536 schema fits. */
  GEMINI_EMBEDDING_MODEL: z.string().default("gemini-embedding-001"),
  GEMINI_TEMPERATURE: z.coerce.number().min(0).max(2).optional(),
  EMBEDDING_DIM: z.coerce.number().int().positive().default(1536),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default("127.0.0.1"),
  RETRIEVAL_K: z.coerce.number().int().min(1).max(20).default(6),
  ANSWER_MAX_TOKENS: z.coerce.number().int().min(50).max(4000).default(500),
  /** The judge for the grounding suite. Defaults to the provider's chat model. */
  EVAL_GRADER_MODEL: z.string().optional(),
  /** Parallel promptfoo requests. Keep low on free tiers with per-minute limits. */
  EVAL_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(2),
  /** The unfiltered baseline. Off unless explicitly enabled for evaluation runs. */
  ALLOW_NAIVE_MODE: flag,
  /**
   * The demo page at / and its user list (GET /v1/demo). On by default for
   * local use; it reveals which users exist and what each can read.
   */
  DEMO_UI: z.enum(["true", "false"]).default("true").transform((v) => v === "true"),
});

export type Config = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Treat empty strings (e.g. "OPENAI_API_KEY=" copied from .env.example) as unset.
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ""));
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}
