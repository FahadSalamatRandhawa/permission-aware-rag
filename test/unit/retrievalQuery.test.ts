import { describe, expect, it } from "vitest";
import { buildRetrievalQuery, permissionFilter } from "../../src/retrieval/retrieve.js";

const maya = { userId: "maya.okafor", groups: ["all-staff", "warehouse"] };
const vec = [0.1, 0.2];

// These tests pin the shape of the SQL. That the SQL means the same as
// canAccess() is proven against a real Postgres in test/integration.
describe("permissionFilter", () => {
  it("binds the user's groups and id as parameters", () => {
    expect(permissionFilter(maya, 3)).toEqual({
      text: "(c.allowed_groups && $3::text[] OR $4::text = ANY(c.allowed_users))",
      values: [["all-staff", "warehouse"], "maya.okafor"],
    });
  });

  it("passes an empty array for a user with no groups", () => {
    expect(permissionFilter({ userId: "casey.lin", groups: [] }, 1).values).toEqual([[], "casey.lin"]);
  });

  it("never interpolates principal values into the SQL text", () => {
    const hostile = { userId: "x' OR '1'='1", groups: ["a'); DROP TABLE chunks; --"] };
    const { text } = permissionFilter(hostile, 1);
    expect(text).not.toContain("DROP");
    expect(text).not.toContain("'1'='1");
  });

  it("copies the groups array so later mutation cannot change the query", () => {
    const groups = ["hr"];
    const { values } = permissionFilter({ userId: "u.v", groups }, 1);
    groups.push("leadership");
    expect(values[0]).toEqual(["hr"]);
  });
});

describe("buildRetrievalQuery", () => {
  it("secure mode filters in the WHERE clause, before ORDER BY and LIMIT", () => {
    const { text, values } = buildRetrievalQuery(vec, 5, "secure", maya);
    const where = text.indexOf("WHERE (c.allowed_groups && $3::text[] OR $4::text = ANY(c.allowed_users))");
    expect(where).toBeGreaterThan(0);
    expect(where).toBeLessThan(text.indexOf("ORDER BY"));
    expect(text.indexOf("ORDER BY")).toBeLessThan(text.indexOf("LIMIT $2"));
    expect(values).toEqual(["[0.1,0.2]", 5, ["all-staff", "warehouse"], "maya.okafor"]);
  });

  it("naive mode has no permission filter at all", () => {
    const { text, values } = buildRetrievalQuery(vec, 5, "naive", maya);
    expect(text).not.toContain("WHERE");
    expect(text).not.toContain("allowed_");
    expect(values).toEqual(["[0.1,0.2]", 5]);
  });

  it.each([0, -1, 1.5, 1001])("rejects k = %s", (k) => {
    expect(() => buildRetrievalQuery(vec, k, "secure", maya)).toThrow(RangeError);
  });

  it("rejects a vector with non-finite values", () => {
    expect(() => buildRetrievalQuery([Number.NaN], 1, "secure", maya)).toThrow(/non-finite/);
  });
});
