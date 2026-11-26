import type { Principal } from "./acl.js";

/**
 * The single source of truth for "who is this user and what groups are they in".
 *
 * The seed-file implementation reads data/users.yaml. A production
 * implementation would resolve the caller from a verified token instead (for
 * example Microsoft Graph `/me/transitiveMemberOf` with the user's delegated
 * token), so group membership is never something the client can assert.
 */
export interface AccessProvider {
  /** Returns null for an unknown user. Callers must treat null as "no access". */
  resolve(userId: string): Promise<Principal | null>;
}
