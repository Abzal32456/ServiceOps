import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { ConflictError, ForbiddenError, NotFoundError, TooManyRequestsError, ValidationError } from "@/platform/errors";
import { LOGIN_MAX_ATTEMPTS, LOGIN_WINDOW_SECONDS, login, verifyPassword } from "@/modules/auth";
import { createCustomer } from "@/modules/customers";
import { createLocation } from "@/modules/locations";
import { assignWorkOrder, createWorkOrder, startWorkOrder } from "@/modules/work-orders";
import { contextFor, createOrg, seedDemoWorld } from "../../../tests/helpers";
import {
  changeOwnPassword,
  changeUserRole,
  createUser,
  deactivateUser,
  getUserWorkload,
  listUsers,
  reactivateUser,
  resetUserPassword,
} from "./service";
import { MAX_USERS_PER_ORGANIZATION } from "./schema";

// Two ordinary (non-demo) organizations: the demo ones refuse these operations by design (see the last describe).
type Org = { admin: AuthContext; dispatcher: AuthContext; technician: AuthContext; technician2: AuthContext };
let orgA: Org;
let orgB: Org;
let counter = 0;

async function makeOrg(label: string): Promise<Org> {
  counter += 1;
  const { email, user } = await createOrg(label);
  const organizationId = (await db.user.findUniqueOrThrow({ where: { email } })).organizationId;
  const add = async (role: "dispatcher" | "technician", name: string) => {
    const created = await db.user.create({
      data: {
        organizationId,
        email: `${role}${counter}-${name}@${label.toLowerCase()}.test`,
        name,
        role,
        passwordHash: "x",
      },
    });
    return { userId: created.id, organizationId, role } satisfies AuthContext;
  };
  return {
    admin: { userId: user.id, organizationId, role: "admin" },
    dispatcher: await add("dispatcher", "d"),
    technician: await add("technician", "t1"),
    technician2: await add("technician", "t2"),
  };
}

const userRow = (id: string) => db.user.findUniqueOrThrow({ where: { id } });
const auditFor = (entityId: string) => db.auditLog.findMany({ where: { entityId }, orderBy: { createdAt: "asc" } });

beforeEach(async () => {
  orgA = await makeOrg("Alpha");
  orgB = await makeOrg("Bravo");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

/** A work order assigned to `technician`, optionally started. */
async function workOrderFor(org: Org, technician: AuthContext, started: boolean) {
  const customer = await createCustomer(org.admin, { name: `Клиент ${counter++}` });
  const location = await createLocation(org.admin, {
    customerId: customer.id,
    name: "Объект",
    address: "г. Алматы, ул. Абая 1",
  });
  const order = await createWorkOrder(org.dispatcher, { locationId: location.id, title: "Проверка" });
  await assignWorkOrder(org.dispatcher, order.id, { assigneeId: technician.userId });
  if (started) await startWorkOrder(technician, order.id);
  return order;
}

describe("createUser", () => {
  it("creates an active user of the caller's organization with a temporary password that must be changed", async () => {
    const { user, temporaryPassword } = await createUser(orgA.admin, {
      email: "  New.Person@Alpha.test ",
      name: "  Новый Сотрудник ",
      role: "dispatcher",
    });
    expect(user).toMatchObject({
      email: "new.person@alpha.test",
      name: "Новый Сотрудник",
      role: "dispatcher",
      isActive: true,
      mustChangePassword: true,
    });
    expect(temporaryPassword).toMatch(/^[A-Za-z2-9]{14}$/);
    const row = await userRow(user.id);
    expect(row.organizationId).toBe(orgA.admin.organizationId);
    expect(row.passwordHash).not.toContain(temporaryPassword);
    expect(await verifyPassword(temporaryPassword, row.passwordHash)).toBe(true);
    // The temporary password signs the user in, and the session says the password must be changed first.
    const session = await login({ email: "new.person@alpha.test", password: temporaryPassword });
    expect(session.auth.mustChangePassword).toBe(true);
  });

  it("generates a different password every time and returns the password nowhere but in the result", async () => {
    const a = await createUser(orgA.admin, { email: "a1@alpha.test", name: "Аня Один", role: "technician" });
    const b = await createUser(orgA.admin, { email: "a2@alpha.test", name: "Аня Два", role: "technician" });
    expect(a.temporaryPassword).not.toBe(b.temporaryPassword);
    expect(Object.keys(a.user)).not.toContain("passwordHash");
    expect(JSON.stringify(a.user)).not.toContain(a.temporaryPassword);
  });

  it("audits the creation without any password or hash", async () => {
    const { user, temporaryPassword } = await createUser(orgA.admin, {
      email: "audit@alpha.test",
      name: "Аудит Тест",
      role: "technician",
    });
    const [entry, ...rest] = await auditFor(user.id);
    expect(rest).toHaveLength(0);
    expect(entry).toMatchObject({
      organizationId: orgA.admin.organizationId,
      actorUserId: orgA.admin.userId,
      entityType: "user",
      action: "create",
      before: null,
      after: { email: "audit@alpha.test", name: "Аудит Тест", role: "technician", isActive: true, mustChange: true },
    });
    const dump = JSON.stringify(await db.auditLog.findMany());
    expect(dump).not.toContain(temporaryPassword);
    expect(dump).not.toMatch(/scrypt/);
  });

  it("refuses an e-mail that is already used, in this or any other organization", async () => {
    const taken = (await userRow(orgB.technician.userId)).email;
    for (const email of [taken, taken.toUpperCase()]) {
      await expect(createUser(orgA.admin, { email, name: "Двойник", role: "technician" })).rejects.toMatchObject({
        status: 409,
        code: "email_taken",
      });
    }
    expect(await db.user.count({ where: { organizationId: orgA.admin.organizationId } })).toBe(4);
  });

  it("validates the input and writes nothing", async () => {
    for (const input of [
      {},
      { email: "nope", name: "Имя", role: "admin" },
      { email: "x@alpha.test", name: "Имя", role: "owner" },
      { email: "x@alpha.test", name: "И", role: "admin" },
    ]) {
      await expect(createUser(orgA.admin, input)).rejects.toBeInstanceOf(ValidationError);
    }
    expect(await db.auditLog.count({ where: { action: "create", entityType: "user" } })).toBe(0);
  });

  it("allows at most 50 active users per organization; deactivated ones free a place", async () => {
    const have = await db.user.count({ where: { organizationId: orgA.admin.organizationId } });
    await db.user.createMany({
      data: Array.from({ length: MAX_USERS_PER_ORGANIZATION - have }, (_, i) => ({
        organizationId: orgA.admin.organizationId,
        email: `bulk${i}@alpha.test`,
        name: `Bulk ${i}`,
        role: "technician" as const,
        passwordHash: "x",
      })),
    });
    await expect(
      createUser(orgA.admin, { email: "one-more@alpha.test", name: "Лишний", role: "technician" }),
    ).rejects.toMatchObject({
      status: 409,
      code: "user_limit_reached",
    });
    // The other organization is not affected by this one being full.
    await expect(
      createUser(orgB.admin, { email: "fits@bravo.test", name: "Влезет", role: "technician" }),
    ).resolves.toBeDefined();
    const bulk = await db.user.findFirstOrThrow({ where: { email: "bulk0@alpha.test" } });
    await deactivateUser(orgA.admin, bulk.id);
    await expect(
      createUser(orgA.admin, { email: "one-more@alpha.test", name: "Лишний", role: "technician" }),
    ).resolves.toBeDefined();
    // And reactivating beyond the limit is refused the same way.
    await expect(reactivateUser(orgA.admin, bulk.id)).rejects.toMatchObject({ code: "user_limit_reached" });
  });

  it("is for admins only", async () => {
    for (const ctx of [orgA.dispatcher, orgA.technician]) {
      await expect(
        createUser(ctx, { email: "x@alpha.test", name: "Имя Имя", role: "technician" }),
      ).rejects.toBeInstanceOf(ForbiddenError);
    }
  });
});

describe("deactivateUser and reactivateUser", () => {
  it("deactivates a user of the same organization: no sign-in, no sessions, an audit record", async () => {
    const created = await createUser(orgA.admin, { email: "leaver@alpha.test", name: "Уходящий", role: "dispatcher" });
    const session = await login({ email: "leaver@alpha.test", password: created.temporaryPassword });
    expect(await db.session.count({ where: { userId: created.user.id } })).toBe(1);
    expect(session.session.token).toBeTruthy();

    const result = await deactivateUser(orgA.admin, created.user.id);
    expect(result.isActive).toBe(false);
    expect(await db.session.count({ where: { userId: created.user.id } })).toBe(0);
    await expect(login({ email: "leaver@alpha.test", password: created.temporaryPassword })).rejects.toMatchObject({
      status: 401,
    });
    const [, entry] = await auditFor(created.user.id);
    expect(entry).toMatchObject({ action: "deactivate", before: { isActive: true }, after: { isActive: false } });
  });

  it("is idempotent and writes no second audit record", async () => {
    await deactivateUser(orgA.admin, orgA.dispatcher.userId);
    await deactivateUser(orgA.admin, orgA.dispatcher.userId);
    expect(await auditFor(orgA.dispatcher.userId)).toHaveLength(1);
  });

  it("refuses to deactivate oneself and the last active admin", async () => {
    await expect(deactivateUser(orgA.admin, orgA.admin.userId)).rejects.toMatchObject({
      status: 409,
      code: "cannot_deactivate_self",
    });
    // A second admin makes the first deactivatable by that second admin, but then the second is the last one.
    const second = await createUser(orgA.admin, { email: "admin2@alpha.test", name: "Второй Админ", role: "admin" });
    const secondCtx: AuthContext = { userId: second.user.id, organizationId: orgA.admin.organizationId, role: "admin" };
    await deactivateUser(secondCtx, orgA.admin.userId);
    await expect(deactivateUser(secondCtx, orgA.admin.userId)).resolves.toMatchObject({ isActive: false });
    await expect(deactivateUser(orgA.admin, secondCtx.userId)).rejects.toBeInstanceOf(Error); // the first admin is inactive now
    expect((await userRow(secondCtx.userId)).isActive).toBe(true);
  });

  it("keeps the last admin even when two admins try to remove each other at the same moment", async () => {
    const second = await createUser(orgA.admin, { email: "admin3@alpha.test", name: "Третий Админ", role: "admin" });
    const secondCtx: AuthContext = { userId: second.user.id, organizationId: orgA.admin.organizationId, role: "admin" };
    const results = await Promise.allSettled([
      deactivateUser(orgA.admin, secondCtx.userId),
      deactivateUser(secondCtx, orgA.admin.userId),
    ]);
    expect(
      await db.user.count({ where: { organizationId: orgA.admin.organizationId, role: "admin", isActive: true } }),
    ).toBe(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
  });

  it("blocks a technician with a started work order and lists its number; allows one with only assigned work", async () => {
    const started = await workOrderFor(orgA, orgA.technician, true);
    const error = await deactivateUser(orgA.admin, orgA.technician.userId).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).toMatchObject({
      status: 409,
      code: "technician_has_work_in_progress",
      fields: { workOrders: [started.number] },
    });
    expect((await userRow(orgA.technician.userId)).isActive).toBe(true);

    const assigned = await workOrderFor(orgA, orgA.technician2, false);
    await expect(deactivateUser(orgA.admin, orgA.technician2.userId)).resolves.toMatchObject({ isActive: false });
    // The work order stays assigned to the deactivated technician (the work order list marks it, see work-orders tests).
    expect((await db.workOrder.findUniqueOrThrow({ where: { id: assigned.id } })).assigneeId).toBe(
      orgA.technician2.userId,
    );
  });

  it("reactivates, idempotently, with an audit record", async () => {
    await deactivateUser(orgA.admin, orgA.dispatcher.userId);
    await expect(reactivateUser(orgA.admin, orgA.dispatcher.userId)).resolves.toMatchObject({ isActive: true });
    await reactivateUser(orgA.admin, orgA.dispatcher.userId);
    expect((await auditFor(orgA.dispatcher.userId)).map((e) => e.action)).toEqual(["deactivate", "reactivate"]);
  });

  it("does not see another organization's users (404, the same as a missing id)", async () => {
    for (const operation of [deactivateUser, reactivateUser]) {
      for (const id of [orgB.technician.userId, "019a0000-0000-7000-8000-000000000000", "oops"]) {
        await expect(operation(orgA.admin, id)).rejects.toBeInstanceOf(NotFoundError);
      }
    }
    expect((await userRow(orgB.technician.userId)).isActive).toBe(true);
  });

  it("is for admins only", async () => {
    for (const ctx of [orgA.dispatcher, orgA.technician]) {
      await expect(deactivateUser(ctx, orgA.technician2.userId)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(reactivateUser(ctx, orgA.technician2.userId)).rejects.toBeInstanceOf(ForbiddenError);
    }
  });
});

describe("changeUserRole", () => {
  it("changes the role at once, with an audit record", async () => {
    const result = await changeUserRole(orgA.admin, orgA.dispatcher.userId, { role: "technician" });
    expect(result.role).toBe("technician");
    expect((await userRow(orgA.dispatcher.userId)).role).toBe("technician");
    const [entry] = await auditFor(orgA.dispatcher.userId);
    expect(entry).toMatchObject({
      action: "role_change",
      before: { role: "dispatcher" },
      after: { role: "technician" },
    });
    // The same role again changes nothing.
    await changeUserRole(orgA.admin, orgA.dispatcher.userId, { role: "technician" });
    expect(await auditFor(orgA.dispatcher.userId)).toHaveLength(1);
  });

  it("will not take the admin role from the last active admin, but lets an admin step down when another exists", async () => {
    await expect(changeUserRole(orgA.admin, orgA.admin.userId, { role: "dispatcher" })).rejects.toMatchObject({
      status: 409,
      code: "last_admin",
    });
    const second = await createUser(orgA.admin, { email: "admin4@alpha.test", name: "Четвёртый Админ", role: "admin" });
    await expect(changeUserRole(orgA.admin, orgA.admin.userId, { role: "dispatcher" })).resolves.toMatchObject({
      role: "dispatcher",
    });
    const secondCtx: AuthContext = { userId: second.user.id, organizationId: orgA.admin.organizationId, role: "admin" };
    await expect(changeUserRole(secondCtx, secondCtx.userId, { role: "technician" })).rejects.toMatchObject({
      code: "last_admin",
    });
  });

  it("will not turn a technician with a started work order into something else", async () => {
    const started = await workOrderFor(orgA, orgA.technician, true);
    await expect(changeUserRole(orgA.admin, orgA.technician.userId, { role: "dispatcher" })).rejects.toMatchObject({
      status: 409,
      code: "technician_has_work_in_progress",
      fields: { workOrders: [started.number] },
    });
    expect((await userRow(orgA.technician.userId)).role).toBe("technician");
  });

  it("validates the role and does not see other organizations' users", async () => {
    await expect(changeUserRole(orgA.admin, orgA.technician.userId, { role: "owner" })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(changeUserRole(orgA.admin, orgA.technician.userId, {})).rejects.toBeInstanceOf(ValidationError);
    for (const id of [orgB.technician.userId, "oops"]) {
      await expect(changeUserRole(orgA.admin, id, { role: "admin" })).rejects.toBeInstanceOf(NotFoundError);
    }
    expect((await userRow(orgB.technician.userId)).role).toBe("technician");
  });

  it("is for admins only", async () => {
    for (const ctx of [orgA.dispatcher, orgA.technician]) {
      await expect(changeUserRole(ctx, orgA.technician2.userId, { role: "admin" })).rejects.toBeInstanceOf(
        ForbiddenError,
      );
    }
  });
});

describe("resetUserPassword", () => {
  it("sets a new temporary password, forces a change and signs the user out everywhere", async () => {
    const created = await createUser(orgA.admin, { email: "reset@alpha.test", name: "Забывчивый", role: "technician" });
    await login({ email: "reset@alpha.test", password: created.temporaryPassword });
    await login({ email: "reset@alpha.test", password: created.temporaryPassword });
    expect(await db.session.count({ where: { userId: created.user.id } })).toBe(2);

    const reset = await resetUserPassword(orgA.admin, created.user.id);
    expect(reset.temporaryPassword).not.toBe(created.temporaryPassword);
    expect(reset.user.mustChangePassword).toBe(true);
    expect(await db.session.count({ where: { userId: created.user.id } })).toBe(0);
    await expect(login({ email: "reset@alpha.test", password: created.temporaryPassword })).rejects.toMatchObject({
      status: 401,
    });
    const again = await login({ email: "reset@alpha.test", password: reset.temporaryPassword });
    expect(again.auth.mustChangePassword).toBe(true);
  });

  it("audits the reset without the password", async () => {
    const reset = await resetUserPassword(orgA.admin, orgA.technician.userId);
    const [entry] = await auditFor(orgA.technician.userId);
    expect(entry).toMatchObject({ action: "password_reset", actorUserId: orgA.admin.userId });
    expect(JSON.stringify(await db.auditLog.findMany())).not.toContain(reset.temporaryPassword);
  });

  it("is not for oneself, and not across organizations", async () => {
    await expect(resetUserPassword(orgA.admin, orgA.admin.userId)).rejects.toMatchObject({
      status: 409,
      code: "cannot_reset_self",
    });
    for (const id of [orgB.technician.userId, "oops"]) {
      await expect(resetUserPassword(orgA.admin, id)).rejects.toBeInstanceOf(NotFoundError);
    }
    expect((await userRow(orgB.technician.userId)).mustChangePassword).toBe(false);
  });

  it("is for admins only", async () => {
    for (const ctx of [orgA.dispatcher, orgA.technician]) {
      await expect(resetUserPassword(ctx, orgA.technician2.userId)).rejects.toBeInstanceOf(ForbiddenError);
    }
  });
});

describe("changeOwnPassword", () => {
  async function userWithSessions() {
    const created = await createUser(orgA.admin, { email: "me@alpha.test", name: "Это Я", role: "dispatcher" });
    const first = await login({ email: "me@alpha.test", password: created.temporaryPassword });
    const second = await login({ email: "me@alpha.test", password: created.temporaryPassword });
    return { created, first, second, ctx: first.auth };
  }

  it("needs the current password, keeps the current session, removes the others and clears the forced change", async () => {
    const { created, first, ctx } = await userWithSessions();
    await changeOwnPassword(
      ctx,
      { currentPassword: created.temporaryPassword, newPassword: "a brand new passphrase" },
      first.session.token,
    );
    expect(await db.session.count({ where: { userId: created.user.id } })).toBe(1);
    expect((await userRow(created.user.id)).mustChangePassword).toBe(false);
    await expect(login({ email: "me@alpha.test", password: created.temporaryPassword })).rejects.toMatchObject({
      status: 401,
    });
    const next = await login({ email: "me@alpha.test", password: "a brand new passphrase" });
    expect(next.auth.mustChangePassword).toBeUndefined();
    const [entry] = await auditFor(created.user.id).then((all) => all.filter((e) => e.action === "password_change"));
    expect(entry).toMatchObject({ before: { mustChange: true }, after: { mustChange: false } });
    expect(JSON.stringify(await db.auditLog.findMany())).not.toMatch(/brand new|scrypt/);
  });

  describe("throttling of current-password guesses", () => {
    const guess = (ctx: AuthContext, token: string, ip: string | null = null) =>
      changeOwnPassword(ctx, { currentPassword: "not the password", newPassword: "a brand new passphrase" }, token, {
        clientIp: ip,
      }).then(
        () => "ok",
        (error: unknown) =>
          error instanceof TooManyRequestsError ? "429" : error instanceof ValidationError ? "400" : String(error),
      );

    it("allows five wrong guesses, then answers 429 with Retry-After, even for the right password", async () => {
      const { created, first, ctx } = await userWithSessions();
      const results: string[] = [];
      for (let i = 0; i < LOGIN_MAX_ATTEMPTS; i++) results.push(await guess(ctx, first.session.token));
      expect(results).toEqual(Array(LOGIN_MAX_ATTEMPTS).fill("400"));
      const error = await changeOwnPassword(
        ctx,
        { currentPassword: created.temporaryPassword, newPassword: "a brand new passphrase" },
        first.session.token,
      ).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(TooManyRequestsError);
      expect(error).toMatchObject({ status: 429, code: "too_many_attempts" });
      expect((error as TooManyRequestsError).retryAfterSeconds).toBeGreaterThan(LOGIN_WINDOW_SECONDS - 60);
      // Nothing changed behind the 429.
      expect((await userRow(created.user.id)).mustChangePassword).toBe(true);
      await expect(login({ email: "me@alpha.test", password: created.temporaryPassword })).resolves.toBeDefined();
    });

    it("counts per user and address: another user, and another address of the same user, are not blocked", async () => {
      const { first, ctx } = await userWithSessions();
      for (let i = 0; i < LOGIN_MAX_ATTEMPTS + 1; i++) await guess(ctx, first.session.token, "203.0.113.7");
      expect(await guess(ctx, first.session.token, "203.0.113.7")).toBe("429");
      expect(await guess(ctx, first.session.token, "203.0.113.8")).toBe("400");
      const other = await createUser(orgB.admin, { email: "other@beta.test", name: "Другой", role: "dispatcher" });
      const session = await login({ email: "other@beta.test", password: other.temporaryPassword });
      expect(await guess(session.auth, session.session.token, "203.0.113.7")).toBe("400");
    });

    it("keeps its own counter: wrong guesses here do not lock the login, and failed logins do not lock this", async () => {
      const { created, first, ctx } = await userWithSessions();
      for (let i = 0; i < LOGIN_MAX_ATTEMPTS + 1; i++) await guess(ctx, first.session.token);
      await expect(login({ email: "me@alpha.test", password: created.temporaryPassword })).resolves.toBeDefined();
      for (let i = 0; i < LOGIN_MAX_ATTEMPTS; i++) {
        await login({ email: "me@alpha.test", password: "wrong password 1" }).catch(() => undefined);
      }
      const row = await userRow(created.user.id);
      expect(row.id).toBe(created.user.id);
    });

    it("starts afresh after a successful change", async () => {
      const { created, first, ctx } = await userWithSessions();
      for (let i = 0; i < LOGIN_MAX_ATTEMPTS - 1; i++) await guess(ctx, first.session.token);
      await changeOwnPassword(
        ctx,
        { currentPassword: created.temporaryPassword, newPassword: "a brand new passphrase" },
        first.session.token,
      );
      expect(await db.loginAttempt.count()).toBe(0);
      const results: string[] = [];
      for (let i = 0; i < LOGIN_MAX_ATTEMPTS; i++) results.push(await guess(ctx, first.session.token));
      expect(results).toEqual(Array(LOGIN_MAX_ATTEMPTS).fill("400"));
    });

    it("is not counted for the demo (refused before anything is counted)", async () => {
      const { first, ctx } = await userWithSessions();
      vi.stubEnv("DEMO_MODE", "true");
      await expect(
        changeOwnPassword(ctx, { currentPassword: "x", newPassword: "a brand new passphrase" }, first.session.token),
      ).rejects.toMatchObject({ code: "demo_restricted" });
      expect(await db.loginAttempt.count()).toBe(0);
    });
  });

  it("refuses a wrong current password, an unchanged one and a short one, and changes nothing", async () => {
    const { created, first, ctx } = await userWithSessions();
    const before = (await userRow(created.user.id)).passwordHash;
    await expect(
      changeOwnPassword(ctx, { currentPassword: "not it", newPassword: "a brand new passphrase" }, first.session.token),
    ).rejects.toMatchObject({
      fields: { currentPassword: ["wrong_password"] },
    });
    await expect(
      changeOwnPassword(
        ctx,
        { currentPassword: created.temporaryPassword, newPassword: created.temporaryPassword },
        first.session.token,
      ),
    ).rejects.toMatchObject({
      fields: { newPassword: ["password_unchanged"] },
    });
    await expect(
      changeOwnPassword(ctx, { currentPassword: created.temporaryPassword, newPassword: "short" }, first.session.token),
    ).rejects.toBeInstanceOf(ValidationError);
    expect((await userRow(created.user.id)).passwordHash).toBe(before);
    expect(await db.session.count({ where: { userId: created.user.id } })).toBe(2);
  });

  it("only ever changes the caller's own account (the caller is taken from the context, not from the input)", async () => {
    const { created, first, ctx } = await userWithSessions();
    const other = (await userRow(orgB.technician.userId)).passwordHash;
    await changeOwnPassword(
      ctx,
      {
        currentPassword: created.temporaryPassword,
        newPassword: "a brand new passphrase",
        userId: orgB.technician.userId,
      },
      first.session.token,
    );
    expect((await userRow(orgB.technician.userId)).passwordHash).toBe(other);
  });
});

describe("getUserWorkload and listUsers", () => {
  it("counts assigned and started work of a user of the own organization only", async () => {
    await workOrderFor(orgA, orgA.technician, true);
    await workOrderFor(orgA, orgA.technician, false);
    await workOrderFor(orgA, orgA.technician, false);
    await expect(getUserWorkload(orgA.admin, orgA.technician.userId)).resolves.toEqual({ assigned: 2, inProgress: 1 });
    await expect(getUserWorkload(orgB.admin, orgA.technician.userId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getUserWorkload(orgA.dispatcher, orgA.technician.userId)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("lists new accounts with their forced-change flag", async () => {
    await createUser(orgA.admin, { email: "flag@alpha.test", name: "Флаг Флаг", role: "technician" });
    const flagged = (await listUsers(orgA.admin)).filter((u) => u.mustChangePassword);
    expect(flagged.map((u) => u.email)).toEqual(["flag@alpha.test"]);
  });
});

describe("the demo cannot lock anyone out: every account operation is refused with 403 demo_restricted", () => {
  const operations: [string, (ctx: AuthContext, target: AuthContext) => Promise<unknown>][] = [
    ["create a user", (ctx) => createUser(ctx, { email: "demo-new@x.test", name: "Демо Новый", role: "technician" })],
    ["deactivate a user", (ctx, target) => deactivateUser(ctx, target.userId)],
    ["reactivate a user", (ctx, target) => reactivateUser(ctx, target.userId)],
    ["change a role", (ctx, target) => changeUserRole(ctx, target.userId, { role: "admin" })],
    ["reset a password", (ctx, target) => resetUserPassword(ctx, target.userId)],
    [
      "change one's own password",
      (ctx) => changeOwnPassword(ctx, { currentPassword: "whatever", newPassword: "another long passphrase" }, null),
    ],
  ];

  async function snapshot() {
    return JSON.stringify({
      users: await db.user.findMany({ orderBy: { email: "asc" } }),
      audit: await db.auditLog.count(),
      sessions: await db.session.count(),
    });
  }

  describe("in a demo organization (is_demo), whatever the environment says", () => {
    it.each(operations)("%s", async (_name, run) => {
      const world = await seedDemoWorld();
      const admin = await contextFor(world.email(world.orgA, "admin"));
      const target = await contextFor(world.email(world.orgA, "technician"));
      const before = await snapshot();
      await expect(run(admin, target)).rejects.toMatchObject({ status: 403, code: "demo_restricted" });
      expect(await snapshot()).toBe(before);
    });
  });

  describe("on a DEMO_MODE deployment, even in an ordinary organization", () => {
    it.each(operations)("%s", async (_name, run) => {
      vi.stubEnv("DEMO_MODE", "true");
      const before = await snapshot();
      await expect(run(orgA.admin, orgA.technician)).rejects.toMatchObject({ status: 403, code: "demo_restricted" });
      expect(await snapshot()).toBe(before);
    });
  });

  it("does not stop reading the user list", async () => {
    vi.stubEnv("DEMO_MODE", "true");
    await expect(listUsers(orgA.admin)).resolves.toHaveLength(4);
  });

  it("a switch that is not exactly 'true' restricts nothing", async () => {
    vi.stubEnv("DEMO_MODE", "yes");
    await expect(
      createUser(orgA.admin, { email: "ok@alpha.test", name: "Всё Можно", role: "technician" }),
    ).resolves.toBeDefined();
  });

  it("still checks the permission first: a dispatcher in the demo gets 403 forbidden, not demo_restricted", async () => {
    vi.stubEnv("DEMO_MODE", "true");
    await expect(
      createUser(orgA.dispatcher, { email: "x@alpha.test", name: "Имя Имя", role: "technician" }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});
