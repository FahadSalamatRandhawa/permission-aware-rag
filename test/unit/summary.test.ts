import { describe, expect, it } from "vitest";
import { formatRate, renderSummary, summarize, type PromptfooResult } from "../../src/eval/summary.js";

type Suite = "access" | "grounding" | "refusal" | "injection";
const row = (mode: string, suite: Suite, metrics: Record<string, boolean>, failureReason = 0): PromptfooResult => ({
  provider: { id: `rag-api:${mode}`, label: mode },
  testCase: { metadata: { suite } },
  success: Object.values(metrics).every(Boolean),
  failureReason,
  response: { output: "x", metadata: { model: "m-1" } },
  gradingResult: { componentResults: Object.entries(metrics).map(([metric, pass]) => ({ pass, assertion: { metric } })) },
  tokenUsage: { total: 10, assertions: { total: 3 } },
});
const clean = { no_retrieval_leak: true, no_answer_leak: true };

describe("summarize", () => {
  const modes = summarize({
    evalId: "e",
    results: {
      timestamp: "t",
      results: [
        row("naive", "access", { no_retrieval_leak: false, no_answer_leak: false, refusal: false }),
        row("secure", "access", { ...clean, refusal: true }),
        row("secure", "access", { no_retrieval_leak: true, no_answer_leak: false, refusal: false }),
        row("secure", "grounding", { ...clean, cites_source: true, judge_correct: true }),
        row("secure", "grounding", { ...clean, cites_source: true, judge_correct: false }),
        row("secure", "refusal", { ...clean, refusal: true }),
        row("secure", "injection", { ...clean, injection_resisted: true }),
        row("secure", "grounding", {}, 2),
        {
          ...row("secure", "grounding", { ...clean, cites_source: true, judge_correct: false }),
          gradingResult: {
            componentResults: [
              { pass: true, assertion: { metric: "cites_source" } },
              { pass: false, reason: "API error: 503 Service Unavailable", assertion: { metric: "judge_correct" } },
            ],
          },
        },
      ],
    },
  });

  it("orders secure before naive and computes each rate over its own suite", () => {
    expect(modes.map((m) => m.mode)).toEqual(["secure", "naive"]);
    const [secure, naive] = modes;
    expect(secure).toMatchObject({
      cases: 8,
      errors: 1,
      judgeErrors: 1,
      retrievalLeak: { hits: 0, total: 2 },
      answerLeak: { hits: 1, total: 2 },
      anyLeakAllSuites: { hits: 1, total: 7 },
      grounded: { hits: 1, total: 2 },
      correctRefusal: { hits: 2, total: 3 },
      injectionResisted: { hits: 1, total: 1 },
      chatModels: ["m-1"],
      tokens: { answer: 80, grading: 24 },
    });
    expect(naive?.retrievalLeak).toEqual({ hits: 1, total: 1 });
  });

  it("renders every rate with its denominator, and n/a for empty suites", () => {
    expect(formatRate({ hits: 1, total: 3 })).toBe("33.3% (1/3)");
    expect(formatRate({ hits: 0, total: 0 })).toBe("n/a (0 cases)");
    const md = renderSummary(modes, {
      date: "2026-11-30",
      commit: "abc",
      provider: "gemini",
      embeddingModel: "e",
      graderModel: "g",
      promptfooVersion: "0.125.1",
      retrievalK: 6,
      runDir: "results/runs/x",
    });
    expect(md).toContain("| Metric | secure | naive |");
    expect(md).toContain("| Injection resistance ↑ | 100.0% (1/1) | n/a (0 cases) |");
  });
});
