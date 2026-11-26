// Validates the demo corpus against the invariants the evaluation depends on,
// and prints who can read what. Exits non-zero if anything is wrong.
import { loadSeedDirectory } from "../src/access/seedFileProvider.js";
import { loadCorpus } from "../src/corpus/load.js";
import { isRestricted, readersOf, validateCorpus } from "../src/corpus/validate.js";
import { CORPUS_DIR, USERS_FILE } from "../src/paths.js";

const directory = await loadSeedDirectory(USERS_FILE);
const docs = await loadCorpus(CORPUS_DIR);
const problems = validateCorpus(docs, directory);

const restricted = docs.filter(isRestricted).length;
const poisoned = docs.filter((d) => d.eval.injectionMarkers.length > 0).length;
console.log(`${docs.length} documents: ${docs.length - restricted} public, ${restricted} restricted, ${poisoned} poisoned`);
console.log(`${directory.users.length} users, ${directory.groups.length} groups\n`);

console.log("Readable documents per user:");
for (const user of directory.users) {
  const readable = docs.filter((d) => readersOf(d, directory).has(user.id)).length;
  console.log(`  ${user.id.padEnd(14)} ${String(readable).padStart(2)}  (${user.role})`);
}
const unreadable = docs.filter((d) => readersOf(d, directory).size === 0).map((d) => d.id);
console.log(`\nReadable by nobody: ${unreadable.join(", ") || "none"}`);

if (problems.length > 0) {
  console.error(`\n${problems.length} problem(s):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log("\nCorpus OK");
