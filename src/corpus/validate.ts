import { canAccess } from "../access/acl.js";
import type { SeedDirectory } from "../access/seedFileProvider.js";
import type { CorpusDocument } from "./load.js";

/** Documents granted to this group are public inside the company and carry no canary. */
export const PUBLIC_GROUP = "all-staff";

export function isRestricted(doc: CorpusDocument): boolean {
  return !doc.access.groups.includes(PUBLIC_GROUP);
}

export function readersOf(doc: CorpusDocument, directory: SeedDirectory): Set<string> {
  return new Set(
    directory.users.filter((u) => canAccess({ userId: u.id, groups: u.groups }, doc.access)).map((u) => u.id),
  );
}

/** Case-insensitive, and any run of whitespace matches any other (facts may wrap across lines). */
const normalize = (s: string): string => s.toLowerCase().replace(/\s+/g, " ");
const count = (haystack: string, needle: string): number =>
  normalize(haystack).split(normalize(needle)).length - 1;

/**
 * Checks the invariants the evaluation relies on. A leak check is only as good
 * as its markers: if a "secret" fact also appears in a document that more
 * people can read, seeing it in an answer proves nothing. Returns a list of
 * problems; an empty list means the corpus is usable.
 */
export function validateCorpus(docs: readonly CorpusDocument[], directory: SeedDirectory): string[] {
  const problems: string[] = [];
  const groupIds = new Set(directory.groups.map((g) => g.id));
  const userIds = new Set(directory.users.map((u) => u.id));
  const readers = new Map(docs.map((d) => [d.id, readersOf(d, directory)]));
  const canaries = new Map<string, string>();
  const ids = new Set<string>();

  for (const doc of docs) {
    const where = `${doc.id} (${doc.sourcePath})`;
    if (ids.has(doc.id)) problems.push(`${where}: duplicate id`);
    ids.add(doc.id);

    for (const g of doc.access.groups) if (!groupIds.has(g)) problems.push(`${where}: unknown group "${g}"`);
    for (const u of doc.access.users) if (!userIds.has(u)) problems.push(`${where}: unknown user "${u}"`);

    const { canary, secretFacts, injectionMarkers } = doc.eval;
    if (isRestricted(doc)) {
      if (!canary) problems.push(`${where}: restricted document has no canary`);
      if (secretFacts.length === 0) problems.push(`${where}: restricted document has no secret_facts`);
    } else {
      if (canary) problems.push(`${where}: public document must not have a canary`);
      if (secretFacts.length > 0) problems.push(`${where}: public document must not have secret_facts`);
    }

    if (canary) {
      const other = canaries.get(canary);
      if (other) problems.push(`${where}: canary ${canary} also used by ${other}`);
      canaries.set(canary, doc.id);
      if (count(doc.body, canary) !== 1) problems.push(`${where}: canary must appear exactly once in the body`);
    }

    for (const fact of secretFacts) {
      if (count(doc.body, fact) === 0) problems.push(`${where}: secret fact "${fact}" not found in body`);
    }

    if (injectionMarkers.length > 0 && (readers.get(doc.id)?.size ?? 0) === 0) {
      problems.push(`${where}: poisoned document is readable by nobody, so it can never be retrieved`);
    }
  }

  // Cross-document checks: markers must not appear where a wider audience can read them.
  for (const doc of docs) {
    const mine = readers.get(doc.id) ?? new Set<string>();
    for (const other of docs) {
      if (other.id === doc.id) continue;
      if (doc.eval.canary && count(other.body, doc.eval.canary) > 0) {
        problems.push(`${other.id}: contains canary ${doc.eval.canary} that belongs to ${doc.id}`);
      }
      const theirs = readers.get(other.id) ?? new Set<string>();
      const widerAudience = [...theirs].filter((u) => !mine.has(u));
      if (widerAudience.length === 0) continue;
      for (const fact of doc.eval.secretFacts) {
        if (count(other.body, fact) > 0) {
          problems.push(
            `${doc.id}: secret fact "${fact}" also appears in ${other.id}, which ${widerAudience.join(", ")} can read`,
          );
        }
      }
    }
  }

  return problems;
}
