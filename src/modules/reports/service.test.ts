import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ReportDocument } from "@/components/reports/report-document";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { ConflictError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { createAsset, updateAsset } from "@/modules/assets";
import { createCustomer, updateCustomer } from "@/modules/customers";
import { createLocation, updateLocation } from "@/modules/locations";
import {
  assignWorkOrder,
  completeWorkOrder,
  createWorkOrder,
  startWorkOrder,
  WORK_ORDER_PRIORITIES,
} from "@/modules/work-orders";
import { collide, contextFor, dropFailureTriggers, installFailureTrigger, seedDemoWorld } from "../../../tests/helpers";
import { createReportVersion, getPublicReport, listReports, regenerateReport, revokeReport } from "./service";
import { reportSnapshot } from "./schema";

let adminA: AuthContext;
let dispatcherA: AuthContext;
let tech1: AuthContext;
let tech2: AuthContext;
let adminB: AuthContext;
let dispatcherB: AuthContext;
let techB: AuthContext;
let customerA: string;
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
  dispatcherB = await contextFor(world.email(world.orgB, "dispatcher"));
  techB = await contextFor(technicianEmails(world.orgB)[0]!);
  customerA = (
    await createCustomer(adminA, {
      name: "Сеть Магнит",
      contactName: "Секретный Контакт",
      phone: "+7 701 555 01 02",
      email: "private.contact@customer.test",
      notes: "ВНУТРЕННЯЯ ЗАМЕТКА о клиенте",
    })
  ).id;
  const customerB = (await createCustomer(adminB, { name: "Сеть B" })).id;
  locationA = (
    await createLocation(adminA, { customerId: customerA, name: "Магазин на Абая", address: "г. Алматы, пр. Абая 10" })
  ).id;
  locationB = (await createLocation(adminB, { customerId: customerB, name: "Магазин B1", address: "г. Астана, ул. 5" }))
    .id;
  assetA = (
    await createAsset(adminA, {
      locationId: locationA,
      name: "Витрина морозильная №1",
      category: "refrigeration",
      manufacturer: "Carrier",
      model: "CX-9",
      serialNumber: "SN-12345",
      notes: "ВНУТРЕННЯЯ ЗАМЕТКА об агрегате",
    })
  ).id;
});

afterEach(dropFailureTriggers);

const errorOf = async (promise: Promise<unknown>) =>
  (await promise.catch((e: unknown) => e)) as Error & { code?: string; fields?: unknown; status?: number };

/** A work order taken all the way to completed by tech1 (or by techB in organization B). */
async function completedOrder(title = "Не держит температуру", owner: "A" | "B" = "A") {
  const admin = owner === "A" ? adminA : adminB;
  const tech = owner === "A" ? tech1 : techB;
  const order = await createWorkOrder(admin, {
    locationId: owner === "A" ? locationA : locationB,
    assetId: owner === "A" ? assetA : null,
    title,
    description: "ВНУТРЕННЯЯ ЗАМЕТКА диспетчера в описании заявки",
    priority: "high",
  });
  await assignWorkOrder(admin, order.id, { assigneeId: tech.userId });
  await startWorkOrder(tech, order.id);
  await completeWorkOrder(tech, order.id, { summary: "Заменён вентилятор конденсатора, система работает" });
  return order;
}
const reportRows = (workOrderId: string) => db.report.findMany({ where: { workOrderId }, orderBy: { version: "asc" } });
const auditActions = async (id: string) =>
  (await db.auditLog.findMany({ where: { entityId: id }, orderBy: { createdAt: "asc" } })).map((r) => r.action);
const activeOf = async (id: string) => (await reportRows(id)).filter((r) => r.revokedAt === null);

describe("the report snapshot", () => {
  it("is created with the completion as version 1 and holds exactly the agreed facts", async () => {
    const order = await completedOrder();
    const [row] = await reportRows(order.id);
    expect(await reportRows(order.id)).toHaveLength(1);
    const snapshot = reportSnapshot.parse(row!.snapshot);
    const tech = await db.user.findUniqueOrThrow({ where: { id: tech1.userId } });
    const orderRow = await db.workOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(snapshot).toEqual({
      schemaVersion: 1,
      organization: { name: expect.any(String), timezone: expect.any(String) },
      customer: { name: "Сеть Магнит" },
      location: { name: "Магазин на Абая", address: "г. Алматы, пр. Абая 10" },
      asset: { name: "Витрина морозильная №1", serialNumber: "SN-12345" },
      workOrder: { number: order.number, title: "Не держит температуру", priority: "high" },
      executor: { name: tech.name },
      startedAt: orderRow.startedAt!.toISOString(),
      completedAt: orderRow.completedAt!.toISOString(),
      summary: "Заменён вентилятор конденсатора, система работает",
      checklist: null, // this work order has no checklist
      photos: [], // no photos were taken
    });
    // The stored JSON itself has no other keys either (no ids, contacts, descriptions, tokens).
    expect(Object.keys(row!.snapshot as object).sort()).toEqual(Object.keys(snapshot).sort());
    expect(JSON.stringify(row!.snapshot)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  });

  it("does not change when the customer, location or asset are edited later", async () => {
    const order = await completedOrder();
    const [before] = await reportRows(order.id);
    await updateCustomer(adminA, customerA, { name: "Совсем другое название", phone: "+7 700 000 00 00" });
    await updateLocation(adminA, locationA, { name: "Новое название объекта", address: "г. Шымкент, ул. Новая 1" });
    await updateAsset(adminA, assetA, {
      name: "Переименованный агрегат",
      category: "refrigeration",
      serialNumber: "SN-OTHER",
    });
    await db.user.update({ where: { id: tech1.userId }, data: { name: "Переименованный техник" } });
    const [after] = await reportRows(order.id);
    expect(after!.snapshot).toEqual(before!.snapshot);
    const shown = await getPublicReport(after!.publicToken);
    expect(shown.customer.name).toBe("Сеть Магнит");
    expect(shown.location).toEqual({ name: "Магазин на Абая", address: "г. Алматы, пр. Абая 10" });
    expect(shown.asset).toEqual({ name: "Витрина морозильная №1", serialNumber: "SN-12345" });
    expect(shown.executor.name).not.toBe("Переименованный техник");
  });

  it("works for a work order without an asset", async () => {
    const order = await createWorkOrder(adminA, { locationId: locationA, title: "Без агрегата" });
    await assignWorkOrder(adminA, order.id, { assigneeId: tech1.userId });
    await startWorkOrder(tech1, order.id);
    await completeWorkOrder(tech1, order.id, { summary: "Осмотр выполнен, замечаний нет" });
    const [row] = await reportRows(order.id);
    expect(reportSnapshot.parse(row!.snapshot).asset).toBeNull();
  });

  it("keeps the priority list in step with the work order priorities", () => {
    const shape = reportSnapshot.shape.workOrder.shape.priority.options;
    expect([...shape]).toEqual([...WORK_ORDER_PRIORITIES]);
  });
});

describe("the public token", () => {
  it("is 43 base64url characters (32 random bytes), different for every version and report", async () => {
    const a = await completedOrder("Первая");
    const b = await completedOrder("Вторая");
    await regenerateReport(adminA, a.id);
    const tokens = [...(await reportRows(a.id)), ...(await reportRows(b.id))].map((r) => r.publicToken);
    expect(tokens).toHaveLength(3);
    for (const token of tokens) {
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(token, "base64url")).toHaveLength(32);
    }
    expect(new Set(tokens).size).toBe(3);
  });

  it("is unique in the database", async () => {
    const order = await completedOrder();
    const [row] = await reportRows(order.id);
    await expect(
      db.report.create({
        data: {
          organizationId: row!.organizationId,
          workOrderId: order.id,
          version: 99,
          publicToken: row!.publicToken,
          snapshot: row!.snapshot as object,
        },
      }),
    ).rejects.toThrow();
  });
});

describe("getPublicReport", () => {
  it("returns the snapshot for an active token", async () => {
    const order = await completedOrder();
    const [row] = await reportRows(order.id);
    await expect(getPublicReport(row!.publicToken)).resolves.toMatchObject({ workOrder: { number: order.number } });
  });

  it("answers one and the same 404 for unknown, malformed, empty and revoked tokens", async () => {
    const order = await completedOrder();
    const [row] = await reportRows(order.id);
    await revokeReport(adminA, order.id);
    const candidates = [
      row!.publicToken, // revoked
      "A".repeat(43), // well formed, unknown
      "short",
      "",
      " ",
      row!.publicToken + "x",
      row!.publicToken.slice(1),
      row!.publicToken.replace(/./, "!"),
      "x".repeat(10_000),
      "' OR 1=1 --",
      "%00",
    ];
    const errors = await Promise.all(candidates.map((token) => errorOf(getPublicReport(token))));
    for (const error of errors) expect(error).toBeInstanceOf(NotFoundError);
    expect(new Set(errors.map((e) => JSON.stringify([e.status, e.code, e.message, e.fields]))).size).toBe(1);
  });

  it("works across organizations by token alone and gives away nothing of another organization's data", async () => {
    const orderA = await completedOrder("Заявка A");
    const orderB = await completedOrder("Заявка B", "B");
    const [rowA] = await reportRows(orderA.id);
    const [rowB] = await reportRows(orderB.id);
    expect((await getPublicReport(rowA!.publicToken)).location.name).toBe("Магазин на Абая");
    expect((await getPublicReport(rowB!.publicToken)).location.name).toBe("Магазин B1");
    expect(JSON.stringify(await getPublicReport(rowA!.publicToken))).not.toContain("Магазин B1");
  });
});

describe("the public page HTML", () => {
  it("contains the report and none of the forbidden fields", async () => {
    const order = await completedOrder();
    const [row] = await reportRows(order.id);
    const snapshot = await getPublicReport(row!.publicToken);
    const html = renderToStaticMarkup(createElement(ReportDocument, { snapshot, token: "test-token" }));
    for (const shown of [
      "Сеть Магнит",
      "Магазин на Абая",
      "г. Алматы, пр. Абая 10",
      "Витрина морозильная №1",
      "SN-12345",
      order.number,
      "Не держит температуру",
      "Высокий",
      snapshot.executor.name,
      "Заменён вентилятор конденсатора, система работает",
    ]) {
      expect(html).toContain(shown);
    }
    const technician = await db.user.findUniqueOrThrow({ where: { id: tech1.userId } });
    const asset = await db.asset.findUniqueOrThrow({ where: { id: assetA } });
    const forbidden = [
      "ВНУТРЕННЯЯ ЗАМЕТКА", // work order description, customer notes, asset notes
      "Секретный Контакт",
      "+7 701 555 01 02",
      "private.contact@customer.test",
      technician.email,
      "Carrier",
      "CX-9",
      asset.qrToken,
      row!.publicToken,
      order.id,
      assetA,
      locationA,
      customerA,
      tech1.userId,
      tech1.organizationId,
      "@",
    ];
    for (const value of forbidden) expect(html, `must not contain ${value}`).not.toContain(value);
    expect(html).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/);
  });
});

describe("regenerating and revoking", () => {
  it("revoke: admin and dispatcher revoke the active version; its link stops working; the audit has no token", async () => {
    const order = await completedOrder();
    const [row] = await reportRows(order.id);
    const revoked = await revokeReport(dispatcherA, order.id);
    expect(revoked).toMatchObject({ version: 1, url: null });
    expect(revoked.revokedAt).toBeInstanceOf(Date);
    await expect(getPublicReport(row!.publicToken)).rejects.toBeInstanceOf(NotFoundError);
    const rows = await db.auditLog.findMany({ where: { entityId: order.id, action: "report_revoke" } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorUserId: dispatcherA.userId,
      before: { reportVersion: 1, revokedAt: null },
      after: { reportVersion: 1 },
    });
    expect(JSON.stringify(rows)).not.toContain(row!.publicToken);
  });

  it("revoking when nothing is active is a 409, not a silent success, and writes no audit record", async () => {
    const order = await completedOrder();
    await revokeReport(adminA, order.id);
    const rows = await db.auditLog.count();
    expect(await errorOf(revokeReport(adminA, order.id))).toMatchObject({ status: 409, code: "report_not_active" });
    expect(await db.auditLog.count()).toBe(rows);
  });

  it("regenerate: a new version with a new token revokes the old one; only the new link works", async () => {
    const order = await completedOrder();
    const [v1] = await reportRows(order.id);
    const fresh = await regenerateReport(adminA, order.id);
    expect(fresh).toMatchObject({ version: 2, revokedAt: null });
    expect(fresh.url).toMatch(/\/r\/[A-Za-z0-9_-]{43}$/);
    const rows = await reportRows(order.id);
    expect(rows.map((r) => [r.version, r.revokedAt === null])).toEqual([
      [1, false],
      [2, true],
    ]);
    expect(rows[1]!.publicToken).not.toBe(v1!.publicToken);
    await expect(getPublicReport(v1!.publicToken)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getPublicReport(rows[1]!.publicToken)).resolves.toMatchObject({ workOrder: { number: order.number } });
    expect(await auditActions(order.id)).toContain("report_regenerate");
    const audit = await db.auditLog.findFirstOrThrow({ where: { entityId: order.id, action: "report_regenerate" } });
    expect(audit).toMatchObject({
      before: { reportVersion: 1, revokedAt: null },
      after: { reportVersion: 2, revokedAt: null },
    });
    expect(JSON.stringify(audit)).not.toContain(rows[1]!.publicToken);
  });

  it("regenerate after a revoke issues a new active version", async () => {
    const order = await completedOrder();
    await revokeReport(adminA, order.id);
    expect(await activeOf(order.id)).toHaveLength(0);
    await expect(regenerateReport(dispatcherA, order.id)).resolves.toMatchObject({ version: 2 });
    expect(await activeOf(order.id)).toHaveLength(1);
  });

  it("a regenerated version takes a fresh snapshot, the revoked versions keep theirs", async () => {
    const order = await completedOrder();
    await updateCustomer(adminA, customerA, { name: "Сеть Магнит (новое название)" });
    await regenerateReport(adminA, order.id);
    const [v1, v2] = await reportRows(order.id);
    expect(reportSnapshot.parse(v1!.snapshot).customer.name).toBe("Сеть Магнит");
    expect(reportSnapshot.parse(v2!.snapshot).customer.name).toBe("Сеть Магнит (новое название)");
  });

  it("regenerating a work order that is not completed is a 409", async () => {
    const order = await createWorkOrder(adminA, { locationId: locationA, title: "Ещё не выполнена" });
    expect(await errorOf(regenerateReport(adminA, order.id))).toMatchObject({
      status: 409,
      code: "work_order_not_completed",
    });
    expect(await errorOf(revokeReport(adminA, order.id))).toMatchObject({ status: 409, code: "report_not_active" });
    expect(await db.report.count()).toBe(0);
  });

  it("lists the versions newest first, with the link only for the active one", async () => {
    const order = await completedOrder();
    await regenerateReport(adminA, order.id);
    const versions = await listReports(dispatcherA, order.id);
    expect(versions.map((v) => [v.version, v.url === null])).toEqual([
      [2, false],
      [1, true],
    ]);
    expect(
      await listReports(
        adminA,
        (await createWorkOrder(adminA, { locationId: locationA, title: "Пока без отчёта" })).id,
      ),
    ).toEqual([]);
  });
});

describe("report access: roles and isolation", () => {
  it("is not available to a technician in any way, not even for their own job", async () => {
    const order = await completedOrder();
    const rows = await db.auditLog.count();
    for (const technician of [tech1, tech2, techB]) {
      await expect(listReports(technician, order.id)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(regenerateReport(technician, order.id)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(revokeReport(technician, order.id)).rejects.toBeInstanceOf(ForbiddenError);
    }
    expect(await reportRows(order.id)).toHaveLength(1);
    expect(await db.auditLog.count()).toBe(rows);
  });

  it("does not let another organization list, regenerate, revoke or create a version, and answers like a missing id", async () => {
    const order = await completedOrder();
    const rows = await db.auditLog.count();
    const missing = "019a0000-0000-7000-8000-000000000000";
    const attempts = [
      listReports(adminB, order.id),
      listReports(dispatcherB, order.id),
      regenerateReport(adminB, order.id),
      regenerateReport(dispatcherB, order.id),
      revokeReport(adminB, order.id),
      revokeReport(dispatcherB, order.id),
      db.$transaction((tx) => createReportVersion(tx, adminB, order.id, "regenerate")),
      listReports(adminA, missing),
      regenerateReport(adminA, missing),
      revokeReport(adminA, missing),
      revokeReport(adminA, "oops"),
    ];
    const errors = await Promise.all(attempts.map(errorOf));
    for (const error of errors) expect(error).toBeInstanceOf(NotFoundError);
    expect(new Set(errors.map((e) => JSON.stringify([e.status, e.code, e.message]))).size).toBe(1);
    expect(await reportRows(order.id)).toHaveLength(1);
    expect(await activeOf(order.id)).toHaveLength(1);
    expect(await db.auditLog.count()).toBe(rows);
  });

  it("createReportVersion refuses a work order that is not completed", async () => {
    const order = await createWorkOrder(adminA, { locationId: locationA, title: "Не выполнена" });
    const error = await errorOf(db.$transaction((tx) => createReportVersion(tx, adminA, order.id, "generate")));
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).toMatchObject({ code: "work_order_not_completed" });
  });
});

describe("rollback", () => {
  it("regenerate: when the audit record fails no version is added and the old one stays active", async () => {
    const order = await completedOrder();
    await installFailureTrigger("audit-insert");
    await expect(regenerateReport(adminA, order.id)).rejects.toThrow();
    await dropFailureTriggers();
    const rows = await reportRows(order.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.revokedAt).toBeNull();
  });

  it("revoke: when the audit record fails the version stays active", async () => {
    const order = await completedOrder();
    await installFailureTrigger("audit-insert");
    await expect(revokeReport(adminA, order.id)).rejects.toThrow();
    await dropFailureTriggers();
    expect(await activeOf(order.id)).toHaveLength(1);
  });

  it("regenerate: when the commit fails nothing is revoked and nothing is added", async () => {
    const order = await completedOrder();
    await installFailureTrigger("commit", "report");
    await expect(regenerateReport(adminA, order.id)).rejects.toThrow();
    await dropFailureTriggers();
    const rows = await reportRows(order.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.revokedAt).toBeNull();
  });
});

describe("concurrent report operations", () => {
  it("two simultaneous regenerations are serialized: versions 2 and 3, exactly one active", async () => {
    const order = await completedOrder();
    const [a, b] = await collide(
      order.id,
      () => regenerateReport(adminA, order.id),
      () => regenerateReport(dispatcherA, order.id),
    );
    expect([a.status, b.status]).toEqual(["fulfilled", "fulfilled"]);
    const rows = await reportRows(order.id);
    expect(rows.map((r) => r.version)).toEqual([1, 2, 3]);
    expect(rows.filter((r) => r.revokedAt === null).map((r) => r.version)).toEqual([3]);
    expect(await auditActions(order.id).then((all) => all.filter((x) => x === "report_regenerate"))).toHaveLength(2);
  });

  it("two simultaneous revocations: one wins, the other gets a 409", async () => {
    const order = await completedOrder();
    const [a, b] = await collide(
      order.id,
      () => revokeReport(adminA, order.id),
      () => revokeReport(dispatcherA, order.id),
    );
    expect([a.status, b.status].sort()).toEqual(["fulfilled", "rejected"]);
    expect(a.status === "rejected" ? a : b).toMatchObject({ reason: { status: 409, code: "report_not_active" } });
    expect(await activeOf(order.id)).toHaveLength(0);
    expect((await auditActions(order.id)).filter((x) => x === "report_revoke")).toHaveLength(1);
  });

  it("revoke and regenerate at the same time never leave two active versions", async () => {
    const order = await completedOrder();
    const results = await collide(
      order.id,
      () => revokeReport(adminA, order.id),
      () => regenerateReport(dispatcherA, order.id),
    );
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
    const rows = await reportRows(order.id);
    expect(rows.filter((r) => r.revokedAt === null).length).toBeLessThanOrEqual(1);
    expect(rows.map((r) => r.version)).toEqual([1, 2]);
  });
});
