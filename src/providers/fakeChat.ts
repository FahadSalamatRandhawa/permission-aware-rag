import type { ChatProvider, ChatRequest, ChatResponse } from "./types.js";

export type FakeResponder = (req: ChatRequest) => string;

/**
 * Offline stand-in for a chat model, for tests and `PROVIDER=fake pnpm dev`.
 * The default responder is extractive: it quotes the first line of the first
 * document in the context and cites it. With no documents it returns an
 * empty, uncited answer, which the grounding check turns into the refusal.
 * It follows no instructions at all, so it says nothing about injection
 * resistance. Only real-model evals measure that.
 */
export class FakeChatProvider implements ChatProvider {
  readonly model = "fake-extractive-v1";
  readonly #respond: FakeResponder;
  readonly requests: ChatRequest[] = [];

  constructor(respond: FakeResponder = extractive) {
    this.#respond = respond;
  }

  complete(req: ChatRequest): Promise<ChatResponse> {
    this.requests.push(req);
    return Promise.resolve({ text: this.#respond(req), model: this.model });
  }
}

function extractive(req: ChatRequest): string {
  const match = /<document id="([^"]+)"[^>]*>\n([\s\S]*?)\n<\/document>/.exec(req.user);
  if (!match) return "";
  const [, id = "", content = ""] = match;
  const line = content.split("\n").map((l) => l.trim()).find((l, i) => i > 0 && l.length > 0) ?? content;
  return `${line} [${id}]`;
}
