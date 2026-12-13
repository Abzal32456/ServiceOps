import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { NotFoundError } from "@/platform/errors";
import { assertCan } from "@/platform/rbac";
import { userId, type UserSummary } from "./schema";

// Explicit select: passwordHash must never be returned by accident.
const SUMMARY_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  isActive: true,
  createdAt: true,
} as const;

/** Users of the caller's organization only. */
export async function listUsers(ctx: AuthContext): Promise<UserSummary[]> {
  assertCan(ctx, "user:manage");
  return db.user.findMany({
    where: { organizationId: ctx.organizationId },
    select: SUMMARY_SELECT,
    orderBy: [{ role: "asc" }, { name: "asc" }],
  });
}

/** A user of the caller's organization; another organization's user id is indistinguishable from a missing one. */
export async function getUser(ctx: AuthContext, id: string): Promise<UserSummary> {
  assertCan(ctx, "user:manage");
  const parsed = userId.safeParse(id);
  if (!parsed.success) throw new NotFoundError();
  const user = await db.user.findFirst({
    where: { id: parsed.data, organizationId: ctx.organizationId },
    select: SUMMARY_SELECT,
  });
  if (!user) throw new NotFoundError();
  return user;
}
