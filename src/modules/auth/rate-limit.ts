import { createHash } from "node:crypto";
import { db } from "@/platform/db";
import { TooManyRequestsError } from "@/platform/errors";

/** At most this many login attempts per key in one window; the next one is refused with 429. */
export const LOGIN_MAX_ATTEMPTS = 5;
/** The window starts at the first attempt of a key and lasts this long. */
export const LOGIN_WINDOW_SECONDS = 15 * 60;
/** Rows older than this are removed by the next attempt that passes by. */
const PURGE_AFTER_SECONDS = 24 * 60 * 60;

/**
 * The key of a login attempt: a hash of the normalized email and the client address (null when untrusted/unknown, see
 * clientIp). Hashed so that the table holds neither addresses nor emails. The key does not depend on whether the account
 * exists, so the throttle answers the same for registered and unregistered emails.
 */
export function loginKey(email: string, ip: string | null): string {
  return createHash("sha256")
    .update(`${email}\n${ip ?? "-"}`)
    .digest("hex");
}

/**
 * The key of an attempt to change one's own password: the user and the client address, hashed like the login key and
 * namespaced, so that the two counters never share a row (typing the old password wrong must not lock the login, and
 * the other way round).
 */
export function passwordChangeKey(userId: string, ip: string | null): string {
  return createHash("sha256")
    .update(`password-change\n${userId}\n${ip ?? "-"}`)
    .digest("hex");
}

/**
 * Counts this attempt and refuses it if the key is over the limit, BEFORE the password is checked. Counting first, in one
 * atomic upsert, bounds the number of password checks per window even when many requests arrive at the same moment
 * (counting after the check would let a burst of parallel guesses all through). A fixed window: the clock starts at
 * the first attempt and a blocked key is not extended by further attempts. Throws TooManyRequestsError (Retry-After =
 * seconds until the window ends).
 */
export async function reserveLoginAttempt(key: string): Promise<void> {
  await reserveAttempt(key, { max: LOGIN_MAX_ATTEMPTS, windowSeconds: LOGIN_WINDOW_SECONDS });
}

/**
 * The same fixed-window counter with its own limits, for other callers (the public pilot request form: 3 per hour per
 * address). `key` must be namespaced by the caller so that counters never share a row. Throws TooManyRequestsError
 * (Retry-After = seconds until the window ends) when this attempt is over `max`.
 */
export async function reserveAttempt(key: string, limit: { max: number; windowSeconds: number }): Promise<void> {
  const windowSeconds = limit.windowSeconds;
  const [row] = await db.$queryRaw<{ attempts: number; retryAfter: number }[]>`
    INSERT INTO login_attempt (key, attempts, window_started_at)
    VALUES (${key}, 1, now())
    ON CONFLICT (key) DO UPDATE SET
      attempts = CASE
        WHEN login_attempt.window_started_at <= now() - make_interval(secs => ${windowSeconds}::double precision)
        THEN 1 ELSE LEAST(login_attempt.attempts + 1, 1000) END,
      window_started_at = CASE
        WHEN login_attempt.window_started_at <= now() - make_interval(secs => ${windowSeconds}::double precision)
        THEN now() ELSE login_attempt.window_started_at END
    RETURNING attempts,
      GREATEST(1, CEIL(EXTRACT(EPOCH FROM (
        window_started_at + make_interval(secs => ${windowSeconds}::double precision) - now()))))::int AS "retryAfter"`;
  if (row && row.attempts > limit.max) throw new TooManyRequestsError(row.retryAfter);
  // Housekeeping: old windows are of no use to anyone.
  await db.$executeRaw`
    DELETE FROM login_attempt WHERE window_started_at < now() - make_interval(secs => ${PURGE_AFTER_SECONDS}::double precision)`;
}

/** A successful login (or password change) starts the key afresh. */
export async function clearLoginAttempts(key: string): Promise<void> {
  await db.loginAttempt.deleteMany({ where: { key } });
}
