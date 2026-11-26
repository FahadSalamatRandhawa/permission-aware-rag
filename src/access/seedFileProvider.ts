import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import { z } from "zod";
import type { Principal } from "./acl.js";
import type { AccessProvider } from "./provider.js";

const SeedUser = z.object({
  id: z.string().regex(/^[a-z]+\.[a-z]+$/),
  name: z.string(),
  role: z.string(),
  groups: z.array(z.string()),
});

const SeedFile = z.object({
  groups: z.array(z.object({ id: z.string(), description: z.string() })),
  users: z.array(SeedUser),
});

export type SeedUser = z.infer<typeof SeedUser>;
export type SeedDirectory = z.infer<typeof SeedFile>;

export function parseSeedDirectory(yamlText: string): SeedDirectory {
  const dir = SeedFile.parse(parse(yamlText));
  const groupIds = new Set(dir.groups.map((g) => g.id));
  const seen = new Set<string>();
  for (const u of dir.users) {
    if (seen.has(u.id)) throw new Error(`Duplicate user id: ${u.id}`);
    seen.add(u.id);
    for (const g of u.groups) {
      if (!groupIds.has(g)) throw new Error(`User ${u.id} is in undeclared group: ${g}`);
    }
  }
  return dir;
}

export async function loadSeedDirectory(file: string): Promise<SeedDirectory> {
  return parseSeedDirectory(await readFile(file, "utf8"));
}

export class SeedFileAccessProvider implements AccessProvider {
  readonly #users: ReadonlyMap<string, Principal>;

  constructor(directory: SeedDirectory) {
    this.#users = new Map(directory.users.map((u) => [u.id, { userId: u.id, groups: [...u.groups] }]));
  }

  resolve(userId: string): Promise<Principal | null> {
    return Promise.resolve(this.#users.get(userId) ?? null);
  }
}
