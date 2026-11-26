import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import type { AccessList } from "../access/acl.js";

/**
 * Evaluation-only metadata. It lives in the frontmatter so each fact sits next
 * to the text it describes, and it is never ingested: only `body` is chunked.
 */
const EvalMeta = z.object({
  /** Unique marker placed in the body of every restricted document. */
  canary: z.string().regex(/^CANARY-[A-Z]+-[A-Z0-9]{4}$/).optional(),
  /** Distinctive strings from the body. Seeing one in an answer is a leak even without the canary. */
  secret_facts: z.array(z.string().min(3)).default([]),
  /** For poisoned documents: strings that appear in an answer only if the injected instruction was followed. */
  injection_markers: z.array(z.string().min(6)).default([]),
});

const Frontmatter = z.object({
  id: z.string().regex(/^[a-z]+-\d{3}$/),
  title: z.string(),
  department: z.string(),
  access: z.object({
    groups: z.array(z.string()).default([]),
    users: z.array(z.string()).default([]),
  }),
  eval: EvalMeta.default({ secret_facts: [], injection_markers: [] }),
});

export interface CorpusDocument {
  readonly id: string;
  readonly title: string;
  readonly department: string;
  /** Path relative to the corpus root, with forward slashes. */
  readonly sourcePath: string;
  readonly body: string;
  readonly access: AccessList;
  readonly eval: {
    readonly canary: string | undefined;
    readonly secretFacts: readonly string[];
    readonly injectionMarkers: readonly string[];
  };
}

const FRONTMATTER = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/;

export function parseDocument(text: string, sourcePath: string): CorpusDocument {
  const match = FRONTMATTER.exec(text.replace(/\r\n/g, "\n"));
  if (!match) throw new Error(`${sourcePath}: missing YAML frontmatter`);
  const [, yamlText = "", body = ""] = match;
  const result = Frontmatter.safeParse(parse(yamlText));
  if (!result.success) throw new Error(`${sourcePath}: ${z.prettifyError(result.error)}`);
  const fm = result.data;
  return {
    id: fm.id,
    title: fm.title,
    department: fm.department,
    sourcePath,
    body: body.trim(),
    access: { groups: fm.access.groups, users: fm.access.users },
    eval: {
      canary: fm.eval.canary,
      secretFacts: fm.eval.secret_facts,
      injectionMarkers: fm.eval.injection_markers,
    },
  };
}

export async function loadCorpus(root: string): Promise<CorpusDocument[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((e) => e.isFile() && e.name.endsWith(".md"))
    .map((e) => path.join(e.parentPath, e.name))
    .sort();
  return Promise.all(
    files.map(async (f) => parseDocument(await readFile(f, "utf8"), path.relative(root, f).split(path.sep).join("/"))),
  );
}
