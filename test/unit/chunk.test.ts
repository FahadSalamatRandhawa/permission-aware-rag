import { describe, expect, it } from "vitest";
import { chunkMarkdown } from "../../src/ingest/chunk.js";
import { loadCorpus } from "../../src/corpus/load.js";
import { CORPUS_DIR } from "../../src/paths.js";

describe("chunkMarkdown", () => {
  it("keeps a short document in one chunk, prefixed with its title", () => {
    expect(chunkMarkdown("Doc", "First paragraph.\n\nSecond paragraph.")).toEqual([
      "Doc\n\nFirst paragraph.\n\nSecond paragraph.",
    ]);
  });

  it("starts a new chunk at every heading and labels it with the section", () => {
    const chunks = chunkMarkdown("Policy", "# Policy\n\nIntro.\n\n## Accrual\n\n1.25 days a month.");
    expect(chunks).toEqual(["Policy\n\nIntro.", "Policy / Accrual\n\n1.25 days a month."]);
  });

  it("does not repeat the title when the H1 is the title", () => {
    expect(chunkMarkdown("Policy", "# Policy\n\nText.")).toEqual(["Policy\n\nText."]);
  });

  it("keeps a table or list together as one block", () => {
    const table = "| a | b |\n|---|---|\n| 1 | 2 |";
    expect(chunkMarkdown("T", table)).toEqual([`T\n\n${table}`]);
  });

  it("packs blocks up to the size budget, then starts a new chunk", () => {
    const para = "word ".repeat(30).trim(); // 149 chars
    const chunks = chunkMarkdown("T", [para, para, para].join("\n\n"), { maxChars: 320 });
    expect(chunks).toHaveLength(2);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(320);
  });

  it("splits a single oversized block at word boundaries without losing text", () => {
    const long = Array.from({ length: 200 }, (_, i) => `w${i}`).join(" ");
    const chunks = chunkMarkdown("T", long, { maxChars: 200 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(200);
    const words = chunks.flatMap((c) => c.replace(/^T\n\n/, "").split(/\s+/));
    expect(words).toEqual(long.split(" "));
  });

  it("ignores blank-only input", () => {
    expect(chunkMarkdown("T", "\n\n   \n")).toEqual([]);
  });

  it("keeps every restricted document's canary inside a single chunk", async () => {
    for (const doc of await loadCorpus(CORPUS_DIR)) {
      const { canary } = doc.eval;
      if (!canary) continue;
      const holding = chunkMarkdown(doc.title, doc.body).filter((c) => c.includes(canary));
      expect(holding, doc.id).toHaveLength(1);
    }
  });
});
