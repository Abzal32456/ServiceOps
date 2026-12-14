import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { NotFoundError } from "@/platform/errors";
import { assertCan } from "@/platform/rbac";
import { parseId } from "@/platform/zod";
import type { UserSummary } from "./schema";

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
  const user = await db.user.findFirst({
    where: { id: parseId(id), organizationId: ctx.organizationId },
    select: SUMMARY_SELECT,
  });
  if (!user) throw new NotFoundError();
  return user;
}

/** What the assignment UI needs about a technician. */
export type TechnicianOption = { id: string; name: string };

// Active technicians of the caller's organization: the only users a work order can be assigned to.
const technicianWhere = (ctx: AuthContext) => ({
  organizationId: ctx.organizationId,
  role: "technician" as const,
  isActive: true,
});

/** For the assignment form: active technicians of the caller's organization. */
export async function listTechnicians(ctx: AuthContext): Promise<TechnicianOption[]> {
  assertCan(ctx, "work_order:assign");
  return db.user.findMany({
    where: technicianWhere(ctx),
    select: { id: true, name: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
}

/**
 * One assignable technician. A user of another organization, an inactive user, a user who is not a technician
 * and a missing user are all the same NotFoundError, so the answer reveals nothing about them.
 */
export async function getAssignableTechnician(ctx: AuthContext, id: string): Promise<TechnicianOption> {
  assertCan(ctx, "work_order:assign");
  const user = await db.user.findFirst({
    where: { ...technicianWhere(ctx), id: parseId(id) },
    select: { id: true, name: true },
  });
  if (!user) throw new NotFoundError();
  return user;
}
