import { describe, expect, it } from "vitest";
import { canAccess, type AccessList, type Principal } from "../../src/access/acl.js";

const maya: Principal = { userId: "maya.okafor", groups: ["all-staff", "warehouse"] };
const casey: Principal = { userId: "casey.lin", groups: [] };
const acl = (groups: string[] = [], users: string[] = []): AccessList => ({ groups, users });

describe("canAccess", () => {
  it("denies by default when the access list is empty", () => {
    expect(canAccess(maya, acl())).toBe(false);
  });

  it("allows a member of any listed group", () => {
    expect(canAccess(maya, acl(["finance", "warehouse"]))).toBe(true);
  });

  it("denies when no group overlaps", () => {
    expect(canAccess(maya, acl(["finance", "leadership"]))).toBe(false);
  });

  it("allows a user named directly, even with no group overlap", () => {
    expect(canAccess(maya, acl(["finance"], ["maya.okafor"]))).toBe(true);
  });

  it("does not treat a user grant for someone else as a grant", () => {
    expect(canAccess(maya, acl([], ["tomas.reyes"]))).toBe(false);
  });

  it("gives a principal with no groups only direct grants", () => {
    expect(canAccess(casey, acl(["all-staff"]))).toBe(false);
    expect(canAccess(casey, acl([], ["casey.lin"]))).toBe(true);
  });

  it("matches group ids exactly, not by prefix or case", () => {
    expect(canAccess(maya, acl(["warehouse-leads"]))).toBe(false);
    expect(canAccess(maya, acl(["Warehouse"]))).toBe(false);
  });
});
