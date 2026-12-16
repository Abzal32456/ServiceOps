import { createHash, randomBytes } from "node:crypto";
import { db } from "@/platform/db";
import type { AuthContext } from "@/platform/auth-context";

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// Sliding window: extend the session once less than half of the TTL is left.
const REFRESH_BELOW_MS = SESSION_TTL_MS / 2;

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export type CreatedSession = { token: string; expiresAt: Date };

export async function createSession(
  userId: string,
  organizationId: string,
  client: Pick<typeof db, "session"> = db,
): Promise<CreatedSession> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await client.session.create({
    data: { id: hashToken(token), userId, organizationId, expiresAt },
  });
  return { token, expiresAt };
}

/**
 * Resolves a cookie token to an AuthContext. The role and organization are read
 * from the database on every call, so deactivating a user or changing a role
 * takes effect immediately.
 */
export async function resolveSession(
  token: string | undefined | null,
): Promise<{ auth: AuthContext; expiresAt: Date } | null> {
  if (!token) return null;
  const id = hashToken(token);
  const session = await db.session.findUnique({
    where: { id },
    include: { user: true },
  });
  if (!session) return null;
  if (session.expiresAt.getTime() <= Date.now()) {
    await db.session.deleteMany({ where: { id } });
    return null;
  }
  const { user } = session;
  if (!user.isActive || user.organizationId !== session.organizationId) return null;

  let expiresAt = session.expiresAt;
  if (expiresAt.getTime() - Date.now() < REFRESH_BELOW_MS) {
    expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await db.session.update({ where: { id }, data: { expiresAt } });
  }
  return {
    auth: {
      userId: user.id,
      organizationId: user.organizationId,
      role: user.role,
      ...(user.mustChangePassword ? { mustChangePassword: true } : {}),
    },
    expiresAt,
  };
}

export async function deleteSession(token: string | undefined | null): Promise<void> {
  if (!token) return;
  await db.session.deleteMany({ where: { id: hashToken(token) } });
}

/**
 * Signs a user out everywhere (all their sessions), or everywhere but one session. Used by the password reset and the
 * password change; call it inside the transaction of that change.
 */
export async function revokeSessions(
  client: Pick<typeof db, "session">,
  userId: string,
  options: { exceptToken?: string | null } = {},
): Promise<number> {
  const keep = options.exceptToken ? hashToken(options.exceptToken) : null;
  const result = await client.session.deleteMany({ where: { userId, ...(keep ? { id: { not: keep } } : {}) } });
  return result.count;
}
