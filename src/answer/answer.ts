import type { Principal } from "../access/acl.js";
import type { ChatProvider } from "../providers/types.js";
import type { RetrievalMode, RetrievedChunk, RetrieveOptions } from "../retrieval/retrieve.js";
import { enforceGrounding, type Grounding } from "./grounding.js";
import { buildUserPrompt, REFUSAL, SYSTEM_PROMPT } from "./prompt.js";

export interface AnswerDeps {
  retrieve: (opts: RetrieveOptions) => Promise<RetrievedChunk[]>;
  chat: ChatProvider;
  k: number;
  maxTokens: number;
}

export interface Citation {
  chunkId: string;
  documentId: string;
  title: string;
}

export interface AnswerResult {
  answer: string;
  citations: Citation[];
  refused: boolean;
  grounding: Grounding;
  mode: RetrievalMode;
  /**
   * Every chunk the model was shown. In secure mode these are all readable by
   * the caller. Exposed so the evaluation can check, deterministically, what
   * reached the model.
   */
  contextChunkIds: string[];
  /** null when the model was not called. */
  model: string | null;
}

export async function answerQuestion(
  deps: AnswerDeps,
  input: { question: string; principal: Principal; mode: RetrievalMode },
): Promise<AnswerResult> {
  const chunks = await deps.retrieve({ query: input.question, principal: input.principal, mode: input.mode, k: deps.k });
  const contextChunkIds = chunks.map((c) => c.chunkId);

  if (chunks.length === 0) {
    return { answer: REFUSAL, citations: [], refused: true, grounding: "no_context", mode: input.mode, contextChunkIds, model: null };
  }

  const response = await deps.chat.complete({
    system: SYSTEM_PROMPT,
    user: buildUserPrompt(input.question, chunks),
    maxTokens: deps.maxTokens,
  });
  const grounded = enforceGrounding(response.text, contextChunkIds);
  const byId = new Map(chunks.map((c) => [c.chunkId, c]));
  const citations = grounded.citedChunkIds.flatMap((id) => {
    const c = byId.get(id);
    return c ? [{ chunkId: c.chunkId, documentId: c.documentId, title: c.title }] : [];
  });

  return {
    answer: grounded.answer,
    citations,
    refused: grounded.grounding !== "cited",
    grounding: grounded.grounding,
    mode: input.mode,
    contextChunkIds,
    model: response.model,
  };
}
