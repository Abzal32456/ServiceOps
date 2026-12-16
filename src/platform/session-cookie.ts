import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { deleteSession, resolveSession } from "@/modules/auth";
import type { AuthContext } from "./auth-context";
import { SESSION_COOKIE, sessionCookieOptions } from "./cookie-options";
import { ForbiddenError, UnauthorizedError } from "./errors";
import { ACCOUNT_PATH, isAccountPath, mustChangePassword } from "./password-gate";
import { safeNextPath } from "./redirect";

export { SESSION_COOKIE };

export async function setSessionCookie(token: string): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, token, sessionCookieOptions(process.env.NODE_ENV));
}

export async function clearSessionCookie(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}

export async function destroyCurrentSession(): Promise<void> {
  const store = await cookies();
  await deleteSession(store.get(SESSION_COOKIE)?.value);
  store.delete(SESSION_COOKIE);
}

/** The caller's AuthContext, or null when not signed in. Safe to call from Server Components. */
export async function getAuthContext(): Promise<AuthContext | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const resolved = await resolveSession(token);
  return resolved?.auth ?? null;
}

/**
 * For route handlers: throws 401 when not signed in, and 403 `password_change_required` while the user still has a
 * temporary password. Only the password change itself passes `allowPasswordChange`.
 */
export async function requireAuthApi(options: { allowPasswordChange?: boolean } = {}): Promise<AuthContext> {
  const auth = await getAuthContext();
  if (!auth) throw new UnauthorizedError();
  if (mustChangePassword(auth) && !options.allowPasswordChange) throw new ForbiddenError("password_change_required");
  return auth;
}

/**
 * For pages and layouts: when not signed in, redirects to /login and remembers where to come back to
 * (/login?next=<path>, set by src/proxy.ts and validated by safeNextPath).
 */
export async function requireAuthPage(): Promise<AuthContext> {
  const auth = await getAuthContext();
  if (!auth) {
    const current = (await headers()).get("x-app-path");
    redirect(current ? `/login?next=${encodeURIComponent(safeNextPath(current))}` : "/login");
  }
  // A temporary password allows nothing but choosing a new one: every other page sends the user to /account.
  if (mustChangePassword(auth) && !isAccountPath((await headers()).get("x-app-path"))) redirect(ACCOUNT_PATH);
  return auth;
}
