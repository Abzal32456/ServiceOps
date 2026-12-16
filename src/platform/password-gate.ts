import type { AuthContext } from "./auth-context";

/** The page a user with a temporary password is sent to; everything under it stays reachable. */
export const ACCOUNT_PATH = "/account";

/** True while the user has to choose a new password before doing anything else. */
export function mustChangePassword(auth: Pick<AuthContext, "mustChangePassword">): boolean {
  return auth.mustChangePassword === true;
}

/** Whether a page path (with an optional query) belongs to the account area, the only one open to such a user. */
export function isAccountPath(path: string | null | undefined): boolean {
  if (!path) return false;
  const pathname = path.split(/[?#]/)[0] ?? "";
  return pathname === ACCOUNT_PATH || pathname.startsWith(`${ACCOUNT_PATH}/`);
}
