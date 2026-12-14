import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { archiveAsset, createAsset } from "@/modules/assets";
import { createCustomer } from "@/modules/customers";
import { archiveLocation, createLocation } from "@/modules/locations";
import { contextFor, dropFailureTriggers, installFailureTrigger, seedDemoWorld } from "../../../tests/helpers";
import { cancelWorkOrder, createWorkOrder, getWorkOrder, listWorkOrders } from "./service";
import { OPEN_STATUSES, WORK_ORDER_STATUSES } from "./status";

let adminA: AuthContext;
let dispatcherA: AuthContext;
let technicianA: AuthContext;
let adminB: AuthContext;
let customerA: string;
let locationA: string;
let locationA2: string;
let assetA: string; // in locationA
let assetA2: string; // in locationA2
let locationB: string;
let assetB: string;

beforeEach(async () => {
  const world = await seedDemoWorld();
  adminA = await contextFor(world.email(world.orgA, "admin"));
  dispatcherA = await contextFor(world.email(world.orgA, "dispatcher"));
  technicianA = await contextFor(world.email(world.orgA, "technician"));
  adminB = await contextFor(world.email(world.orgB, "admin"));
  customerA = (await createCustomer(adminA, { name: "Сеть A" })).id;
  const customerB = (await createCustomer(adminB, { name: "Сеть B" })).id;
  const site = (customerId: string, name: string) => ({ customerId, name, address: "г. Алматы, ул. Абая 1" });
  locationA = (await createLocation(adminA, site(customerA, "Магазин A1"))).id;
  locationA2 = (await createLocation(adminA, site(customerA, "Магазин A2"))).id;
  locationB = (await createLocation(adminB, site(customerB, "Магазин B1"))).id;
  const asset = (ctx: AuthContext, locationId: string, name: string) =>
    createAsset(ctx, { locationId, name, category: "refrigeration" }).then((a) => a.id);
  assetA = await asset(adminA, locationA, "Витрина A1");
  assetA2 = await asset(adminA, locationA2, "Витрина A2");
  assetB = await asset(adminB, locationB, "Витрина B1");
});

afterEach(dropFailureTriggers);

const input = (locationId: string, title: string, extra: Record<string, unknown> = {}) => ({
  locationId,
  title,
  ...extra,
});
const make = (ctx: AuthContext, locationId: string, title: string, extra = {}) =>
  createWorkOrder(ctx, input(locationId, title, extra));
const titles = async (ctx: AuthContext, query = {}) => (await listWorkOrders(ctx, query)).items.map((w) => w.title);
const numbers = async (ctx: AuthContext, query = {}) =>
  (await listWorkOrders(ctx, { pageSize: 100, ...query })).items.map((w) => w.number);
const errorOf = async (promise: Promise<unknown>) =>
  (await promise.catch((e: unknown) => e)) as Error & { code?: string; fields?: unknown };
const auditRows = () => db.auditLog.findMany({ where: { entityType: "work_order" }, orderBy: { createdAt: "asc" } });
const setStatus = (id: string, status: "new" | "assigned" | "in_progress" | "completed" | "cancelled") =>
  db.workOrder.update({ where: { id }, data: { status } });
const seq = async (ctx: AuthContext) =>
  (await db.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).woSeq;

describe("work order permissions", () => {
  it("lets admin and dispatcher create, read and cancel", async () => {
    const created = await make(dispatcherA, locationA, "Не холодит");
    await expect(getWorkOrder(adminA, created.id)).resolves.toMatchObject({ id: created.id });
    await expect(listWorkOrders(dispatcherA)).resolves.toMatchObject({ total: 1 });
    await expect(cancelWorkOrder(adminA, created.id, { reason: "Дубликат" })).resolves.toMatchObject({
      status: "cancelled",
    });
    await expect(make(adminA, locationA, "Шумит компрессор")).resolves.toBeTruthy();
  });

  it("gives a technician no access to the full list, and no view of a work order that is not assigned to them", async () => {
    const created = await make(adminA, locationA, "Не холодит");
    const audits = await db.auditLog.count();
    await expect(listWorkOrders(technicianA)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getWorkOrder(technicianA, created.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(make(technicianA, locationA, "Нельзя")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(cancelWorkOrder(technicianA, created.id, { reason: "Нельзя" })).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.workOrder.count()).toBe(1);
    expect((await getWorkOrder(adminA, created.id)).status).toBe("new");
    expect(await db.auditLog.count()).toBe(audits);
    expect(await seq(adminA)).toBe(1);
  });
});

describe("work order validation", () => {
  it("requires location and title with stable codes", async () => {
    const error = await errorOf(createWorkOrder(adminA, {}));
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.fields).toEqual({ locationId: ["invalid_id"], title: ["required"] });
  });

  it("rejects a short title, a long title, an unknown priority and malformed ids", async () => {
    expect((await errorOf(make(adminA, locationA, "ab"))).fields).toEqual({ title: ["too_short"] });
    expect((await errorOf(make(adminA, locationA, "x".repeat(201)))).fields).toEqual({ title: ["too_long"] });
    expect((await errorOf(make(adminA, locationA, "Заявка", { priority: "urgent" }))).fields).toEqual({
      priority: ["invalid_priority"],
    });
    expect((await errorOf(make(adminA, "nope", "Заявка", { assetId: "nope" }))).fields).toEqual({
      locationId: ["invalid_id"],
      assetId: ["invalid_id"],
    });
    expect(await db.workOrder.count()).toBe(0);
    expect(await seq(adminA)).toBe(0);
  });

  it("defaults the priority to normal, turns empty optional fields into null and trims", async () => {
    const created = await make(adminA, locationA, "  Не холодит  ", { assetId: "", description: "   ", priority: "" });
    expect(created).toMatchObject({
      title: "Не холодит",
      description: null,
      assetId: null,
      priority: "normal",
      status: "new",
    });
  });

  it("accepts every priority", async () => {
    for (const priority of ["low", "normal", "high", "emergency"]) {
      await expect(make(adminA, locationA, `Заявка ${priority}`, { priority })).resolves.toMatchObject({ priority });
    }
  });
});

describe("creating a work order", () => {
  it("creates it as new with number WO-0001, then WO-0002, with the location, customer and asset resolved", async () => {
    const first = await make(adminA, locationA, "Не холодит", {
      assetId: assetA,
      priority: "high",
      description: "Температура +9",
    });
    const second = await make(adminA, locationA, "Шумит");
    expect(first).toMatchObject({
      number: "WO-0001",
      status: "new",
      priority: "high",
      description: "Температура +9",
      locationId: locationA,
      locationName: "Магазин A1",
      customerId: customerA,
      customerName: "Сеть A",
      assetId: assetA,
      assetName: "Витрина A1",
      cancelReason: null,
      cancelledAt: null,
    });
    expect(second.number).toBe("WO-0002");
    const stored = await db.workOrder.findUniqueOrThrow({ where: { id: first.id } });
    expect(stored.organizationId).toBe(adminA.organizationId);
    expect(await seq(adminA)).toBe(2);
  });

  it("numbers every organization separately", async () => {
    await make(adminA, locationA, "Заявка A1");
    await make(adminA, locationA, "Заявка A2");
    const b = await make(adminB, locationB, "Заявка B1");
    expect(b.number).toBe("WO-0001");
    expect(await seq(adminB)).toBe(1);
  });

  it("ignores organizationId, number and status in the input", async () => {
    const created = await make(adminA, locationA, "Заявка", {
      organizationId: adminB.organizationId,
      number: 99,
      status: "completed",
    });
    expect(created).toMatchObject({ number: "WO-0001", status: "new" });
    expect((await db.workOrder.findUniqueOrThrow({ where: { id: created.id } })).organizationId).toBe(
      adminA.organizationId,
    );
  });

  it("formats numbers past 9999 without truncating", async () => {
    await db.organization.update({ where: { id: adminA.organizationId }, data: { woSeq: 9998 } });
    expect((await make(adminA, locationA, "Заявка 1")).number).toBe("WO-9999");
    expect((await make(adminA, locationA, "Заявка 2")).number).toBe("WO-10000");
  });
});

describe("the location and asset of a work order", () => {
  const noTrace = async () => {
    expect(await db.workOrder.count()).toBe(0);
    expect(await db.auditLog.count({ where: { entityType: "work_order" } })).toBe(0);
    expect(await seq(adminA)).toBe(0);
  };

  it("refuses another organization's location exactly like a missing one", async () => {
    const foreign = await errorOf(make(adminA, locationB, "Подмена"));
    const missing = await errorOf(make(adminA, "019a0000-0000-7000-8000-000000000000", "Подмена"));
    expect(foreign).toBeInstanceOf(ValidationError);
    expect(foreign.fields).toEqual({ locationId: ["location_not_found"] });
    expect(missing.fields).toEqual(foreign.fields);
    await noTrace();
  });

  it("refuses another organization's asset exactly like a missing one", async () => {
    const foreign = await errorOf(make(adminA, locationA, "Подмена", { assetId: assetB }));
    const missing = await errorOf(
      make(adminA, locationA, "Подмена", { assetId: "019a0000-0000-7000-8000-000000000000" }),
    );
    expect(foreign).toBeInstanceOf(ValidationError);
    expect(foreign.fields).toEqual({ assetId: ["asset_not_found"] });
    expect(missing.fields).toEqual(foreign.fields);
    await noTrace();
  });

  it("refuses an asset that belongs to another location, even of the same organization", async () => {
    const error = await errorOf(make(adminA, locationA, "Не тот объект", { assetId: assetA2 }));
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.fields).toEqual({ assetId: ["asset_location_mismatch"] });
    await noTrace();
    await expect(make(adminA, locationA2, "Тот объект", { assetId: assetA2 })).resolves.toMatchObject({
      assetId: assetA2,
    });
  });

  it("reports a foreign asset as not found even when its location also differs (no mismatch hint)", async () => {
    const error = await errorOf(make(adminA, locationA2, "Подмена", { assetId: assetB }));
    expect(error.fields).toEqual({ assetId: ["asset_not_found"] });
  });

  it("refuses an archived location and an archived asset", async () => {
    await archiveAsset(adminA, assetA);
    expect((await errorOf(make(adminA, locationA, "Заявка", { assetId: assetA }))).code).toBe("asset_archived");
    await archiveAsset(adminA, assetA2);
    await archiveLocation(adminA, locationA2);
    expect((await errorOf(make(adminA, locationA2, "Заявка"))).code).toBe("location_archived");
    expect((await errorOf(make(adminA, locationA2, "Заявка", { assetId: assetA2 }))).code).toBe("location_archived");
    await noTrace();
  });

  it("allows a work order for a location without an asset", async () => {
    await expect(make(adminA, locationA2, "Общий осмотр")).resolves.toMatchObject({ assetId: null, assetName: null });
  });
});

describe("work order numbering is atomic", () => {
  it("gives 20 parallel creations 20 unique numbers, without gaps or duplicates", async () => {
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => make(adminA, locationA, `Заявка ${i + 1}`)));
    const assigned = results.map((r) => Number(r.number.slice(3))).sort((a, b) => a - b);
    expect(assigned).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(new Set(results.map((r) => r.number)).size).toBe(20);
    expect(await db.workOrder.count()).toBe(20);
    expect(await seq(adminA)).toBe(20);
    expect(await db.auditLog.count({ where: { entityType: "work_order", action: "create" } })).toBe(20);
  });

  it("keeps two organizations independent while both create in parallel", async () => {
    const results = await Promise.all([
      ...Array.from({ length: 10 }, (_, i) => make(adminA, locationA, `A ${i}`)),
      ...Array.from({ length: 10 }, (_, i) => make(adminB, locationB, `B ${i}`)),
    ]);
    const of = (location: string) =>
      results
        .filter((r) => r.locationId === location)
        .map((r) => Number(r.number.slice(3)))
        .sort((a, b) => a - b);
    const expected = Array.from({ length: 10 }, (_, i) => i + 1);
    expect(of(locationA)).toEqual(expected);
    expect(of(locationB)).toEqual(expected);
  });

  it("does not use up a number when the audit record cannot be written", async () => {
    await make(adminA, locationA, "Первая");
    await installFailureTrigger("audit-insert");
    await expect(make(adminA, locationA, "Упадёт")).rejects.toThrow();
    expect(await seq(adminA)).toBe(1);
    expect(await db.workOrder.count()).toBe(1);
    await dropFailureTriggers();
    expect((await make(adminA, locationA, "Вторая")).number).toBe("WO-0002");
    expect(await numbers(adminA)).toEqual(["WO-0002", "WO-0001"]);
  });

  it("does not use up a number when the commit itself fails", async () => {
    await installFailureTrigger("commit", "work_order");
    await expect(make(adminA, locationA, "Упадёт")).rejects.toThrow();
    await dropFailureTriggers();
    expect(await seq(adminA)).toBe(0);
    expect(await db.workOrder.count()).toBe(0);
    expect(await auditRows()).toHaveLength(0);
    expect((await make(adminA, locationA, "Первая")).number).toBe("WO-0001");
  });

  it("leaves no gap when some of several creations fail", async () => {
    await make(adminA, locationA, "Первая");
    await make(adminA, locationA, "Вторая");
    await installFailureTrigger("audit-insert");
    await expect(make(adminA, locationA, "Упадёт 1")).rejects.toThrow();
    await expect(make(adminA, locationA, "Упадёт 2")).rejects.toThrow();
    await dropFailureTriggers();
    await make(adminA, locationA, "Третья");
    expect(await numbers(adminA)).toEqual(["WO-0003", "WO-0002", "WO-0001"]);
  });
});

describe("cancelling a work order", () => {
  it("cancels with a reason: terminal status, reason and time stored", async () => {
    const created = await make(adminA, locationA, "Не холодит");
    const cancelled = await cancelWorkOrder(dispatcherA, created.id, { reason: "  Клиент отказался  " });
    expect(cancelled).toMatchObject({ id: created.id, status: "cancelled", cancelReason: "Клиент отказался" });
    expect(cancelled.cancelledAt).toBeInstanceOf(Date);
    expect(await getWorkOrder(adminA, created.id)).toMatchObject({
      status: "cancelled",
      cancelReason: "Клиент отказался",
    });
  });

  it("requires a reason and changes nothing without one", async () => {
    const created = await make(adminA, locationA, "Не холодит");
    for (const bad of [{}, { reason: "" }, { reason: "   " }, { reason: null }]) {
      const error = await errorOf(cancelWorkOrder(adminA, created.id, bad));
      expect(error).toBeInstanceOf(ValidationError);
      expect(Object.keys(error.fields as object)).toEqual(["reason"]);
    }
    expect((await errorOf(cancelWorkOrder(adminA, created.id, { reason: "x".repeat(1001) }))).fields).toEqual({
      reason: ["too_long"],
    });
    expect((await getWorkOrder(adminA, created.id)).status).toBe("new");
    expect(await auditRows()).toHaveLength(1);
  });

  it("gives a clear 409 on a repeated cancellation, keeping the first reason and writing no second audit record", async () => {
    const created = await make(adminA, locationA, "Не холодит");
    const first = await cancelWorkOrder(adminA, created.id, { reason: "Первая причина" });
    const error = await errorOf(cancelWorkOrder(adminA, created.id, { reason: "Вторая причина" }));
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).toMatchObject({ status: 409, code: "already_cancelled" });
    const after = await getWorkOrder(adminA, created.id);
    expect(after.cancelReason).toBe("Первая причина");
    expect(after.cancelledAt).toEqual(first.cancelledAt);
    expect((await auditRows()).map((r) => r.action)).toEqual(["create", "cancel"]);
  });

  it("cannot cancel a completed work order (terminal)", async () => {
    const created = await make(adminA, locationA, "Не холодит");
    await setStatus(created.id, "completed");
    expect(await errorOf(cancelWorkOrder(adminA, created.id, { reason: "Поздно" }))).toMatchObject({
      status: 409,
      code: "invalid_status_transition",
    });
    expect((await getWorkOrder(adminA, created.id)).status).toBe("completed");
  });

  it("cancels from every open status (the service follows the transition table)", async () => {
    for (const status of OPEN_STATUSES) {
      const created = await make(adminA, locationA, `Из ${status}`);
      await setStatus(created.id, status);
      await expect(cancelWorkOrder(adminA, created.id, { reason: "Отмена" })).resolves.toMatchObject({
        status: "cancelled",
      });
    }
  });

  it("lets only one of two simultaneous cancellations succeed", async () => {
    const created = await make(adminA, locationA, "Не холодит");
    const results = await Promise.allSettled([
      cancelWorkOrder(adminA, created.id, { reason: "Причина 1" }),
      cancelWorkOrder(dispatcherA, created.id, { reason: "Причина 2" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rejected?.reason).toMatchObject({ code: "already_cancelled" });
    expect((await auditRows()).filter((r) => r.action === "cancel")).toHaveLength(1);
  });

  it("answers 404 for an unknown or non-uuid id", async () => {
    await expect(
      cancelWorkOrder(adminA, "019a0000-0000-7000-8000-000000000000", { reason: "Причина" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(cancelWorkOrder(adminA, "oops", { reason: "Причина" })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("rolls back when the audit record cannot be written, and the work order can be cancelled afterwards", async () => {
    const created = await make(adminA, locationA, "Не холодит");
    await installFailureTrigger("audit-insert");
    await expect(cancelWorkOrder(adminA, created.id, { reason: "Причина" })).rejects.toThrow();
    await dropFailureTriggers();
    expect(await getWorkOrder(adminA, created.id)).toMatchObject({
      status: "new",
      cancelReason: null,
      cancelledAt: null,
    });
    expect(await auditRows()).toHaveLength(1);
    await expect(cancelWorkOrder(adminA, created.id, { reason: "Причина" })).resolves.toMatchObject({
      status: "cancelled",
    });
  });

  it("rolls back when the commit fails: no cancelled status and no audit record", async () => {
    const created = await make(adminA, locationA, "Не холодит");
    await installFailureTrigger("commit", "work_order");
    await expect(cancelWorkOrder(adminA, created.id, { reason: "Причина" })).rejects.toThrow();
    await dropFailureTriggers();
    expect((await getWorkOrder(adminA, created.id)).status).toBe("new");
    expect(await auditRows()).toHaveLength(1);
  });
});

describe("audit trail of work orders", () => {
  it("records create with a null before and the full allow-listed after", async () => {
    const created = await make(dispatcherA, locationA, "Не холодит", {
      assetId: assetA,
      priority: "emergency",
      description: "Срочно",
    });
    const [row] = await auditRows();
    expect(row).toMatchObject({
      organizationId: adminA.organizationId,
      actorUserId: dispatcherA.userId,
      entityType: "work_order",
      entityId: created.id,
      action: "create",
      before: null,
      after: {
        number: "WO-0001",
        title: "Не холодит",
        description: "Срочно",
        priority: "emergency",
        status: "new",
        locationId: locationA,
        assetId: assetA,
        cancelReason: null,
        cancelledAt: null,
      },
    });
  });

  it("records cancel with the status transition and the reason", async () => {
    const created = await make(adminA, locationA, "Не холодит");
    await cancelWorkOrder(dispatcherA, created.id, { reason: "Клиент отказался" });
    const rows = await auditRows();
    expect(rows.map((r) => r.action)).toEqual(["create", "cancel"]);
    expect(rows[1]).toMatchObject({
      actorUserId: dispatcherA.userId,
      organizationId: adminA.organizationId,
      entityId: created.id,
      before: { status: "new", cancelReason: null, cancelledAt: null },
      after: { status: "cancelled", cancelReason: "Клиент отказался", cancelledAt: expect.any(String) },
    });
  });

  it("writes nothing for refused calls", async () => {
    const created = await make(adminA, locationA, "Не холодит");
    await make(adminA, locationB, "Чужой объект").catch(() => undefined);
    await cancelWorkOrder(technicianA, created.id, { reason: "Нет" }).catch(() => undefined);
    await cancelWorkOrder(adminB, created.id, { reason: "Чужая" }).catch(() => undefined);
    expect(await auditRows()).toHaveLength(1);
  });
});

describe("listing work orders", () => {
  beforeEach(async () => {
    await make(adminA, locationA, "Не холодит витрина", { assetId: assetA, priority: "high" }); // WO-0001
    await make(adminA, locationA2, "Шумит компрессор", { assetId: assetA2 }); // WO-0002
    await make(adminA, locationA, "Протечка 50% конденсата", { priority: "low" }); // WO-0003
    await make(adminA, locationA, "Плановое ТО_1", { priority: "emergency" }); // WO-0004
  });

  it("lists newest first and returns the formatted number", async () => {
    expect(await numbers(adminA)).toEqual(["WO-0004", "WO-0003", "WO-0002", "WO-0001"]);
  });

  it("filters by status, priority, customer, location and asset", async () => {
    const [first] = (await listWorkOrders(adminA, { q: "WO-0001" })).items;
    await cancelWorkOrder(adminA, first!.id, { reason: "Дубликат" });
    expect(await numbers(adminA, { status: "cancelled" })).toEqual(["WO-0001"]);
    expect(await numbers(adminA, { status: "new" })).toEqual(["WO-0004", "WO-0003", "WO-0002"]);
    expect(await numbers(adminA, { priority: "high" })).toEqual(["WO-0001"]);
    expect(await numbers(adminA, { priority: "normal" })).toEqual(["WO-0002"]);
    expect(await numbers(adminA, { customerId: customerA })).toHaveLength(4);
    expect(await numbers(adminA, { locationId: locationA2 })).toEqual(["WO-0002"]);
    expect(await numbers(adminA, { assetId: assetA })).toEqual(["WO-0001"]);
    expect(await numbers(adminA, { locationId: locationA, status: "new", priority: "low" })).toEqual(["WO-0003"]);
  });

  it("falls back to no filter for junk status, priority and paging, but rejects a malformed id", async () => {
    expect(await numbers(adminA, { status: "banana", priority: "urgent", page: "x", pageSize: "0" })).toHaveLength(4);
    await expect(listWorkOrders(adminA, { customerId: "junk" })).rejects.toBeInstanceOf(ValidationError);
    await expect(listWorkOrders(adminA, { locationId: "junk" })).rejects.toBeInstanceOf(ValidationError);
    await expect(listWorkOrders(adminA, { assetId: "junk" })).rejects.toBeInstanceOf(ValidationError);
  });

  it("searches by title, case-insensitively", async () => {
    expect(await titles(adminA, { q: "КОМПРЕССОР" })).toEqual(["Шумит компрессор"]);
    expect(await titles(adminA, { q: "  холодит " })).toEqual(["Не холодит витрина"]);
  });

  it("searches by number in several spellings", async () => {
    for (const q of ["WO-0003", "wo-0003", "WO0003", "wo0003", "0003", "3"]) {
      expect(await numbers(adminA, { q }), q).toContain("WO-0003");
    }
    expect(await numbers(adminA, { q: "WO-0003" })).toEqual(["WO-0003"]);
    expect(await numbers(adminA, { q: "WO-9999" })).toEqual([]);
  });

  it("treats % and _ in the search literally", async () => {
    expect(await titles(adminA, { q: "50%" })).toEqual(["Протечка 50% конденсата"]);
    expect(await titles(adminA, { q: "%" })).toEqual(["Протечка 50% конденсата"]);
    expect(await titles(adminA, { q: "ТО_1" })).toEqual(["Плановое ТО_1"]);
    expect(await titles(adminA, { q: "_" })).toEqual(["Плановое ТО_1"]);
    expect(await titles(adminA, { q: "ТО%1" })).toEqual([]);
    expect(await titles(adminA, { q: "\\" })).toEqual([]);
  });

  it("paginates on the server without overlap", async () => {
    for (let i = 5; i <= 25; i++) await make(adminA, locationA, `Заявка ${i}`);
    const page1 = await listWorkOrders(adminA, { pageSize: 10, page: 1 });
    const page3 = await listWorkOrders(adminA, { pageSize: 10, page: 3 });
    expect(page1).toMatchObject({ total: 25, pageCount: 3, page: 1 });
    expect(page1.items).toHaveLength(10);
    expect(page3.items).toHaveLength(5);
    const seen = new Set<string>();
    for (const page of [1, 2, 3]) {
      for (const w of (await listWorkOrders(adminA, { pageSize: 10, page })).items) seen.add(w.id);
    }
    expect(seen.size).toBe(25);
    expect((await listWorkOrders(adminA, { pageSize: 10, page: 9 })).items).toEqual([]);
    expect((await listWorkOrders(adminA, { pageSize: 10, q: "Заявка 1" })).total).toBe(10); // Заявка 10 ... Заявка 19
  });
});

describe("archiving is blocked by open work orders (ADR 0003: no cascade)", () => {
  it("refuses to archive an asset with an open work order, then allows it after cancelling", async () => {
    const created = await make(adminA, locationA, "Не холодит", { assetId: assetA });
    const error = await errorOf(archiveAsset(adminA, assetA));
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).toMatchObject({ status: 409, code: "asset_has_open_work_orders" });
    expect((await db.asset.findUniqueOrThrow({ where: { id: assetA } })).archivedAt).toBeNull();
    await cancelWorkOrder(adminA, created.id, { reason: "Отмена" });
    await expect(archiveAsset(adminA, assetA)).resolves.toMatchObject({ archivedAt: expect.any(Date) });
  });

  it("refuses to archive a location with an open work order (even without assets), then allows it after cancelling", async () => {
    const created = await make(adminA, locationA2, "Общий осмотр");
    await archiveAsset(adminA, assetA2);
    const error = await errorOf(archiveLocation(adminA, locationA2));
    expect(error).toMatchObject({ status: 409, code: "location_has_open_work_orders" });
    expect((await db.location.findUniqueOrThrow({ where: { id: locationA2 } })).archivedAt).toBeNull();
    await cancelWorkOrder(adminA, created.id, { reason: "Отмена" });
    await expect(archiveLocation(adminA, locationA2)).resolves.toMatchObject({ archivedAt: expect.any(Date) });
  });

  it("treats exactly the open statuses of the state machine as blocking", async () => {
    for (const status of WORK_ORDER_STATUSES) {
      const location = (
        await createLocation(adminA, {
          customerId: customerA,
          name: `Объект ${status}`,
          address: "г. Алматы, ул. Абая 1",
        })
      ).id;
      const asset = (await createAsset(adminA, { locationId: location, name: `Агрегат ${status}`, category: "hvac" }))
        .id;
      const order = await make(adminA, location, `Заявка ${status}`, { assetId: asset });
      await setStatus(order.id, status);
      const blocks = (OPEN_STATUSES as readonly string[]).includes(status);

      const assetResult = await errorOf(archiveAsset(adminA, asset));
      expect(assetResult.code === "asset_has_open_work_orders", `asset, ${status}`).toBe(blocks);
      if (blocks) {
        // Archive the asset by closing the order first, then reopen it to test the location guard on its own.
        await setStatus(order.id, "cancelled");
        await archiveAsset(adminA, asset);
        await setStatus(order.id, status);
        expect((await errorOf(archiveLocation(adminA, location))).code, `location, ${status}`).toBe(
          "location_has_open_work_orders",
        );
      } else {
        expect(await archiveLocation(adminA, location).catch((e: unknown) => e), `location, ${status}`).toMatchObject({
          archivedAt: expect.any(Date),
        });
      }
    }
  });

  it("is not affected by another organization's open work orders", async () => {
    await make(adminB, locationB, "Заявка B", { assetId: assetB });
    await expect(archiveAsset(adminA, assetA)).resolves.toMatchObject({ archivedAt: expect.any(Date) });
  });
});

describe("work orders: tenant isolation", () => {
  it("lists only the caller's work orders, also with search, filters and foreign ids", async () => {
    const a = await make(adminA, locationA, "Заявка A");
    const b = await make(adminB, locationB, "Заявка B", { assetId: assetB });
    expect(await titles(adminA)).toEqual(["Заявка A"]);
    expect(await titles(adminB)).toEqual(["Заявка B"]);
    expect((await listWorkOrders(adminA)).total).toBe(1);
    expect(await titles(adminA, { q: "Заявка B" })).toEqual([]);
    expect(await titles(adminA, { q: "WO-0001" })).toEqual(["Заявка A"]);
    expect((await listWorkOrders(adminA, { locationId: locationB })).items).toEqual([]);
    expect((await listWorkOrders(adminA, { assetId: assetB })).items).toEqual([]);
    expect((await listWorkOrders(adminA, { status: "cancelled" })).items).toEqual([]);
    const customerB = (await db.location.findUniqueOrThrow({ where: { id: locationB } })).customerId;
    expect((await listWorkOrders(adminA, { customerId: customerB })).items).toEqual([]);
    expect(a.number).toBe(b.number); // both WO-0001: the number is unique per organization only
  });

  it("getWorkOrder answers 404 for another organization's work order", async () => {
    const b = await make(adminB, locationB, "Секрет B");
    await expect(getWorkOrder(adminA, b.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("createWorkOrder cannot use another organization's location or asset", async () => {
    await expect(make(adminA, locationB, "Подмена")).rejects.toBeInstanceOf(ValidationError);
    await expect(make(adminA, locationA, "Подмена", { assetId: assetB })).rejects.toBeInstanceOf(ValidationError);
  });

  it("cancelWorkOrder cannot touch another organization's work order, and writes no audit record", async () => {
    const b = await make(adminB, locationB, "Неприкосновенная");
    const audits = await db.auditLog.count();
    await expect(cancelWorkOrder(adminA, b.id, { reason: "Взлом" })).rejects.toBeInstanceOf(NotFoundError);
    expect(await getWorkOrder(adminB, b.id)).toMatchObject({ status: "new", cancelReason: null });
    expect(await db.auditLog.count()).toBe(audits);
  });
});
