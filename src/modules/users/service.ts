import { Prisma } from "@/generated/prisma/client";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { assertNotDemo, isDemoOrganization } from "@/platform/demo-guard";
import { isDemoMode } from "@/platform/env";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { parseWith } from "@/platform/parse";
import { assertCan } from "@/platform/rbac";
import { formatWorkOrderNumber } from "@/platform/work-order-number";
import { parseId } from "@/platform/zod";
import { record, recordAsSystem, type AuditSnapshot } from "@/modules/audit";
import {
  clearLoginAttempts,
  generateTemporaryPassword,
  hashPassword,
  passwordChangeKey,
  reserveLoginAttempt,
  revokeSessions,
  verifyPassword,
} from "@/modules/auth";
import {
  MAX_USERS_PER_ORGANIZATION,
  opsPasswordResetInput,
  passwordChangeInput,
  userCreateInput,
  userRoleInput,
  type UserSummary,
  type UserWithTemporaryPassword,
  type UserWorkload,
} from "./schema";

// Explicit select: passwordHash must never be returned by accident.
const SUMMARY_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  isActive: true,
  mustChangePassword: true,
  createdAt: true,
} as const;

type Summary = Prisma.UserGetPayload<{ select: typeof SUMMARY_SELECT }>;

/**
 * What the audit log records about a user: who they are and what state the account is in. Never a password or a hash
 * (the key is `mustChange`, not `...Password`, because the audit module redacts keys that look like credentials).
 */
function auditShape(user: Summary): AuditSnapshot {
  return {
    email: user.email,
    name: user.name,
    role: user.role,
    isActive: user.isActive,
    mustChange: user.mustChangePassword,
  };
}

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

/** Whether the account pages may offer changes: false in the demo (see `assertNotDemo`). For the UI only; the services decide. */
export async function accountChangesAllowed(ctx: AuthContext): Promise<boolean> {
  return !(await isDemoOrganization(db, ctx.organizationId));
}

/** How many work orders a user holds: assigned (not started) and in progress. Admin only, own organization only. */
export async function getUserWorkload(ctx: AuthContext, id: string): Promise<UserWorkload> {
  assertCan(ctx, "user:manage");
  const userId = (await getUser(ctx, id)).id;
  const [assigned, inProgress] = await Promise.all([
    db.workOrder.count({ where: { organizationId: ctx.organizationId, assigneeId: userId, status: "assigned" } }),
    db.workOrder.count({ where: { organizationId: ctx.organizationId, assigneeId: userId, status: "in_progress" } }),
  ]);
  return { assigned, inProgress };
}

/**
 * Serializes every account change of one organization (and so the "last admin" and "50 users" checks, which read
 * other rows than the one they change). The organization row is the lock: cheap (creating a work order takes it too, briefly, for the
 * number counter).
 *
 * FOR NO KEY UPDATE, not FOR UPDATE: it still serializes the admin operations among themselves, but it does not block the
 * foreign-key check (FOR KEY SHARE on this row) that every audit insert of a work order change makes. With FOR UPDATE a
 * deactivation waiting for a work order lock and a start holding that lock while writing its audit record deadlocked.
 */
async function lockOrganization(tx: Prisma.TransactionClient, ctx: Pick<AuthContext, "organizationId">): Promise<void> {
  await tx.$queryRaw`SELECT id FROM organization WHERE id = ${ctx.organizationId}::uuid FOR NO KEY UPDATE`;
}

async function findTarget(
  tx: Prisma.TransactionClient,
  ctx: Pick<AuthContext, "organizationId">,
  rawId: string,
): Promise<Summary> {
  const user = await tx.user.findFirst({
    where: { id: parseId(rawId), organizationId: ctx.organizationId },
    select: SUMMARY_SELECT,
  });
  if (!user) throw new NotFoundError();
  return user;
}

const activeUsers = (tx: Prisma.TransactionClient, ctx: AuthContext) =>
  tx.user.count({ where: { organizationId: ctx.organizationId, isActive: true } });

/** 409 `last_admin` when this change would leave the organization without an active admin. */
async function assertAnotherAdmin(tx: Prisma.TransactionClient, ctx: AuthContext, target: Summary): Promise<void> {
  const others = await tx.user.count({
    where: { organizationId: ctx.organizationId, role: "admin", isActive: true, id: { not: target.id } },
  });
  if (others === 0) throw new ConflictError("last_admin");
}

/**
 * A technician cannot be taken off the work they have started: 409 `technician_has_work_in_progress`, with the numbers
 * of those work orders in `fields.workOrders`. Work orders that are only assigned stay with the account (the work
 * order list marks and filters them, so a dispatcher can reassign). The rows are locked first, so a start that is
 * racing with this check either happens before it (and is seen) or waits for it.
 */
async function assertNoWorkInProgress(tx: Prisma.TransactionClient, ctx: AuthContext, target: Summary): Promise<void> {
  if (target.role !== "technician") return;
  await tx.$queryRaw`
    SELECT id FROM work_order
    WHERE organization_id = ${ctx.organizationId}::uuid AND assignee_id = ${target.id}::uuid
      AND status IN ('assigned', 'in_progress') FOR UPDATE`;
  const started = await tx.workOrder.findMany({
    where: { organizationId: ctx.organizationId, assigneeId: target.id, status: "in_progress" },
    select: { number: true },
    orderBy: { number: "asc" },
  });
  if (started.length > 0) {
    throw new ConflictError("technician_has_work_in_progress", {
      workOrders: started.map((order) => formatWorkOrderNumber(order.number)),
    });
  }
}

/**
 * Admin: creates an account with a generated temporary password and `mustChangePassword`. The password is returned
 * once, in the result, and is not logged, audited or stored anywhere but as a hash. An e-mail already used (in any
 * organization: addresses are unique across the system) is 409 `email_taken`; more than 50 active users is 409
 * `user_limit_reached`. Refused in the demo (403 `demo_restricted`).
 */
export async function createUser(ctx: AuthContext, rawInput: unknown): Promise<UserWithTemporaryPassword> {
  assertCan(ctx, "user:manage");
  await assertNotDemo(db, ctx);
  const input = parseWith(userCreateInput, rawInput);
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  try {
    const user = await db.$transaction(async (tx) => {
      await lockOrganization(tx, ctx);
      if ((await activeUsers(tx, ctx)) >= MAX_USERS_PER_ORGANIZATION) throw new ConflictError("user_limit_reached");
      const created = await tx.user.create({
        data: {
          organizationId: ctx.organizationId,
          email: input.email,
          name: input.name,
          role: input.role,
          passwordHash,
          mustChangePassword: true,
        },
        select: SUMMARY_SELECT,
      });
      await record(tx, ctx, {
        entityType: "user",
        entityId: created.id,
        action: "create",
        before: null,
        after: auditShape(created),
      });
      return created;
    });
    return { user, temporaryPassword };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ConflictError("email_taken", { email: ["email_taken"] });
    }
    throw error;
  }
}

/**
 * Admin: switches an account off. Not oneself (409 `cannot_deactivate_self`), not the last active admin (409
 * `last_admin`), not a technician with a started work order (409 `technician_has_work_in_progress`). The user's
 * sessions are removed. Deactivating an inactive user changes nothing and writes no audit record. Refused in the demo.
 */
export async function deactivateUser(ctx: AuthContext, rawId: string): Promise<UserSummary> {
  assertCan(ctx, "user:manage");
  await assertNotDemo(db, ctx);
  return db.$transaction(async (tx) => {
    await lockOrganization(tx, ctx);
    const target = await findTarget(tx, ctx, rawId);
    if (target.id === ctx.userId) throw new ConflictError("cannot_deactivate_self");
    if (!target.isActive) return target;
    if (target.role === "admin") await assertAnotherAdmin(tx, ctx, target);
    await assertNoWorkInProgress(tx, ctx, target);
    const updated = await tx.user.update({
      where: { id: target.id },
      data: { isActive: false },
      select: SUMMARY_SELECT,
    });
    await revokeSessions(tx, target.id);
    await record(tx, ctx, {
      entityType: "user",
      entityId: target.id,
      action: "deactivate",
      before: auditShape(target),
      after: auditShape(updated),
    });
    return updated;
  });
}

/** Admin: switches an account back on (409 `user_limit_reached` when 50 are already active). Refused in the demo. */
export async function reactivateUser(ctx: AuthContext, rawId: string): Promise<UserSummary> {
  assertCan(ctx, "user:manage");
  await assertNotDemo(db, ctx);
  return db.$transaction(async (tx) => {
    await lockOrganization(tx, ctx);
    const target = await findTarget(tx, ctx, rawId);
    if (target.isActive) return target;
    if ((await activeUsers(tx, ctx)) >= MAX_USERS_PER_ORGANIZATION) throw new ConflictError("user_limit_reached");
    const updated = await tx.user.update({
      where: { id: target.id },
      data: { isActive: true },
      select: SUMMARY_SELECT,
    });
    await record(tx, ctx, {
      entityType: "user",
      entityId: target.id,
      action: "reactivate",
      before: auditShape(target),
      after: auditShape(updated),
    });
    return updated;
  });
}

/**
 * Admin: changes a role. The last active admin cannot stop being one (409 `last_admin`; an admin may demote themselves
 * when another active admin exists), and a technician with a started work order cannot become anything else (409
 * `technician_has_work_in_progress`). The role is read from the database on every request, so it takes effect at once.
 * Refused in the demo.
 */
export async function changeUserRole(ctx: AuthContext, rawId: string, rawInput: unknown): Promise<UserSummary> {
  assertCan(ctx, "user:manage");
  await assertNotDemo(db, ctx);
  const { role } = parseWith(userRoleInput, rawInput);
  return db.$transaction(async (tx) => {
    await lockOrganization(tx, ctx);
    const target = await findTarget(tx, ctx, rawId);
    if (target.role === role) return target;
    if (target.isActive && target.role === "admin") await assertAnotherAdmin(tx, ctx, target);
    await assertNoWorkInProgress(tx, ctx, target);
    const updated = await tx.user.update({ where: { id: target.id }, data: { role }, select: SUMMARY_SELECT });
    await record(tx, ctx, {
      entityType: "user",
      entityId: target.id,
      action: "role_change",
      before: auditShape(target),
      after: auditShape(updated),
    });
    return updated;
  });
}

/**
 * Admin: gives someone a new temporary password (returned once) and makes them choose their own at the next sign-in.
 * All their sessions are removed. Not for oneself (409 `cannot_reset_self`: that is the password change, which needs
 * the current password). Refused in the demo.
 */
export async function resetUserPassword(ctx: AuthContext, rawId: string): Promise<UserWithTemporaryPassword> {
  assertCan(ctx, "user:manage");
  await assertNotDemo(db, ctx);
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  const user = await db.$transaction(async (tx) => {
    await lockOrganization(tx, ctx);
    const target = await findTarget(tx, ctx, rawId);
    if (target.id === ctx.userId) throw new ConflictError("cannot_reset_self");
    const updated = await tx.user.update({
      where: { id: target.id },
      data: { passwordHash, mustChangePassword: true },
      select: SUMMARY_SELECT,
    });
    await revokeSessions(tx, target.id);
    await record(tx, ctx, {
      entityType: "user",
      entityId: target.id,
      action: "password_reset",
      before: auditShape(target),
      after: auditShape(updated),
    });
    return updated;
  });
  return { user, temporaryPassword };
}

/**
 * The operator's recovery path, run from a shell inside the deployment (`pnpm admin:reset-password`; no signed-in user,
 * so no `ctx`): sets a new temporary password for ONE existing, active user, forces its change, signs the user out
 * everywhere and writes an audit record whose actor is null (the new password is in no record). The account is found
 * by e-mail AND the exact organization name: no match is 404 `user_not_found`, more than one 409 `ambiguous_user`,
 * an inactive account 409 `user_inactive`. Refused (403 `demo_restricted`) for a demo organization and wherever
 * DEMO_MODE is on. Unlike the admin's reset it may be used on the last admin: that is what it is for.
 */
export async function resetPasswordByOperator(rawInput: unknown): Promise<UserWithTemporaryPassword> {
  const input = parseWith(opsPasswordResetInput, rawInput);
  if (isDemoMode()) throw new ForbiddenError("demo_restricted");
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  const matches = await db.user.findMany({
    where: { email: input.email, organization: { name: input.organization } },
    select: { id: true, organizationId: true },
    take: 2,
  });
  if (matches.length === 0) throw new NotFoundError("user_not_found");
  const [match] = matches;
  if (matches.length > 1 || !match) throw new ConflictError("ambiguous_user");
  const ctx = { organizationId: match.organizationId };
  const user = await db.$transaction(async (tx) => {
    await lockOrganization(tx, ctx);
    const organization = await tx.organization.findUniqueOrThrow({
      where: { id: match.organizationId },
      select: { isDemo: true },
    });
    if (organization.isDemo) throw new ForbiddenError("demo_restricted");
    const target = await findTarget(tx, ctx, match.id);
    if (!target.isActive) throw new ConflictError("user_inactive");
    const updated = await tx.user.update({
      where: { id: target.id },
      data: { passwordHash, mustChangePassword: true },
      select: SUMMARY_SELECT,
    });
    await revokeSessions(tx, target.id);
    await recordAsSystem(tx, match.organizationId, {
      entityType: "user",
      entityId: target.id,
      action: "password_reset",
      before: auditShape(target),
      after: { ...auditShape(updated), via: "operator_command" },
    });
    return updated;
  });
  return { user, temporaryPassword };
}

/**
 * Any signed-in user: changes their own password. The current one must be right (400 `wrong_password` on the field
 * `currentPassword`) and the new one different from it. Every other session of the user is removed; the one that made
 * the request (`currentSessionToken`, the raw cookie value) stays. Clears `mustChangePassword`. Refused in the demo.
 * Guesses of the current password are throttled like logins, per (user, client address): at most 5 calls per 15
 * minutes, then 429 with Retry-After (also for the right password); a successful change starts the count afresh.
 * `clientIp` comes from the route (platform/client-ip.ts) and is null when not trusted.
 */
export async function changeOwnPassword(
  ctx: AuthContext,
  rawInput: unknown,
  currentSessionToken: string | null,
  meta: { clientIp?: string | null } = {},
): Promise<void> {
  await assertNotDemo(db, ctx);
  const input = parseWith(passwordChangeInput, rawInput);
  const throttleKey = passwordChangeKey(ctx.userId, meta.clientIp ?? null);
  await reserveLoginAttempt(throttleKey);
  const passwordHash = await hashPassword(input.newPassword);
  await db.$transaction(async (tx) => {
    const row = await tx.user.findFirst({
      where: { id: ctx.userId, organizationId: ctx.organizationId, isActive: true },
      select: { ...SUMMARY_SELECT, passwordHash: true },
    });
    if (!row) throw new NotFoundError();
    if (!(await verifyPassword(input.currentPassword, row.passwordHash))) {
      throw new ValidationError({ currentPassword: ["wrong_password"] });
    }
    if (input.newPassword === input.currentPassword) throw new ValidationError({ newPassword: ["password_unchanged"] });
    const updated = await tx.user.update({
      where: { id: row.id },
      data: { passwordHash, mustChangePassword: false },
      select: SUMMARY_SELECT,
    });
    await revokeSessions(tx, row.id, { exceptToken: currentSessionToken });
    await record(tx, ctx, {
      entityType: "user",
      entityId: row.id,
      action: "password_change",
      // auditShape picks its fields explicitly, so the hash that `row` carries cannot reach the record.
      before: auditShape(row),
      after: auditShape(updated),
    });
  });
  await clearLoginAttempts(throttleKey);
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
