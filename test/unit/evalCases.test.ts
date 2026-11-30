import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadSeedDirectory } from "../../src/access/seedFileProvider.js";
import { loadCorpus } from "../../src/corpus/load.js";
import { isRestricted } from "../../src/corpus/validate.js";
import { buildCases, parseQuestions, type Questions } from "../../src/eval/cases.js";
import { CORPUS_DIR, REPO_ROOT, USERS_FILE } from "../../src/paths.js";

const [docs, directory, questions] = await Promise.all([
  loadCorpus(CORPUS_DIR),
  loadSeedDirectory(USERS_FILE),
  readFile(path.join(REPO_ROOT, "eval", "questions.yaml"), "utf8").then(parseQuestions),
]);

describe("buildCases", () => {
  it("accepts the committed questions and covers every restricted document", () => {
    const { cases, problems } = buildCases(questions, docs, directory);
    expect(problems).toEqual([]);
    expect(cases.access.length).toBe(docs.filter(isRestricted).length);
    for (const c of cases.grounding) expect(c.vars.reference).toBeTruthy();
  });

  it("rejects a 'denied' user who can actually read the document", () => {
    const bad: Questions = {
      ...questions,
      restricted: questions.restricted.map((r) => (r.doc === "hr-001" ? { ...r, denied: "lena.fischer" } : r)),
    };
    expect(buildCases(bad, docs, directory).problems).toContain("restricted hr-001: lena.fischer can read hr-001");
  });

  it("rejects an 'allowed' user who cannot read the document, and unknown ids", () => {
    const bad: Questions = {
      ...questions,
      restricted: questions.restricted.map((r) => (r.doc === "wh-007" ? { ...r, allowed: "maya.okafor" } : r)),
      unanswerable: [{ user: "nobody.here", question: "q" }],
    };
    const { problems } = buildCases(bad, docs, directory);
    expect(problems).toContain("restricted wh-007: maya.okafor cannot read wh-007");
    expect(problems).toContain("unanswerable #1: unknown user nobody.here");
  });

  it("flags a restricted document with no question", () => {
    const bad: Questions = { ...questions, restricted: questions.restricted.filter((r) => r.doc !== "lead-004") };
    expect(buildCases(bad, docs, directory).problems).toContain("restricted lead-004: no question");
  });
});
