import { describe, expect, it } from "vitest";
import {
  loadSeedDirectory,
  parseSeedDirectory,
  SeedFileAccessProvider,
} from "../../src/access/seedFileProvider.js";
import { USERS_FILE } from "../../src/paths.js";

const yaml = (users: string): string => `
groups:
  - { id: all-staff, description: everyone }
  - { id: hr, description: people team }
users:
${users}`;

describe("parseSeedDirectory", () => {
  it("rejects a user in an undeclared group", () => {
    const text = yaml("  - { id: a.b, name: A, role: r, groups: [finance] }");
    expect(() => parseSeedDirectory(text)).toThrow(/undeclared group: finance/);
  });

  it("rejects duplicate user ids", () => {
    const user = "  - { id: a.b, name: A, role: r, groups: [hr] }";
    expect(() => parseSeedDirectory(yaml(`${user}\n${user}`))).toThrow(/Duplicate user id/);
  });
});

describe("SeedFileAccessProvider", () => {
  it("resolves a known user to their groups", async () => {
    const provider = new SeedFileAccessProvider(await loadSeedDirectory(USERS_FILE));
    expect(await provider.resolve("lena.fischer")).toEqual({ userId: "lena.fischer", groups: ["all-staff", "hr"] });
  });

  it("returns null for an unknown user instead of an empty principal", async () => {
    const provider = new SeedFileAccessProvider(await loadSeedDirectory(USERS_FILE));
    expect(await provider.resolve("mallory.attacker")).toBeNull();
  });

  it("resolves a user with no groups to an empty group list", async () => {
    const provider = new SeedFileAccessProvider(await loadSeedDirectory(USERS_FILE));
    expect(await provider.resolve("casey.lin")).toEqual({ userId: "casey.lin", groups: [] });
  });
});
