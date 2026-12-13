import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { deleteSession, resolveSession } from "@/modules/auth";
import type { AuthContext } from "./auth-context";
import { UnauthorizedError } from "./errors";
import { safeNextPath } from "./redirect";

export const SESSION_COOKIE = "serviceops_session";

// The database row is the authority on validity (30-day sliding window). Server Components
// cannot refresh cookies, so the cookie itself lives as long as browsers allow.
const COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

export async function setSessionCookie(token: string): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: COOKIE_MAX_AGE_SECONDS,
  });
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

/** For route handlers: throws 401 when not signed in. */
export async function requireAuthApi(): Promise<AuthContext> {
  const auth = await getAuthContext();
  if (!auth) throw new UnauthorizedError();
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
  return auth;
}
