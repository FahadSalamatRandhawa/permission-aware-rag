/** Who is asking. Resolved per request by an AccessProvider; never taken from the client. */
export interface Principal {
  readonly userId: string;
  readonly groups: readonly string[];
}

/** Who may read a document (and every chunk cut from it). Empty lists mean nobody. */
export interface AccessList {
  readonly groups: readonly string[];
  readonly users: readonly string[];
}

/**
 * Reference semantics for an access check: allowed if the principal is named
 * directly or shares at least one group. Deny by default. The SQL filter in
 * retrieval must agree with this function; tests compare the two.
 */
export function canAccess(principal: Principal, acl: AccessList): boolean {
  if (acl.users.includes(principal.userId)) return true;
  return principal.groups.some((g) => acl.groups.includes(g));
}
