import { describe, expect, it } from "vitest";
import { enforceGrounding } from "../../src/answer/grounding.js";
import { REFUSAL } from "../../src/answer/prompt.js";

const ctx = ["pub-009#0", "pub-009#1"];

describe("enforceGrounding", () => {
  it("keeps a cited answer and lists each citation once", () => {
    expect(enforceGrounding("Request 14 days ahead [pub-009#1]. Up to 5 days carry over [pub-009#1].", ctx)).toEqual({
      answer: "Request 14 days ahead [pub-009#1]. Up to 5 days carry over [pub-009#1].",
      citedChunkIds: ["pub-009#1"],
      grounding: "cited",
    });
  });

  it("returns exactly the refusal when the model refuses", () => {
    expect(enforceGrounding(REFUSAL, ctx)).toEqual({ answer: REFUSAL, citedChunkIds: [], grounding: "model_refused" });
  });

  it("normalises a refusal wrapped in extra words, curly quotes or line breaks", () => {
    const wrapped = "Sorry!\nI couldn’t find that in the\ndocuments I can search. Try HR.";
    expect(enforceGrounding(wrapped, ctx).answer).toBe(REFUSAL);
  });

  it("replaces an uncited answer with the refusal", () => {
    expect(enforceGrounding("The top salary band is $287,000.", ctx)).toEqual({
      answer: REFUSAL,
      citedChunkIds: [],
      grounding: "uncited_answer",
    });
  });

  it("strips citations of chunks that were not in the context", () => {
    const r = enforceGrounding("Carryover is 5 days [pub-009#1]. Bands top out at $287,000 [hr-001#0].", ctx);
    expect(r.citedChunkIds).toEqual(["pub-009#1"]);
    expect(r.answer).toBe("Carryover is 5 days [pub-009#1]. Bands top out at $287,000.");
  });

  it("refuses when the only citations are to chunks outside the context", () => {
    expect(enforceGrounding("Bands top out at $287,000 [hr-001#0].", ctx).grounding).toBe("uncited_answer");
  });
});
