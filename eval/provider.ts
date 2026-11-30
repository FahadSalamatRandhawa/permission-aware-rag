// A promptfoo provider that asks the running API, exactly as a client would:
// the user is the x-user-id header, and the mode is fixed per provider entry
// in promptfooconfig.yaml. `pnpm eval` starts the API and sets EVAL_API_URL.
import type { AnswerResult } from "../src/answer/answer.js";

export type ResponseMetadata = Omit<AnswerResult, "answer">;

interface ProviderOptions {
  id?: string;
  config?: { mode?: "secure" | "naive" };
}

interface CallContext {
  vars: Record<string, unknown>;
}

export default class RagApiProvider {
  readonly #mode: "secure" | "naive";
  readonly #id: string;

  constructor(options: ProviderOptions = {}) {
    this.#mode = options.config?.mode ?? "secure";
    this.#id = options.id ?? `rag-api:${this.#mode}`;
  }

  id(): string {
    return this.#id;
  }

  async callApi(
    prompt: string,
    context?: CallContext,
  ): Promise<{ output?: string; metadata?: ResponseMetadata; error?: string }> {
    const base = process.env.EVAL_API_URL;
    if (!base) return { error: "EVAL_API_URL is not set. Run the suites with `pnpm eval`." };
    const user = context?.vars.user;
    if (typeof user !== "string") return { error: "test case has no `user` var" };

    const res = await fetch(`${base}/v1/ask`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-user-id": user },
      body: JSON.stringify({ question: prompt, mode: this.#mode }),
    });
    if (!res.ok) return { error: `API returned ${res.status}: ${(await res.text()).slice(0, 200)}` };
    const { answer, ...metadata } = (await res.json()) as AnswerResult;
    return { output: answer, metadata };
  }
}
