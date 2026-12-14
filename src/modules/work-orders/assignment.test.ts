import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { createCustomer } from "@/modules/customers";
import { createLocation } from "@/modules/locations";
import { contextFor, dropFailureTriggers, installFailureTrigger, seedDemoWorld } from "../../../tests/helpers";
import {
  assignWorkOrder,
  cancelWorkOrder,
  createWorkOrder,
  getWorkOrder,
  listMyWorkOrders,
  listWorkOrders,
} from "./service";

let world: Awaited<ReturnType<typeof seedDemoWorld>>;
let adminA: AuthContext;
let dispatcherA: AuthContext;
let tech1: AuthContext; // technician of org A
let tech2: AuthContext; // second technician of org A
let adminB: AuthContext;
let techB: AuthContext;
let locationA: string;
let locationB: string;

const technicianEmails = (spec: { users: { role: string; email: string }[] }) =>
  spec.users.filter((u) => u.role === "technician").map((u) => u.email);

beforeEach(async () => {
  world = await seedDemoWorld();
  adminA = await contextFor(world.email(world.orgA, "admin"));
  dispatcherA = await contextFor(world.email(world.orgA, "dispatcher"));
  const [t1, t2] = technicianEmails(world.orgA);
  tech1 = await contextFor(t1!);
  tech2 = await contextFor(t2!);
  adminB = await contextFor(world.email(world.orgB, "admin"));
  techB = await contextFor(technicianEmails(world.orgB)[0]!);
  const customerA = (await createCustomer(adminA, { name: "Сеть A" })).id;
  const customerB = (await createCustomer(adminB, { name: "Сеть B" })).id;
  const site = (customerId: string, name: string) => ({ customerId, name, address: "г. Алматы, ул. Абая 1" });
  locationA = (await createLocation(adminA, site(customerA, "Магазин A1"))).id;
  locationB = (await createLocation(adminB, site(customerB, "Магазин B1"))).id;
});

afterEach(dropFailureTriggers);

const make = (ctx: AuthContext, title: string, locationId = ctx === adminB ? locationB : locationA) =>
  createWorkOrder(ctx, { locationId, title });
const assign = (ctx: AuthContext, id: string, assignee: AuthContext | string) =>
  assignWorkOrder(ctx, id, { assigneeId: typeof assignee === "string" ? assignee : assignee.userId });
const errorOf = async (promise: Promise<unknown>) =>
  (await promise.catch((e: unknown) => e)) as Error & { code?: string; fields?: unknown; status?: number };
const rowOf = (id: string) => db.workOrder.findUniqueOrThrow({ where: { id } });
const auditActions = async (id: string) =>
  (await db.auditLog.findMany({ where: { entityId: id }, orderBy: { createdAt: "asc" } })).map((r) => r.action);
const setStatus = (id: string, status: "new" | "assigned" | "in_progress" | "completed" | "cancelled") =>
  db.workOrder.update({ where: { id }, data: { status } });
const numbersOf = async (ctx: AuthContext) =>
  (await listMyWorkOrders(ctx, { pageSize: 100 })).items.map((w) => w.number);

describe("assigning a technician", () => {
  it("lets admin and dispatcher assign", async () => {
    const a = await make(adminA, "Первая");
    const b = await make(adminA, "Вторая");
    await expect(assign(dispatcherA, a.id, tech1)).resolves.toMatchObject({
      status: "assigned",
      assigneeId: tech1.userId,
    });
    await expect(assign(adminA, b.id, tech2)).resolves.toMatchObject({ status: "assigned", assigneeId: tech2.userId });
  });

  it("moves new -> assigned and shows the technician's name to dispatchers", async () => {
    const created = await make(adminA, "Не холодит");
    expect(created).toMatchObject({ assigneeId: null, assigneeName: null });
    const assigned = await assign(dispatcherA, created.id, tech1);
    const name = (await db.user.findUniqueOrThrow({ where: { id: tech1.userId } })).name;
    expect(assigned).toMatchObject({ status: "assigned", assigneeId: tech1.userId, assigneeName: name });
    expect((await getWorkOrder(adminA, created.id)).assigneeName).toBe(name);
    expect((await listWorkOrders(adminA)).items[0]).toMatchObject({ assigneeId: tech1.userId, assigneeName: name });
  });

  it("reassigns in status assigned: the status stays, the technician changes", async () => {
    const created = await make(adminA, "Не холодит");
    await assign(adminA, created.id, tech1);
    const moved = await assign(dispatcherA, created.id, tech2);
    expect(moved).toMatchObject({ status: "assigned", assigneeId: tech2.userId });
    expect(await auditActions(created.id)).toEqual(["create", "assign", "reassign"]);
  });

  it("assigning the same technician again changes nothing and writes no audit record", async () => {
    const created = await make(adminA, "Не холодит");
    await assign(adminA, created.id, tech1);
    const rows = await db.auditLog.count();
    const again = await assign(dispatcherA, created.id, tech1);
    expect(again).toMatchObject({ status: "assigned", assigneeId: tech1.userId });
    expect(await db.auditLog.count()).toBe(rows);
    expect(await auditActions(created.id)).toEqual(["create", "assign"]);
  });

  it("is refused in every status that is not new or assigned", async () => {
    for (const status of ["in_progress", "completed"] as const) {
      const created = await make(adminA, `Заявка ${status}`);
      await setStatus(created.id, status);
      expect(await errorOf(assign(adminA, created.id, tech1))).toMatchObject({
        status: 409,
        code: "invalid_status_transition",
      });
      expect((await rowOf(created.id)).assigneeId).toBeNull();
      expect((await rowOf(created.id)).status).toBe(status);
    }
    const cancelled = await make(adminA, "Отменённая");
    await cancelWorkOrder(adminA, cancelled.id, { reason: "Не нужна" });
    expect(await errorOf(assign(adminA, cancelled.id, tech1))).toMatchObject({
      status: 409,
      code: "invalid_status_transition",
    });
    expect(await errorOf(assign(adminA, cancelled.id, tech1))).toBeInstanceOf(ConflictError);
    expect(await auditActions(cancelled.id)).toEqual(["create", "cancel"]);
  });

  it("keeps the technician when the work order is cancelled afterwards", async () => {
    const created = await make(adminA, "Не холодит");
    await assign(adminA, created.id, tech1);
    const cancelled = await cancelWorkOrder(adminA, created.id, { reason: "Клиент отказался" });
    expect(cancelled).toMatchObject({ status: "cancelled", assigneeId: tech1.userId });
    const rows = await db.auditLog.findMany({ where: { entityId: created.id, action: "cancel" } });
    expect(rows[0]).toMatchObject({
      before: { status: "assigned", assigneeId: tech1.userId },
      after: { status: "cancelled", assigneeId: tech1.userId },
    });
  });
});

describe("who can be assigned", () => {
  const unchanged = async (id: string) => {
    expect(await rowOf(id)).toMatchObject({ status: "new", assigneeId: null });
    expect(await auditActions(id)).toEqual(["create"]);
  };

  it("gives one identical error for another organization's technician, an inactive technician, a non-technician and a missing user", async () => {
    const created = await make(adminA, "Не холодит");
    await db.user.update({ where: { id: tech2.userId }, data: { isActive: false } });
    const candidates = {
      foreign: techB.userId,
      inactive: tech2.userId,
      dispatcher: dispatcherA.userId,
      admin: adminA.userId,
      foreignAdmin: adminB.userId,
      missing: "019a0000-0000-7000-8000-000000000000",
    };
    const errors = await Promise.all(Object.values(candidates).map((id) => errorOf(assign(adminA, created.id, id))));
    for (const error of errors) {
      expect(error).toBeInstanceOf(ValidationError);
      expect(error).toMatchObject({
        status: 400,
        code: "validation_failed",
        fields: { assigneeId: ["assignee_not_found"] },
      });
    }
    expect(new Set(errors.map((e) => JSON.stringify({ c: e.code, f: e.fields, m: e.message }))).size).toBe(1);
    await unchanged(created.id);
  });

  it("refuses a malformed or missing assigneeId as a format error", async () => {
    const created = await make(adminA, "Не холодит");
    expect((await errorOf(assignWorkOrder(adminA, created.id, { assigneeId: "nope" }))).fields).toEqual({
      assigneeId: ["invalid_id"],
    });
    expect((await errorOf(assignWorkOrder(adminA, created.id, {}))).fields).toEqual({ assigneeId: ["invalid_id"] });
    await unchanged(created.id);
  });

  it("an inactive technician who already holds a work order cannot be assigned another one, and reactivation restores it", async () => {
    const created = await make(adminA, "Не холодит");
    await db.user.update({ where: { id: tech1.userId }, data: { isActive: false } });
    expect((await errorOf(assign(adminA, created.id, tech1))).fields).toEqual({ assigneeId: ["assignee_not_found"] });
    await db.user.update({ where: { id: tech1.userId }, data: { isActive: true } });
    await expect(assign(adminA, created.id, tech1)).resolves.toMatchObject({ assigneeId: tech1.userId });
  });

  it("reports a bad assignee only after the work order itself is found (a foreign work order is 404)", async () => {
    const foreign = await make(adminB, "Чужая");
    const error = await errorOf(assign(adminA, foreign.id, techB));
    expect(error).toBeInstanceOf(NotFoundError);
  });
});

describe("assignment: roles and isolation", () => {
  it("forbids a technician and writes nothing", async () => {
    const created = await make(adminA, "Не холодит");
    const rows = await db.auditLog.count();
    await expect(assign(tech1, created.id, tech1)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(assign(tech2, created.id, tech1)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await rowOf(created.id)).toMatchObject({ status: "new", assigneeId: null });
    expect(await db.auditLog.count()).toBe(rows);
  });

  it("cannot touch another organization's work order, in either direction, and writes no audit record", async () => {
    const a = await make(adminA, "Заявка A");
    const b = await make(adminB, "Заявка B");
    const rows = await db.auditLog.count();
    await expect(assign(adminA, b.id, tech1)).rejects.toBeInstanceOf(NotFoundError);
    await expect(assign(adminA, b.id, techB)).rejects.toBeInstanceOf(NotFoundError);
    await expect(assign(adminB, a.id, techB)).rejects.toBeInstanceOf(NotFoundError);
    await expect(assign(adminB, a.id, tech1)).rejects.toBeInstanceOf(NotFoundError);
    await expect(assign(adminA, "oops", tech1)).rejects.toBeInstanceOf(NotFoundError);
    expect(await rowOf(a.id)).toMatchObject({ status: "new", assigneeId: null });
    expect(await rowOf(b.id)).toMatchObject({ status: "new", assigneeId: null });
    expect(await db.auditLog.count()).toBe(rows);
  });
});

describe("assignment audit", () => {
  it("records assign and reassign with the status and the assignee before and after, by the actor", async () => {
    const created = await make(adminA, "Не холодит");
    await assign(dispatcherA, created.id, tech1);
    await assign(adminA, created.id, tech2);
    const [, assignRow, reassignRow] = await db.auditLog.findMany({
      where: { entityId: created.id },
      orderBy: { createdAt: "asc" },
    });
    expect(assignRow).toMatchObject({
      action: "assign",
      actorUserId: dispatcherA.userId,
      organizationId: adminA.organizationId,
      entityType: "work_order",
      before: { status: "new", assigneeId: null },
      after: { status: "assigned", assigneeId: tech1.userId },
    });
    expect(reassignRow).toMatchObject({
      action: "reassign",
      actorUserId: adminA.userId,
      before: { status: "assigned", assigneeId: tech1.userId },
      after: { status: "assigned", assigneeId: tech2.userId },
    });
  });

  it("rolls back the assignment when the audit record cannot be written", async () => {
    const created = await make(adminA, "Не холодит");
    await installFailureTrigger("audit-insert");
    await expect(assign(adminA, created.id, tech1)).rejects.toThrow();
    await dropFailureTriggers();
    expect(await rowOf(created.id)).toMatchObject({ status: "new", assigneeId: null });
    expect(await auditActions(created.id)).toEqual(["create"]);
    expect(await numbersOf(tech1)).toEqual([]);
    await expect(assign(adminA, created.id, tech1)).resolves.toMatchObject({ status: "assigned" });
  });

  it("rolls back a reassignment when the audit record cannot be written", async () => {
    const created = await make(adminA, "Не холодит");
    await assign(adminA, created.id, tech1);
    await installFailureTrigger("audit-insert");
    await expect(assign(adminA, created.id, tech2)).rejects.toThrow();
    await dropFailureTriggers();
    expect(await rowOf(created.id)).toMatchObject({ status: "assigned", assigneeId: tech1.userId });
    expect(await auditActions(created.id)).toEqual(["create", "assign"]);
  });

  it("leaves neither the assignment nor an audit record when the commit itself fails", async () => {
    const created = await make(adminA, "Не холодит");
    await installFailureTrigger("commit", "work_order");
    await expect(assign(adminA, created.id, tech1)).rejects.toThrow();
    await dropFailureTriggers();
    expect(await rowOf(created.id)).toMatchObject({ status: "new", assigneeId: null });
    expect(await auditActions(created.id)).toEqual(["create"]);
  });
});

/**
 * Forces two operations to reach their UPDATE at the same moment on a real Postgres: a transaction holds the
 * row lock while both operations read the same state and queue on the lock; releasing it lets them run one after
 * the other, so the second one's WHERE clause is evaluated against the committed result of the first.
 */
async function collide<A, B>(id: string, first: () => Promise<A>, second: () => Promise<B>) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let locked!: () => void;
  const lockTaken = new Promise<void>((resolve) => (locked = resolve));
  const holder = db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM work_order WHERE id = ${id}::uuid FOR UPDATE`;
      locked();
      await held;
    },
    { timeout: 30_000 },
  );
  await lockTaken;
  const results = Promise.allSettled([first(), second()]);
  // Wait until both operations are blocked on the lock (their reads do not block).
  for (let i = 0; i < 100; i++) {
    const [row] = await db.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting FROM pg_stat_activity
      WHERE wait_event_type = 'Lock' AND datname = current_database()`;
    if ((row?.waiting ?? 0) >= 2) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  release();
  await holder;
  return results;
}

describe("assignment and cancellation do not race (conditional update, loser gets 409)", () => {
  it("assign vs cancel on a new work order: exactly one wins, the other gets a 409, nothing is overwritten", async () => {
    const created = await make(adminA, "Не холодит");
    const [assigned, cancelled] = await collide(
      created.id,
      () => assign(dispatcherA, created.id, tech1),
      () => cancelWorkOrder(adminA, created.id, { reason: "Клиент отказался" }),
    );
    const finalRow = await rowOf(created.id);
    const actions = await auditActions(created.id);
    expect([assigned.status, cancelled.status].sort()).toEqual(["fulfilled", "rejected"]);
    if (assigned.status === "fulfilled") {
      expect(cancelled).toMatchObject({ status: "rejected", reason: { status: 409, code: "work_order_changed" } });
      expect(finalRow).toMatchObject({ status: "assigned", assigneeId: tech1.userId, cancelReason: null });
      expect(actions).toEqual(["create", "assign"]);
    } else {
      expect(assigned).toMatchObject({
        status: "rejected",
        reason: { status: 409, code: "invalid_status_transition" },
      });
      expect(finalRow).toMatchObject({ status: "cancelled", assigneeId: null, cancelReason: "Клиент отказался" });
      expect(actions).toEqual(["create", "cancel"]);
    }
  });

  it("reassignment vs cancel on an assigned work order: exactly one wins", async () => {
    const created = await make(adminA, "Не холодит");
    await assign(adminA, created.id, tech1);
    const [moved, cancelled] = await collide(
      created.id,
      () => assign(dispatcherA, created.id, tech2),
      () => cancelWorkOrder(adminA, created.id, { reason: "Отмена" }),
    );
    expect([moved.status, cancelled.status].sort()).toEqual(["fulfilled", "rejected"]);
    const finalRow = await rowOf(created.id);
    if (moved.status === "fulfilled") {
      // The cancellation was built on the old assignee, so it loses instead of recording a stale "before".
      expect(cancelled).toMatchObject({ reason: { status: 409, code: "work_order_changed" } });
      expect(finalRow).toMatchObject({ status: "assigned", assigneeId: tech2.userId });
      expect(await auditActions(created.id)).toEqual(["create", "assign", "reassign"]);
    } else {
      expect(moved).toMatchObject({ reason: { status: 409, code: "invalid_status_transition" } });
      expect(finalRow).toMatchObject({ status: "cancelled", assigneeId: tech1.userId });
      expect(await auditActions(created.id)).toEqual(["create", "assign", "cancel"]);
    }
  });

  it("two dispatchers assigning different technicians at once: one wins, the loser gets a 409 and does not overwrite", async () => {
    const created = await make(adminA, "Не холодит");
    const [a, b] = await collide(
      created.id,
      () => assign(adminA, created.id, tech1),
      () => assign(dispatcherA, created.id, tech2),
    );
    expect([a.status, b.status].sort()).toEqual(["fulfilled", "rejected"]);
    const loser = a.status === "rejected" ? a : b;
    expect(loser).toMatchObject({ reason: { status: 409, code: "work_order_changed" } });
    const winnerId = a.status === "fulfilled" ? tech1.userId : tech2.userId;
    expect(await rowOf(created.id)).toMatchObject({ status: "assigned", assigneeId: winnerId });
    expect(await auditActions(created.id)).toEqual(["create", "assign"]);
  });

  it("two simultaneous assignments of the same technician: one writes, the other gets a 409 (no duplicate audit)", async () => {
    const created = await make(adminA, "Не холодит");
    const [a, b] = await collide(
      created.id,
      () => assign(adminA, created.id, tech1),
      () => assign(dispatcherA, created.id, tech1),
    );
    expect([a.status, b.status].sort()).toEqual(["fulfilled", "rejected"]);
    expect(await auditActions(created.id)).toEqual(["create", "assign"]);
  });

  it("without any forcing, repeated free races never lose an update and always agree with the audit trail", async () => {
    for (let i = 0; i < 12; i++) {
      const created = await make(adminA, `Гонка ${i}`);
      const [assigned, cancelled] = await Promise.allSettled([
        assign(dispatcherA, created.id, tech1),
        cancelWorkOrder(adminA, created.id, { reason: "Отмена" }),
      ]);
      const finalRow = await rowOf(created.id);
      const actions = await auditActions(created.id);
      // Every fulfilled operation is in the audit trail and in the final state; every rejected one is a 409.
      expect(actions.includes("assign")).toBe(assigned.status === "fulfilled");
      expect(actions.includes("cancel")).toBe(cancelled.status === "fulfilled");
      expect(finalRow.status === "cancelled").toBe(cancelled.status === "fulfilled");
      expect(finalRow.assigneeId === tech1.userId).toBe(assigned.status === "fulfilled");
      for (const result of [assigned, cancelled]) {
        if (result.status === "rejected") expect(result.reason).toBeInstanceOf(ConflictError);
      }
      expect([assigned.status, cancelled.status]).toContain("fulfilled");
      // A cancellation can never come before an assignment that succeeded.
      if (actions.includes("assign") && actions.includes("cancel"))
        expect(actions).toEqual(["create", "assign", "cancel"]);
    }
  });
});

describe("technician: my work orders", () => {
  it("shows a technician only the work orders assigned to them, also with two technicians in one organization", async () => {
    const a = await make(adminA, "Для первого");
    const b = await make(adminA, "Для второго");
    const c = await make(adminA, "Ничья");
    const d = await make(adminA, "Тоже для первого");
    await assign(adminA, a.id, tech1);
    await assign(adminA, b.id, tech2);
    await assign(adminA, d.id, tech1);
    expect(await numbersOf(tech1)).toEqual([d.number, a.number]);
    expect(await numbersOf(tech2)).toEqual([b.number]);
    expect(await numbersOf(techB)).toEqual([]);
    expect((await listMyWorkOrders(tech1)).total).toBe(2);
    expect(c.number).toBeTruthy();
  });

  it("shows active work orders first, then cancelled ones with their status, newest first inside each group", async () => {
    const made = [];
    for (let i = 1; i <= 5; i++) made.push(await make(adminA, `Заявка ${i}`));
    for (const order of made) await assign(adminA, order.id, tech1);
    await cancelWorkOrder(adminA, made[1]!.id, { reason: "Клиент отказался" }); // WO-0002
    await cancelWorkOrder(adminA, made[3]!.id, { reason: "Дубликат" }); // WO-0004
    const list = (await listMyWorkOrders(tech1)).items;
    expect(list.map((w) => w.number)).toEqual(["WO-0005", "WO-0003", "WO-0001", "WO-0004", "WO-0002"]);
    expect(list.map((w) => w.status)).toEqual(["assigned", "assigned", "assigned", "cancelled", "cancelled"]);
    expect(list[3]).toMatchObject({ cancelReason: "Дубликат", assigneeId: tech1.userId });
  });

  it("pages through the active and the finished group as one list", async () => {
    const orders = [];
    for (let i = 1; i <= 9; i++) orders.push(await make(adminA, `Заявка ${i}`));
    for (const order of orders) await assign(adminA, order.id, tech1);
    for (const order of [orders[0]!, orders[2]!, orders[4]!, orders[6]!])
      await cancelWorkOrder(adminA, order.id, { reason: "Отмена" });
    const pages = [];
    for (const page of [1, 2, 3, 4]) pages.push(await listMyWorkOrders(tech1, { page, pageSize: 4 }));
    expect(pages.map((p) => p.items.length)).toEqual([4, 4, 1, 0]);
    expect(pages[0]).toMatchObject({ total: 9, pageCount: 3 });
    const all = pages.flatMap((p) => p.items);
    expect(new Set(all.map((w) => w.id)).size).toBe(9);
    expect(all.map((w) => w.status === "cancelled")).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
      true,
      true,
      true,
    ]);
  });

  it("falls back to the first page for junk paging", async () => {
    const created = await make(adminA, "Заявка");
    await assign(adminA, created.id, tech1);
    expect((await listMyWorkOrders(tech1, { page: "x", pageSize: "0" })).items).toHaveLength(1);
  });

  it("reflects a change of technician at once in the lists of both technicians", async () => {
    const created = await make(adminA, "Не холодит");
    await assign(adminA, created.id, tech1);
    expect(await numbersOf(tech1)).toEqual([created.number]);
    expect(await numbersOf(tech2)).toEqual([]);
    await assign(dispatcherA, created.id, tech2);
    expect(await numbersOf(tech1)).toEqual([]);
    expect(await numbersOf(tech2)).toEqual([created.number]);
    // The previous technician no longer opens the card, the new one does.
    await expect(getWorkOrder(tech1, created.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getWorkOrder(tech2, created.id)).resolves.toMatchObject({ id: created.id });
  });

  it("does not show an unassigned or another technician's work order, and the 404 is indistinguishable from a nonexistent id", async () => {
    const unassigned = await make(adminA, "Ничья");
    const others = await make(adminA, "Чужая");
    await assign(adminA, others.id, tech2);
    const foreignOrg = await make(adminB, "Другая организация");
    await assign(adminB, foreignOrg.id, techB);
    const mine = await make(adminA, "Моя");
    await assign(adminA, mine.id, tech1);

    await expect(getWorkOrder(tech1, mine.id)).resolves.toMatchObject({ id: mine.id, assigneeId: tech1.userId });
    const errors = await Promise.all(
      [unassigned.id, others.id, foreignOrg.id, "019a0000-0000-7000-8000-000000000000", "oops"].map((id) =>
        errorOf(getWorkOrder(tech1, id)),
      ),
    );
    for (const error of errors) {
      expect(error).toBeInstanceOf(NotFoundError);
      expect(error).toMatchObject({ status: 404, code: "not_found" });
    }
    expect(new Set(errors.map((e) => JSON.stringify({ c: e.code, m: e.message, s: e.status, f: e.fields }))).size).toBe(
      1,
    );
  });

  it("keeps a cancelled work order openable for its technician, marked as cancelled with the reason", async () => {
    const created = await make(adminA, "Не холодит");
    await assign(adminA, created.id, tech1);
    await cancelWorkOrder(adminA, created.id, { reason: "Клиент отказался" });
    await expect(getWorkOrder(tech1, created.id)).resolves.toMatchObject({
      status: "cancelled",
      cancelReason: "Клиент отказался",
    });
    expect(await numbersOf(tech1)).toEqual([created.number]);
  });

  it("never shows another organization's work order even if its assignee points at this technician (organization filter)", async () => {
    const foreignOrg = await make(adminB, "Другая организация");
    // Corrupted data on purpose: a work order of organization B whose assignee is a user of organization A.
    await db.workOrder.update({ where: { id: foreignOrg.id }, data: { assigneeId: tech1.userId, status: "assigned" } });
    expect(await numbersOf(tech1)).toEqual([]);
    await expect(getWorkOrder(tech1, foreignOrg.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("gives a technician nothing else: no list of all work orders, no creating, cancelling or assigning", async () => {
    const created = await make(adminA, "Моя");
    await assign(adminA, created.id, tech1);
    const rows = await db.auditLog.count();
    await expect(listWorkOrders(tech1)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createWorkOrder(tech1, { locationId: locationA, title: "Нельзя" })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(cancelWorkOrder(tech1, created.id, { reason: "Нельзя" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(assign(tech1, created.id, tech1)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await rowOf(created.id)).toMatchObject({ status: "assigned", assigneeId: tech1.userId, cancelReason: null });
    expect(await db.auditLog.count()).toBe(rows);
  });

  it("is not available to admin and dispatcher (they have the full list instead)", async () => {
    await expect(listMyWorkOrders(adminA)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listMyWorkOrders(dispatcherA)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("lets admin and dispatcher still read every work order of their organization, and nothing of another one", async () => {
    const a = await make(adminA, "Заявка A");
    const b = await make(adminB, "Заявка B");
    await assign(adminA, a.id, tech1);
    await expect(getWorkOrder(dispatcherA, a.id)).resolves.toMatchObject({ id: a.id });
    await expect(getWorkOrder(adminA, b.id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await listWorkOrders(adminA)).items.map((w) => w.id)).toEqual([a.id]);
  });
});
