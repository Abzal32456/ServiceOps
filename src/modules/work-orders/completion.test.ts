import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { ConflictError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { createAsset } from "@/modules/assets";
import { createCustomer } from "@/modules/customers";
import { createLocation } from "@/modules/locations";
import { collide, contextFor, dropFailureTriggers, installFailureTrigger, seedDemoWorld } from "../../../tests/helpers";
import {
  assignWorkOrder,
  cancelWorkOrder,
  completeWorkOrder,
  createWorkOrder,
  getWorkOrder,
  listMyWorkOrders,
  startWorkOrder,
} from "./service";

let adminA: AuthContext;
let dispatcherA: AuthContext;
let tech1: AuthContext;
let tech2: AuthContext;
let adminB: AuthContext;
let techB: AuthContext;
let locationA: string;
let assetA: string;
let locationB: string;

const technicianEmails = (spec: { users: { role: string; email: string }[] }) =>
  spec.users.filter((u) => u.role === "technician").map((u) => u.email);

beforeEach(async () => {
  const world = await seedDemoWorld();
  adminA = await contextFor(world.email(world.orgA, "admin"));
  dispatcherA = await contextFor(world.email(world.orgA, "dispatcher"));
  const [t1, t2] = technicianEmails(world.orgA);
  tech1 = await contextFor(t1!);
  tech2 = await contextFor(t2!);
  adminB = await contextFor(world.email(world.orgB, "admin"));
  techB = await contextFor(technicianEmails(world.orgB)[0]!);
  const customerA = (await createCustomer(adminA, { name: "Сеть A" })).id;
  const customerB = (await createCustomer(adminB, { name: "Сеть B" })).id;
  locationA = (
    await createLocation(adminA, { customerId: customerA, name: "Магазин A1", address: "г. Алматы, ул. Абая 1" })
  ).id;
  locationB = (
    await createLocation(adminB, { customerId: customerB, name: "Магазин B1", address: "г. Астана, ул. Сары-Арка 5" })
  ).id;
  assetA = (
    await createAsset(adminA, {
      locationId: locationA,
      name: "Витрина №1",
      category: "refrigeration",
      serialNumber: "SN-1",
    })
  ).id;
});

afterEach(dropFailureTriggers);

const make = (ctx: AuthContext, title: string) =>
  createWorkOrder(ctx, {
    locationId: ctx === adminB ? locationB : locationA,
    assetId: ctx === adminB ? null : assetA,
    title,
  });
const toAssigned = async (title: string, tech: AuthContext = tech1) => {
  const order = await make(adminA, title);
  await assignWorkOrder(dispatcherA, order.id, { assigneeId: tech.userId });
  return order;
};
const toStarted = async (title: string, tech: AuthContext = tech1) => {
  const order = await toAssigned(title, tech);
  await startWorkOrder(tech, order.id);
  return order;
};
const toCompleted = async (title: string, summary = "Заменён вентилятор, система работает") => {
  const order = await toStarted(title);
  await completeWorkOrder(tech1, order.id, { summary });
  return order;
};
const errorOf = async (promise: Promise<unknown>) =>
  (await promise.catch((e: unknown) => e)) as Error & { code?: string; fields?: unknown; status?: number };
const rowOf = (id: string) => db.workOrder.findUniqueOrThrow({ where: { id } });
const auditActions = async (id: string) =>
  (await db.auditLog.findMany({ where: { entityId: id }, orderBy: { createdAt: "asc" } })).map((r) => r.action);
const reportCount = (id: string) => db.report.count({ where: { workOrderId: id } });
const SUMMARY = "Заменён вентилятор, система работает";

describe("starting work", () => {
  it("lets the assigned technician start: assigned -> in_progress with the start time, and audits it", async () => {
    const order = await toAssigned("Не холодит");
    const started = await startWorkOrder(tech1, order.id);
    expect(started).toMatchObject({ status: "in_progress", assigneeId: tech1.userId });
    expect(started.startedAt).toBeInstanceOf(Date);
    expect(started.completedAt).toBeNull();
    const rows = await db.auditLog.findMany({ where: { entityId: order.id, action: "start" } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorUserId: tech1.userId,
      organizationId: tech1.organizationId,
      entityType: "work_order",
      before: { status: "assigned", assigneeId: tech1.userId, startedAt: null },
      after: { status: "in_progress", assigneeId: tech1.userId },
    });
    expect(await auditActions(order.id)).toEqual(["create", "assign", "start"]);
  });

  it("forbids admin and dispatcher (only a technician works a job) and changes nothing", async () => {
    const order = await toAssigned("Не холодит");
    const rows = await db.auditLog.count();
    await expect(startWorkOrder(adminA, order.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(startWorkOrder(dispatcherA, order.id)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await rowOf(order.id)).toMatchObject({ status: "assigned", startedAt: null });
    expect(await db.auditLog.count()).toBe(rows);
  });

  it("answers 404, identical to a missing id, for another technician of the same organization and for another organization", async () => {
    const order = await toAssigned("Не холодит");
    const unassigned = await make(adminA, "Ничья");
    const errors = await Promise.all(
      [
        startWorkOrder(tech2, order.id),
        startWorkOrder(techB, order.id),
        startWorkOrder(tech1, unassigned.id),
        startWorkOrder(tech1, "019a0000-0000-7000-8000-000000000000"),
        startWorkOrder(tech1, "oops"),
      ].map(errorOf),
    );
    for (const error of errors) expect(error).toBeInstanceOf(NotFoundError);
    expect(new Set(errors.map((e) => JSON.stringify([e.status, e.code, e.message, e.fields]))).size).toBe(1);
    expect(await rowOf(order.id)).toMatchObject({ status: "assigned", startedAt: null });
    expect(await rowOf(unassigned.id)).toMatchObject({ status: "new" });
  });

  it("is a 409 when the work order is already started, finished or cancelled", async () => {
    const started = await toStarted("Уже начата");
    expect(await errorOf(startWorkOrder(tech1, started.id))).toMatchObject({
      status: 409,
      code: "invalid_status_transition",
    });
    const done = await toCompleted("Выполнена");
    expect(await errorOf(startWorkOrder(tech1, done.id))).toMatchObject({
      status: 409,
      code: "invalid_status_transition",
    });
    const cancelled = await toAssigned("Отменённая");
    await cancelWorkOrder(adminA, cancelled.id, { reason: "Клиент отказался" });
    expect(await errorOf(startWorkOrder(tech1, cancelled.id))).toMatchObject({
      status: 409,
      code: "invalid_status_transition",
    });
    expect(await auditActions(started.id)).toEqual(["create", "assign", "start"]);
  });

  it("rolls back when the audit record cannot be written", async () => {
    const order = await toAssigned("Не холодит");
    await installFailureTrigger("audit-insert");
    await expect(startWorkOrder(tech1, order.id)).rejects.toThrow();
    await dropFailureTriggers();
    expect(await rowOf(order.id)).toMatchObject({ status: "assigned", startedAt: null });
    expect(await auditActions(order.id)).toEqual(["create", "assign"]);
    await expect(startWorkOrder(tech1, order.id)).resolves.toMatchObject({ status: "in_progress" });
  });
});

describe("completing", () => {
  it("lets the technician complete with a summary: completed, times, summary, report version 1, audit", async () => {
    const order = await toStarted("Не холодит");
    const done = await completeWorkOrder(tech1, order.id, { summary: `  ${SUMMARY}  ` });
    expect(done).toMatchObject({ status: "completed", completionSummary: SUMMARY, assigneeId: tech1.userId });
    expect(done.startedAt).toBeInstanceOf(Date);
    expect(done.completedAt).toBeInstanceOf(Date);
    expect(done.completedAt!.getTime()).toBeGreaterThanOrEqual(done.startedAt!.getTime());

    const reports = await db.report.findMany({ where: { workOrderId: order.id } });
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ version: 1, revokedAt: null, organizationId: adminA.organizationId });

    const rows = await db.auditLog.findMany({ where: { entityId: order.id }, orderBy: { createdAt: "asc" } });
    expect(rows.map((r) => r.action)).toEqual(["create", "assign", "start", "complete", "report_generate"]);
    expect(rows[3]).toMatchObject({
      actorUserId: tech1.userId,
      before: { status: "in_progress", completedAt: null, completionSummary: null },
      after: { status: "completed", completionSummary: SUMMARY },
    });
    expect(rows[4]).toMatchObject({ before: null, after: { reportVersion: 1, revokedAt: null } });
    // The public token never reaches the audit log.
    expect(JSON.stringify(rows)).not.toContain(reports[0]!.publicToken);
  });

  it("requires a summary: empty and blank are 'required', too short and too long are refused", async () => {
    const order = await toStarted("Не холодит");
    for (const summary of ["", "   ", undefined]) {
      expect((await errorOf(completeWorkOrder(tech1, order.id, { summary }))).fields).toEqual({
        summary: ["required"],
      });
    }
    expect((await errorOf(completeWorkOrder(tech1, order.id, { summary: "ок" }))).fields).toEqual({
      summary: ["too_short"],
    });
    expect((await errorOf(completeWorkOrder(tech1, order.id, { summary: "а".repeat(5001) }))).fields).toEqual({
      summary: ["too_long"],
    });
    expect((await errorOf(completeWorkOrder(tech1, order.id, {}))).fields).toEqual({ summary: ["required"] });
    expect(await rowOf(order.id)).toMatchObject({ status: "in_progress", completionSummary: null });
    expect(await reportCount(order.id)).toBe(0);
    await expect(completeWorkOrder(tech1, order.id, { summary: "а".repeat(5000) })).resolves.toMatchObject({
      status: "completed",
    });
  });

  it("forbids admin and dispatcher, and answers 404 to another technician or organization", async () => {
    const order = await toStarted("Не холодит");
    await expect(completeWorkOrder(adminA, order.id, { summary: SUMMARY })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(completeWorkOrder(dispatcherA, order.id, { summary: SUMMARY })).rejects.toBeInstanceOf(ForbiddenError);
    const errors = await Promise.all(
      [
        completeWorkOrder(tech2, order.id, { summary: SUMMARY }),
        completeWorkOrder(techB, order.id, { summary: SUMMARY }),
        completeWorkOrder(tech1, "019a0000-0000-7000-8000-000000000000", { summary: SUMMARY }),
      ].map(errorOf),
    );
    for (const error of errors) expect(error).toBeInstanceOf(NotFoundError);
    expect(await rowOf(order.id)).toMatchObject({ status: "in_progress" });
    expect(await reportCount(order.id)).toBe(0);
  });

  it("is a 409 unless the work order is in progress (not started, already completed, cancelled)", async () => {
    const assigned = await toAssigned("Не начата");
    expect(await errorOf(completeWorkOrder(tech1, assigned.id, { summary: SUMMARY }))).toMatchObject({
      status: 409,
      code: "invalid_status_transition",
    });
    const done = await toCompleted("Выполнена");
    expect(await errorOf(completeWorkOrder(tech1, done.id, { summary: "Другой текст работ" }))).toMatchObject({
      status: 409,
      code: "invalid_status_transition",
    });
    expect((await rowOf(done.id)).completionSummary).toBe(SUMMARY);
    const cancelled = await toStarted("Отменённая");
    await cancelWorkOrder(adminA, cancelled.id, { reason: "Клиент отказался" });
    expect(await errorOf(completeWorkOrder(tech1, cancelled.id, { summary: SUMMARY }))).toMatchObject({
      status: 409,
      code: "invalid_status_transition",
    });
    expect(await reportCount(assigned.id)).toBe(0);
    expect(await reportCount(cancelled.id)).toBe(0);
    expect(await reportCount(done.id)).toBe(1);
  });

  it("a completed work order is terminal and no operation changes it", async () => {
    const done = await toCompleted("Выполнена");
    const before = await rowOf(done.id);
    const rows = await db.auditLog.count();
    const attempts = [
      () => cancelWorkOrder(adminA, done.id, { reason: "Нельзя отменить" }),
      () => cancelWorkOrder(dispatcherA, done.id, { reason: "Нельзя отменить" }),
      () => assignWorkOrder(adminA, done.id, { assigneeId: tech2.userId }),
      () => assignWorkOrder(dispatcherA, done.id, { assigneeId: tech1.userId }),
      () => startWorkOrder(tech1, done.id),
      () => completeWorkOrder(tech1, done.id, { summary: "Ещё раз выполнено" }),
    ];
    for (const attempt of attempts) {
      expect(await errorOf(attempt())).toMatchObject({ status: 409, code: "invalid_status_transition" });
    }
    expect(await rowOf(done.id)).toEqual(before);
    expect(await db.auditLog.count()).toBe(rows);
    expect(await reportCount(done.id)).toBe(1);
  });

  it("rolls back everything when the audit record cannot be written", async () => {
    const order = await toStarted("Не холодит");
    await installFailureTrigger("audit-insert");
    await expect(completeWorkOrder(tech1, order.id, { summary: SUMMARY })).rejects.toThrow();
    await dropFailureTriggers();
    expect(await rowOf(order.id)).toMatchObject({ status: "in_progress", completedAt: null, completionSummary: null });
    expect(await reportCount(order.id)).toBe(0);
    expect(await auditActions(order.id)).toEqual(["create", "assign", "start"]);
  });

  it("rolls back the completion when only the report's audit record fails (all or nothing)", async () => {
    const order = await toStarted("Не холодит");
    await installFailureTrigger("audit-insert", "asset", "report_generate");
    await expect(completeWorkOrder(tech1, order.id, { summary: SUMMARY })).rejects.toThrow();
    await dropFailureTriggers();
    expect(await rowOf(order.id)).toMatchObject({ status: "in_progress", completedAt: null });
    expect(await reportCount(order.id)).toBe(0);
    expect(await auditActions(order.id)).toEqual(["create", "assign", "start"]);
  });

  it("rolls back when the commit itself fails after the report was inserted", async () => {
    const order = await toStarted("Не холодит");
    await installFailureTrigger("commit", "report");
    await expect(completeWorkOrder(tech1, order.id, { summary: SUMMARY })).rejects.toThrow();
    await dropFailureTriggers();
    expect(await rowOf(order.id)).toMatchObject({ status: "in_progress", completedAt: null });
    expect(await reportCount(order.id)).toBe(0);
    expect(await auditActions(order.id)).toEqual(["create", "assign", "start"]);
  });
});

describe("what each role sees of a finished job", () => {
  it("shows a technician the cancellation (status and time) but never the reason; dispatchers see the reason", async () => {
    const order = await toAssigned("Не холодит");
    await cancelWorkOrder(adminA, order.id, { reason: "Внутренняя причина: клиент не платит" });
    const seen = await getWorkOrder(tech1, order.id);
    expect(seen).toMatchObject({ status: "cancelled", cancelReason: null });
    expect(seen.cancelledAt).toBeInstanceOf(Date);
    const listed = (await listMyWorkOrders(tech1)).items.find((w) => w.id === order.id);
    expect(listed).toMatchObject({ status: "cancelled", cancelReason: null });
    expect(JSON.stringify([seen, listed])).not.toContain("не платит");
    expect(await getWorkOrder(adminA, order.id)).toMatchObject({
      cancelReason: "Внутренняя причина: клиент не платит",
    });
    expect(await getWorkOrder(dispatcherA, order.id)).toMatchObject({
      cancelReason: "Внутренняя причина: клиент не платит",
    });
  });

  it("keeps a completed work order in the technician's finished group, with the result, and shows the times to dispatchers", async () => {
    const active = await toStarted("Идёт");
    const done = await toCompleted("Выполнена");
    const list = (await listMyWorkOrders(tech1)).items;
    expect(list.map((w) => [w.id, w.status])).toEqual([
      [active.id, "in_progress"],
      [done.id, "completed"],
    ]);
    expect(list[1]).toMatchObject({ completionSummary: SUMMARY });
    expect(await getWorkOrder(tech1, done.id)).toMatchObject({ status: "completed", completionSummary: SUMMARY });
    const seenByDispatcher = await getWorkOrder(dispatcherA, done.id);
    expect(seenByDispatcher.startedAt).toBeInstanceOf(Date);
    expect(seenByDispatcher.completedAt).toBeInstanceOf(Date);
    // Another technician and another organization do not see it.
    await expect(getWorkOrder(tech2, done.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getWorkOrder(adminB, done.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("does not let a dispatcher reassign a job that is in progress (hypothesis, see PROGRESS)", async () => {
    const order = await toStarted("Идёт");
    expect(await errorOf(assignWorkOrder(dispatcherA, order.id, { assigneeId: tech2.userId }))).toMatchObject({
      status: 409,
      code: "invalid_status_transition",
    });
    expect(await rowOf(order.id)).toMatchObject({ status: "in_progress", assigneeId: tech1.userId });
    expect(await auditActions(order.id)).toEqual(["create", "assign", "start"]);
  });

  it("completing in organization B is independent of organization A", async () => {
    const orderB = await make(adminB, "Заявка B");
    await assignWorkOrder(adminB, orderB.id, { assigneeId: techB.userId });
    await startWorkOrder(techB, orderB.id);
    await completeWorkOrder(techB, orderB.id, { summary: "Работы выполнены в полном объёме" });
    expect(await db.report.count({ where: { organizationId: techB.organizationId } })).toBe(1);
    expect(await db.report.count({ where: { organizationId: tech1.organizationId } })).toBe(0);
  });
});

describe("start, completion and cancellation do not race (conditional update, loser gets 409)", () => {
  it("complete vs cancel on a job in progress: exactly one wins and the loser gets a 409", async () => {
    const order = await toStarted("Не холодит");
    const [completed, cancelled] = await collide(
      order.id,
      () => completeWorkOrder(tech1, order.id, { summary: SUMMARY }),
      () => cancelWorkOrder(adminA, order.id, { reason: "Клиент отказался" }),
    );
    expect([completed.status, cancelled.status].sort()).toEqual(["fulfilled", "rejected"]);
    const loser = completed.status === "rejected" ? completed : cancelled;
    expect(loser).toMatchObject({ reason: { status: 409, code: "invalid_status_transition" } });
    if (completed.status === "fulfilled") {
      expect(await rowOf(order.id)).toMatchObject({
        status: "completed",
        cancelReason: null,
        completionSummary: SUMMARY,
      });
      expect(await reportCount(order.id)).toBe(1);
      expect(await auditActions(order.id)).toEqual(["create", "assign", "start", "complete", "report_generate"]);
    } else {
      expect(await rowOf(order.id)).toMatchObject({ status: "cancelled", completionSummary: null, completedAt: null });
      expect(await reportCount(order.id)).toBe(0);
      expect(await auditActions(order.id)).toEqual(["create", "assign", "start", "cancel"]);
    }
  });

  it("two simultaneous completions (a double tap): one writes, the other gets a 409, exactly one report exists", async () => {
    const order = await toStarted("Не холодит");
    const [a, b] = await collide(
      order.id,
      () => completeWorkOrder(tech1, order.id, { summary: "Первый текст работ" }),
      () => completeWorkOrder(tech1, order.id, { summary: "Второй текст работ" }),
    );
    expect([a.status, b.status].sort()).toEqual(["fulfilled", "rejected"]);
    expect(a.status === "rejected" ? a : b).toMatchObject({
      reason: { status: 409, code: "invalid_status_transition" },
    });
    const winner = a.status === "fulfilled" ? "Первый текст работ" : "Второй текст работ";
    expect((await rowOf(order.id)).completionSummary).toBe(winner);
    expect(await reportCount(order.id)).toBe(1);
    expect(await auditActions(order.id)).toEqual(["create", "assign", "start", "complete", "report_generate"]);
  });

  it("start vs cancel on an assigned job: the loser gets a 409 and nothing is overwritten", async () => {
    const order = await toAssigned("Не холодит");
    const [started, cancelled] = await collide(
      order.id,
      () => startWorkOrder(tech1, order.id),
      () => cancelWorkOrder(adminA, order.id, { reason: "Клиент отказался" }),
    );
    expect([started.status, cancelled.status].sort()).toEqual(["fulfilled", "rejected"]);
    if (started.status === "fulfilled") {
      expect(cancelled).toMatchObject({ reason: { status: 409, code: "work_order_changed" } });
      expect(await rowOf(order.id)).toMatchObject({ status: "in_progress", cancelReason: null });
      expect(await auditActions(order.id)).toEqual(["create", "assign", "start"]);
    } else {
      expect(started).toMatchObject({ reason: { status: 409, code: "invalid_status_transition" } });
      expect(await rowOf(order.id)).toMatchObject({ status: "cancelled", startedAt: null });
      expect(await auditActions(order.id)).toEqual(["create", "assign", "cancel"]);
    }
  });

  it("start vs reassignment: the loser gets a 409; a job cannot be started by the technician who lost it", async () => {
    const order = await toAssigned("Не холодит");
    const [started, moved] = await collide(
      order.id,
      () => startWorkOrder(tech1, order.id),
      () => assignWorkOrder(dispatcherA, order.id, { assigneeId: tech2.userId }),
    );
    expect([started.status, moved.status].sort()).toEqual(["fulfilled", "rejected"]);
    if (started.status === "fulfilled") {
      expect(moved).toMatchObject({ reason: { status: 409, code: "invalid_status_transition" } });
      expect(await rowOf(order.id)).toMatchObject({ status: "in_progress", assigneeId: tech1.userId });
      expect(await auditActions(order.id)).toEqual(["create", "assign", "start"]);
    } else {
      expect(started).toMatchObject({ reason: { status: 409, code: "work_order_changed" } });
      expect(await rowOf(order.id)).toMatchObject({ status: "assigned", assigneeId: tech2.userId, startedAt: null });
      expect(await auditActions(order.id)).toEqual(["create", "assign", "reassign"]);
    }
  });

  it("two simultaneous starts: one writes, the other gets a 409", async () => {
    const order = await toAssigned("Не холодит");
    const [a, b] = await collide(
      order.id,
      () => startWorkOrder(tech1, order.id),
      () => startWorkOrder(tech1, order.id),
    );
    expect([a.status, b.status].sort()).toEqual(["fulfilled", "rejected"]);
    expect(await auditActions(order.id)).toEqual(["create", "assign", "start"]);
  });

  it("without forcing, repeated free races keep the state, the audit trail and the report count in agreement", async () => {
    for (let i = 0; i < 8; i++) {
      const order = await toStarted(`Гонка ${i}`);
      const [completed, cancelled] = await Promise.allSettled([
        completeWorkOrder(tech1, order.id, { summary: SUMMARY }),
        cancelWorkOrder(adminA, order.id, { reason: "Отмена" }),
      ]);
      const row = await rowOf(order.id);
      const actions = await auditActions(order.id);
      expect([completed.status, cancelled.status].filter((s) => s === "fulfilled")).toHaveLength(1);
      expect(row.status).toBe(completed.status === "fulfilled" ? "completed" : "cancelled");
      expect(actions.includes("complete")).toBe(completed.status === "fulfilled");
      expect(actions.includes("cancel")).toBe(cancelled.status === "fulfilled");
      expect(await reportCount(order.id)).toBe(completed.status === "fulfilled" ? 1 : 0);
      for (const result of [completed, cancelled]) {
        if (result.status === "rejected") expect(result.reason).toBeInstanceOf(ConflictError);
      }
    }
  });
});
