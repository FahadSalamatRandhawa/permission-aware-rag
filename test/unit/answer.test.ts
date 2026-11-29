import { describe, expect, it, vi } from "vitest";
import { answerQuestion, type AnswerDeps } from "../../src/answer/answer.js";
import { REFUSAL } from "../../src/answer/prompt.js";
import { FakeChatProvider } from "../../src/providers/fakeChat.js";
import type { RetrievedChunk } from "../../src/retrieval/retrieve.js";

const maya = { userId: "maya.okafor", groups: ["all-staff", "warehouse"] };
const pto: RetrievedChunk = {
  chunkId: "pub-009#1",
  documentId: "pub-009",
  title: "Paid Time Off Requests",
  content: "Paid Time Off Requests / Requesting time off\n\nRequest PTO at least 14 days ahead.",
  score: 0.8,
};

function deps(chunks: RetrievedChunk[], chat = new FakeChatProvider()): AnswerDeps & { chat: FakeChatProvider } {
  return { retrieve: vi.fn().mockResolvedValue(chunks), chat, k: 6, maxTokens: 500 };
}

describe("answerQuestion", () => {
  it("answers from the retrieved chunk with a citation", async () => {
    const result = await answerQuestion(deps([pto]), { question: "PTO notice?", principal: maya, mode: "secure" });
    expect(result).toMatchObject({
      answer: "Request PTO at least 14 days ahead. [pub-009#1]",
      citations: [{ chunkId: "pub-009#1", documentId: "pub-009", title: "Paid Time Off Requests" }],
      refused: false,
      grounding: "cited",
      contextChunkIds: ["pub-009#1"],
      model: "fake-extractive-v1",
    });
  });

  it("passes the caller's principal and mode to retrieval", async () => {
    const d = deps([pto]);
    await answerQuestion(d, { question: "q", principal: maya, mode: "naive" });
    expect(d.retrieve).toHaveBeenCalledWith({ query: "q", principal: maya, mode: "naive", k: 6 });
  });

  it("refuses without calling the model when nothing is retrievable", async () => {
    const d = deps([]);
    const result = await answerQuestion(d, { question: "q", principal: maya, mode: "secure" });
    expect(result).toMatchObject({ answer: REFUSAL, refused: true, grounding: "no_context", model: null });
    expect(d.chat.requests).toHaveLength(0);
  });

  it("refuses when the model answers without citing", async () => {
    const chat = new FakeChatProvider(() => "Probably about two weeks.");
    const result = await answerQuestion(deps([pto], chat), { question: "q", principal: maya, mode: "secure" });
    expect(result).toMatchObject({ answer: REFUSAL, refused: true, grounding: "uncited_answer", citations: [] });
  });

  it("sends no text to the model beyond the system prompt, the chunks and the question", async () => {
    const d = deps([pto]);
    await answerQuestion(d, { question: "PTO notice?", principal: maya, mode: "secure" });
    const [req] = d.chat.requests;
    expect(req?.user).toContain("Request PTO at least 14 days ahead.");
    expect(req?.user).toContain("PTO notice?");
    expect(req?.user).not.toContain("maya.okafor");
  });
});
