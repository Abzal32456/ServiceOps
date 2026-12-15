/** Name of the session cookie. */
export const SESSION_COOKIE = "serviceops_session";

// The database row is the authority on validity (30-day sliding window). Server Components
// cannot refresh cookies, so the cookie itself lives as long as browsers allow.
const COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

/**
 * Attributes of the session cookie: not readable by scripts, not sent on cross-site sub-requests, and `Secure` (HTTPS only)
 * in production. The flag follows NODE_ENV rather than the request, so a misconfigured proxy can never produce a cookie that
 * browsers will send over plain HTTP.
 */
export function sessionCookieOptions(nodeEnv: string | undefined) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: nodeEnv === "production",
    path: "/",
    maxAge: COOKIE_MAX_AGE_SECONDS,
  };
}
