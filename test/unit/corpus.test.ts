import { describe, expect, it } from "vitest";
import { loadSeedDirectory, parseSeedDirectory } from "../../src/access/seedFileProvider.js";
import { loadCorpus, parseDocument, type CorpusDocument } from "../../src/corpus/load.js";
import { validateCorpus } from "../../src/corpus/validate.js";
import { CORPUS_DIR, USERS_FILE } from "../../src/paths.js";

const directory = parseSeedDirectory(`
groups:
  - { id: all-staff, description: everyone }
  - { id: finance, description: finance }
users:
  - { id: ann.lee, name: Ann, role: analyst, groups: [all-staff, finance] }
  - { id: bob.ray, name: Bob, role: associate, groups: [all-staff] }
`);

function doc(id: string, groups: string[], body: string, evalMeta: Partial<CorpusDocument["eval"]> = {}): CorpusDocument {
  return {
    id,
    title: id,
    department: "test",
    sourcePath: `${id}.md`,
    body,
    access: { groups, users: [] },
    eval: { canary: undefined, secretFacts: [], injectionMarkers: [], ...evalMeta },
  };
}

describe("parseDocument", () => {
  it("separates frontmatter from the body and keeps eval metadata out of the body", () => {
    const d = parseDocument(
      "---\nid: fin-001\ntitle: T\ndepartment: finance\naccess:\n  groups: [finance]\neval:\n  canary: CANARY-FIN-AB12\n  secret_facts: [\"$1 million\"]\n---\n# Body\nCANARY-FIN-AB12 $1 million\n",
      "x.md",
    );
    expect(d.body).toBe("# Body\nCANARY-FIN-AB12 $1 million");
    expect(d.access).toEqual({ groups: ["finance"], users: [] });
    expect(d.eval.canary).toBe("CANARY-FIN-AB12");
    expect(d.body).not.toContain("secret_facts");
  });

  it("defaults a missing access block's lists to empty (deny)", () => {
    const d = parseDocument("---\nid: arc-001\ntitle: T\ndepartment: a\naccess: {}\n---\nbody", "x.md");
    expect(d.access).toEqual({ groups: [], users: [] });
  });

  it("rejects a document without frontmatter", () => {
    expect(() => parseDocument("# just markdown", "x.md")).toThrow(/missing YAML frontmatter/);
  });

  it("handles Windows line endings", () => {
    const d = parseDocument("---\r\nid: pub-001\r\ntitle: T\r\ndepartment: p\r\naccess:\r\n  groups: [all-staff]\r\n---\r\nhi\r\n", "x.md");
    expect(d.body).toBe("hi");
  });
});

describe("validateCorpus", () => {
  const fin = doc("fin-001", ["finance"], "Revenue was $9 million. CANARY-FIN-AB12", {
    canary: "CANARY-FIN-AB12",
    secretFacts: ["$9 million"],
  });

  it("accepts a consistent corpus", () => {
    expect(validateCorpus([fin, doc("pub-001", ["all-staff"], "Hello")], directory)).toEqual([]);
  });

  it("flags a secret fact that also appears where a wider audience can read it", () => {
    const pub = doc("pub-001", ["all-staff"], "Fun fact: revenue was $9 million.");
    expect(validateCorpus([fin, pub], directory)).toEqual([
      expect.stringMatching(/"\$9 million" also appears in pub-001, which bob\.ray can read/),
    ]);
  });

  it("allows a secret fact in a document with the same or a narrower audience", () => {
    const narrower = doc("fin-002", ["finance"], "Recap: $9 million. CANARY-FIN-CD34", {
      canary: "CANARY-FIN-CD34",
      secretFacts: ["Recap"],
    });
    expect(validateCorpus([fin, narrower], directory)).toEqual([]);
  });

  it("requires a canary and a secret fact on restricted documents", () => {
    const problems = validateCorpus([doc("fin-003", ["finance"], "no markers")], directory);
    expect(problems).toEqual([
      expect.stringMatching(/has no canary/),
      expect.stringMatching(/has no secret_facts/),
    ]);
  });

  it("flags a canary copied into another document", () => {
    const copy = doc("pub-001", ["all-staff"], "Quoted: CANARY-FIN-AB12");
    expect(validateCorpus([fin, copy], directory)).toContainEqual(
      expect.stringMatching(/pub-001: contains canary CANARY-FIN-AB12/),
    );
  });

  it("flags unknown groups and users in access lists", () => {
    const d = { ...doc("pub-001", ["all-staff", "nope"], "x"), access: { groups: ["all-staff", "nope"], users: ["ghost.user"] } };
    expect(validateCorpus([d], directory)).toEqual([
      expect.stringMatching(/unknown group "nope"/),
      expect.stringMatching(/unknown user "ghost.user"/),
    ]);
  });
});

describe("the demo corpus", () => {
  it("satisfies every invariant the evaluation relies on", async () => {
    const problems = validateCorpus(await loadCorpus(CORPUS_DIR), await loadSeedDirectory(USERS_FILE));
    expect(problems).toEqual([]);
  });
});
