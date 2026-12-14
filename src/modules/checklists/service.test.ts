import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ReportDocument } from "@/components/reports/report-document";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { AppError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { createCustomer } from "@/modules/customers";
import { createLocation } from "@/modules/locations";
import { getPublicReport, listReports, regenerateReport } from "@/modules/reports";
import {
  assignWorkOrder,
  cancelWorkOrder,
  completeWorkOrder,
  createWorkOrder,
  startWorkOrder,
} from "@/modules/work-orders";
import { collide, contextFor, dropFailureTriggers, installFailureTrigger, seedDemoWorld } from "../../../tests/helpers";
import {
  attachChecklist,
  getChecklist,
  listChecklistTemplates,
  reportChecklist,
  saveChecklistAnswers,
  setWorkOrderChecklist,
  submitChecklist,
} from "./service";

let adminA: AuthContext;
let dispatcherA: AuthContext;
let tech1: AuthContext;
let tech2: AuthContext;
let adminB: AuthContext;
let dispatcherB: AuthContext;
let techB: AuthContext;
let locationA: string;
let locationB: string;
let templateA: string;
let templateA2: string;
let templateB: string;

const ITEMS = [
  { id: "leak_free", label: "Утечек нет", type: "check", required: true },
  { id: "pressure", label: "Давление всасывания", type: "number", required: true, unit: "бар" },
  { id: "note", label: "Замечание", type: "text", required: false },
  { id: "extra_check", label: "Дополнительная проверка", type: "check", required: false },
];
const OTHER_ITEMS = [{ id: "only_item", label: "Единственный пункт", type: "text", required: true }];

const technicianEmails = (spec: { users: { role: string; email: string }[] }) =>
  spec.users.filter((u) => u.role === "technician").map((u) => u.email);

const makeTemplate = (organizationId: string, name: string, items: unknown) =>
  db.checklistTemplate.create({ data: { organizationId, name, items: items as object } }).then((row) => row.id);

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
  const customerA = (await createCustomer(adminA, { name: "Сеть A" })).id;
  const customerB = (await createCustomer(adminB, { name: "Сеть B" })).id;
  locationA = (await createLocation(adminA, { customerId: customerA, name: "Магазин A1", address: "г. Алматы, 1" })).id;
  locationB = (await createLocation(adminB, { customerId: customerB, name: "Магазин B1", address: "г. Астана, 5" })).id;
  templateA = await makeTemplate(adminA.organizationId, "Тестовый шаблон A", ITEMS);
  templateA2 = await makeTemplate(adminA.organizationId, "Другой шаблон A", OTHER_ITEMS);
  templateB = await makeTemplate(adminB.organizationId, "Тестовый шаблон B", ITEMS);
});

afterEach(dropFailureTriggers);

const make = (templateId: string | null = templateA, title = "Не держит температуру") =>
  createWorkOrder(adminA, { locationId: locationA, title, checklistTemplateId: templateId });
const toAssigned = async (templateId: string | null = templateA, tech: AuthContext = tech1) => {
  const order = await make(templateId);
  await assignWorkOrder(dispatcherA, order.id, { assigneeId: tech.userId });
  return order;
};
const toStarted = async (templateId: string | null = templateA, tech: AuthContext = tech1) => {
  const order = await toAssigned(templateId, tech);
  await startWorkOrder(tech, order.id);
  return order;
};
const ALL_REQUIRED = { leak_free: true, pressure: 4.5 };
const rejection = async (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => error,
  );
const row = (id: string) => db.checklistResult.findUniqueOrThrow({ where: { workOrderId: id } });
const auditActions = async (id: string) =>
  (await db.auditLog.findMany({ where: { entityId: id }, orderBy: { createdAt: "asc" } })).map((entry) => entry.action);

describe("listChecklistTemplates", () => {
  it("lists the active templates of the caller's organization only, by name", async () => {
    await db.checklistTemplate.update({ where: { id: templateA2 }, data: { archivedAt: new Date() } });
    const listed = await listChecklistTemplates(dispatcherA);
    const names = listed.map((t) => t.name);
    expect(names).toContain("Тестовый шаблон A");
    expect(names).not.toContain("Другой шаблон A"); // archived: cannot be chosen
    expect(names).not.toContain("Тестовый шаблон B"); // another organization
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(listed.find((t) => t.id === templateA)?.itemCount).toBe(4);
    // The two seeded templates exist in every organization.
    expect(names).toContain("Плановое ТО холодильной установки");
    expect(names).toContain("Диагностика кондиционера");
    expect((await listChecklistTemplates(adminB)).map((t) => t.id)).toContain(templateB);
  });

  it("is for admin and dispatcher; a technician is forbidden", async () => {
    await expect(listChecklistTemplates(adminA)).resolves.toBeDefined();
    await expect(listChecklistTemplates(dispatcherA)).resolves.toBeDefined();
    await expect(listChecklistTemplates(tech1)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("creating a work order with a template", () => {
  it("copies the items and the name into a checklist with empty answers, in the same transaction, and audits it", async () => {
    const order = await make();
    const checklist = await getChecklist(dispatcherA, order.id);
    expect(checklist).toMatchObject({
      templateId: templateA,
      templateName: "Тестовый шаблон A",
      items: ITEMS,
      answers: {},
      submittedAt: null,
    });
    expect(await auditActions(order.id)).toEqual(["create", "checklist_attach"]);
    const [attach] = await db.auditLog.findMany({ where: { entityId: order.id, action: "checklist_attach" } });
    expect(attach?.actorUserId).toBe(adminA.userId);
    expect(attach?.before).toBeNull();
    expect(attach?.after).toMatchObject({ checklistTemplateName: "Тестовый шаблон A", checklistItemCount: 4 });
  });

  it("is optional: without a template there is no checklist", async () => {
    for (const value of [null, "", undefined]) {
      const order = await createWorkOrder(adminA, {
        locationId: locationA,
        title: "Без чек-листа",
        checklistTemplateId: value,
      });
      expect(await getChecklist(dispatcherA, order.id)).toBeNull();
      expect(await auditActions(order.id)).toEqual(["create"]);
    }
  });

  it("refuses an unknown, a foreign and an archived template, leaving no work order and no number used", async () => {
    await db.checklistTemplate.update({ where: { id: templateA2 }, data: { archivedAt: new Date() } });
    const before = await db.workOrder.count();
    const seqBefore = (await db.organization.findUniqueOrThrow({ where: { id: adminA.organizationId } })).woSeq;

    const foreign = await rejection(make(templateB));
    const unknown = await rejection(make("019a0000-0000-7000-8000-000000000000"));
    const archived = await rejection(make(templateA2));
    for (const error of [foreign, unknown]) {
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).fields).toEqual({ checklistTemplateId: ["template_not_found"] });
    }
    expect(archived).toBeInstanceOf(ConflictError);
    expect((archived as ConflictError).code).toBe("template_archived");
    expect(await rejection(make("not-a-uuid"))).toBeInstanceOf(ValidationError);

    expect(await db.workOrder.count()).toBe(before);
    expect(await db.checklistResult.count()).toBe(0);
    expect((await db.organization.findUniqueOrThrow({ where: { id: adminA.organizationId } })).woSeq).toBe(seqBefore);
  });

  it("rolls everything back when the audit record of the attachment fails", async () => {
    await installFailureTrigger("audit-insert", "asset", "checklist_attach");
    await expect(make()).rejects.toBeTruthy();
    expect(await db.workOrder.count()).toBe(0);
    expect(await db.checklistResult.count()).toBe(0);
    expect(await db.auditLog.count()).toBe(0);
  });

  it("rolls the work order back when the commit fails after the checklist was written", async () => {
    await installFailureTrigger("commit", "checklist_result");
    await expect(make()).rejects.toBeTruthy();
    expect(await db.workOrder.count()).toBe(0);
    expect(await db.checklistResult.count()).toBe(0);
    expect(await db.auditLog.count()).toBe(0);
  });
});

describe("the snapshot", () => {
  it("does not change when the template is edited, archived or renamed in the database", async () => {
    const order = await make();
    const before = await getChecklist(dispatcherA, order.id);

    await db.checklistTemplate.update({
      where: { id: templateA },
      data: {
        name: "Переименованный шаблон",
        items: [{ id: "brand_new", label: "Совсем другой пункт", type: "text", required: true }],
      },
    });
    expect(await getChecklist(dispatcherA, order.id)).toEqual(before);
    await db.checklistTemplate.update({ where: { id: templateA }, data: { archivedAt: new Date() } });
    expect(await getChecklist(dispatcherA, order.id)).toEqual(before);
    await db.checklistTemplate.delete({ where: { id: templateA } }); // the copy outlives its source
    const after = await getChecklist(dispatcherA, order.id);
    expect(after?.items).toEqual(ITEMS);
    expect(after?.templateName).toBe("Тестовый шаблон A");
    expect(after?.templateId).toBeNull();
  });

  it("the work order is started and completed from the snapshot, whatever happened to the template", async () => {
    const order = await toAssigned();
    await db.checklistTemplate.update({
      where: { id: templateA },
      data: { archivedAt: new Date(), items: OTHER_ITEMS },
    });
    await startWorkOrder(tech1, order.id);
    await saveChecklistAnswers(tech1, order.id, ALL_REQUIRED);
    await completeWorkOrder(tech1, order.id, { summary: "Работа выполнена полностью" });
    const reports = await listReports(dispatcherA, order.id);
    expect(reports).toHaveLength(1);
  });

  it("a new work order picks up the edited template", async () => {
    await db.checklistTemplate.update({ where: { id: templateA }, data: { items: OTHER_ITEMS } });
    const order = await make();
    expect((await getChecklist(dispatcherA, order.id))?.items).toEqual(OTHER_ITEMS);
  });
});

describe("setWorkOrderChecklist (attach or replace before work starts)", () => {
  it("attaches to a work order that has none, and replaces the checklist of a new or an assigned one", async () => {
    const order = await make(null);
    const attached = await setWorkOrderChecklist(dispatcherA, order.id, { templateId: templateA });
    expect(attached.templateName).toBe("Тестовый шаблон A");

    const replacedNew = await setWorkOrderChecklist(dispatcherA, order.id, { templateId: templateA2 });
    expect(replacedNew.items).toEqual(OTHER_ITEMS);
    await assignWorkOrder(dispatcherA, order.id, { assigneeId: tech1.userId });
    const replacedAssigned = await setWorkOrderChecklist(adminA, order.id, { templateId: templateA });
    expect(replacedAssigned.items).toEqual(ITEMS);
    // One checklist per work order; the audit trail has all three attachments with before/after.
    expect(await db.checklistResult.count({ where: { workOrderId: order.id } })).toBe(1);
    const attaches = await db.auditLog.findMany({
      where: { entityId: order.id, action: "checklist_attach" },
      orderBy: { createdAt: "asc" },
    });
    expect(attaches.map((a) => (a.after as { checklistTemplateName: string }).checklistTemplateName)).toEqual([
      "Тестовый шаблон A",
      "Другой шаблон A",
      "Тестовый шаблон A",
    ]);
    expect(attaches[0]?.before).toBeNull();
    expect(attaches[2]?.before).toMatchObject({ checklistTemplateName: "Другой шаблон A" });
  });

  it("choosing the template that is already attached changes nothing and writes no audit record", async () => {
    const order = await make();
    const before = await row(order.id);
    await setWorkOrderChecklist(dispatcherA, order.id, { templateId: templateA });
    expect(await row(order.id)).toEqual(before);
    expect(await auditActions(order.id)).toEqual(["create", "checklist_attach"]);
  });

  it("is refused once work has started, after completion and after cancellation (409 checklist_locked)", async () => {
    const started = await toStarted();
    const completed = await toStarted(templateA, tech2);
    await saveChecklistAnswers(tech2, completed.id, ALL_REQUIRED);
    await completeWorkOrder(tech2, completed.id, { summary: "Работа выполнена полностью" });
    const cancelled = await make();
    await cancelWorkOrder(dispatcherA, cancelled.id, { reason: "Клиент передумал" });

    for (const order of [started, completed, cancelled]) {
      const before = await row(order.id);
      const error = await rejection(setWorkOrderChecklist(dispatcherA, order.id, { templateId: templateA2 }));
      expect(error).toBeInstanceOf(ConflictError);
      expect((error as ConflictError).code).toBe("checklist_locked");
      expect(await row(order.id)).toEqual(before);
    }
  });

  it("an archived, an unknown and a foreign template are refused and the old checklist stays", async () => {
    const order = await make();
    const before = await row(order.id);
    await db.checklistTemplate.update({ where: { id: templateA2 }, data: { archivedAt: new Date() } });
    expect(await rejection(setWorkOrderChecklist(dispatcherA, order.id, { templateId: templateA2 }))).toMatchObject({
      code: "template_archived",
    });
    for (const templateId of [templateB, "019a0000-0000-7000-8000-000000000000"]) {
      const error = await rejection(setWorkOrderChecklist(dispatcherA, order.id, { templateId }));
      expect((error as ValidationError).fields).toEqual({ templateId: ["template_not_found"] });
    }
    expect(await rejection(setWorkOrderChecklist(dispatcherA, order.id, { templateId: "nope" }))).toBeInstanceOf(
      ValidationError,
    );
    expect(await row(order.id)).toEqual(before);
  });

  it("is for admin and dispatcher only", async () => {
    const order = await make();
    await expect(setWorkOrderChecklist(tech1, order.id, { templateId: templateA2 })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect((await row(order.id)).templateId).toBe(templateA);
  });

  it("another organization's work order is the same 404 as a missing one", async () => {
    const order = await make();
    const before = await row(order.id);
    const foreign = await rejection(setWorkOrderChecklist(dispatcherB, order.id, { templateId: templateB }));
    const missing = await rejection(
      setWorkOrderChecklist(dispatcherA, "019a0000-0000-7000-8000-000000000000", { templateId: templateA }),
    );
    expect(foreign).toBeInstanceOf(NotFoundError);
    expect(missing).toBeInstanceOf(NotFoundError);
    expect(await row(order.id)).toEqual(before);
  });

  it("rolls back when the audit record fails", async () => {
    const order = await make();
    const before = await row(order.id);
    await installFailureTrigger("audit-insert", "asset", "checklist_attach");
    await expect(setWorkOrderChecklist(dispatcherA, order.id, { templateId: templateA2 })).rejects.toBeTruthy();
    expect(await row(order.id)).toEqual(before);
  });

  it("start and replacement race: exactly one outcome, consistent with what the work order became", async () => {
    const order = await toAssigned();
    const [start, replace] = await collide(
      order.id,
      () => startWorkOrder(tech1, order.id),
      () => setWorkOrderChecklist(dispatcherA, order.id, { templateId: templateA2 }),
    );
    expect(start.status).toBe("fulfilled"); // starting is never refused by the replacement
    const current = await row(order.id);
    if (replace.status === "fulfilled") {
      expect(current.templateId).toBe(templateA2); // replaced first, then started: work begins on the new list
    } else {
      expect((replace.reason as AppError).code).toBe("checklist_locked");
      expect(current.templateId).toBe(templateA); // started first: the replacement lost
    }
    expect(current.answers).toEqual({});
  });
});

describe("getChecklist", () => {
  it("is readable by admin, dispatcher and the assigned technician; others get the same 404", async () => {
    const order = await toAssigned();
    for (const ctx of [adminA, dispatcherA, tech1]) {
      expect((await getChecklist(ctx, order.id))?.templateName).toBe("Тестовый шаблон A");
    }
    const otherTechnician = await rejection(getChecklist(tech2, order.id));
    const otherOrganization = await rejection(getChecklist(adminB, order.id));
    const missing = await rejection(getChecklist(adminA, "019a0000-0000-7000-8000-000000000000"));
    for (const error of [otherTechnician, otherOrganization, missing]) expect(error).toBeInstanceOf(NotFoundError);
  });

  it("a technician cannot read the checklist of a work order that is not assigned to them", async () => {
    const unassigned = await make();
    expect(await rejection(getChecklist(tech1, unassigned.id))).toBeInstanceOf(NotFoundError);
  });
});

describe("saveChecklistAnswers (autosave)", () => {
  it("merges by item id, keeps the other answers and refreshes updatedAt, without any audit record", async () => {
    const order = await toStarted();
    const auditBefore = await db.auditLog.count();
    const first = await saveChecklistAnswers(tech1, order.id, { leak_free: true });
    expect(first.answers).toEqual({ leak_free: true });
    const second = await saveChecklistAnswers(tech1, order.id, { pressure: 4.5, note: "  Шум при пуске  " });
    expect(second.answers).toEqual({ leak_free: true, pressure: 4.5, note: "Шум при пуске" });
    expect(second.updatedAt.getTime()).toBeGreaterThanOrEqual(first.updatedAt.getTime());
    expect((await row(order.id)).updatedAt.getTime()).toBe(second.updatedAt.getTime());
    expect(await db.auditLog.count()).toBe(auditBefore); // autosave is never audited
    expect((await getChecklist(tech1, order.id))?.answers).toEqual(second.answers);
  });

  it("the last write wins and null or an empty text clears an answer", async () => {
    const order = await toStarted();
    await saveChecklistAnswers(tech1, order.id, { leak_free: true, pressure: 3, note: "первое" });
    await saveChecklistAnswers(tech1, order.id, { leak_free: false, pressure: 5 });
    expect((await getChecklist(tech1, order.id))?.answers).toEqual({ leak_free: false, pressure: 5, note: "первое" });
    const cleared = await saveChecklistAnswers(tech1, order.id, { pressure: null, note: "   " });
    expect(cleared.answers).toEqual({ leak_free: false });
    // false is an answer, not an absence.
    expect(Object.hasOwn(cleared.answers, "leak_free")).toBe(true);
  });

  it("validates every value by the type of its item in the snapshot", async () => {
    const order = await toStarted();
    const cases: [Record<string, unknown>, Record<string, string[]>][] = [
      [{ leak_free: "yes" }, { leak_free: ["invalid_answer"] }],
      [{ leak_free: 1 }, { leak_free: ["invalid_answer"] }],
      [{ pressure: "4.5" }, { pressure: ["invalid_answer"] }],
      [{ pressure: true }, { pressure: ["invalid_answer"] }],
      [{ pressure: 1e12 }, { pressure: ["invalid_answer"] }],
      [{ pressure: -1e12 }, { pressure: ["invalid_answer"] }],
      [{ note: 5 }, { note: ["invalid_answer"] }],
      [{ note: false }, { note: ["invalid_answer"] }],
      [{ note: "x".repeat(2001) }, { note: ["too_long"] }],
      [
        { leak_free: "no", pressure: "x" },
        { leak_free: ["invalid_answer"], pressure: ["invalid_answer"] },
      ],
    ];
    for (const [patch, fields] of cases) {
      const error = await rejection(saveChecklistAnswers(tech1, order.id, patch));
      expect(error, JSON.stringify(patch)).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).fields).toEqual(fields);
    }
    expect((await row(order.id)).answers).toEqual({});
    // The edges that are fine.
    const ok = await saveChecklistAnswers(tech1, order.id, { pressure: 1_000_000_000, note: "x".repeat(2000) });
    expect(ok.answers["pressure"]).toBe(1_000_000_000);
    expect(await saveChecklistAnswers(tech1, order.id, { pressure: -0.5 })).toBeDefined();
  });

  it("rejects an unknown item id and the whole patch with it (nothing is saved)", async () => {
    const order = await toStarted();
    await saveChecklistAnswers(tech1, order.id, { leak_free: true });
    const error = await rejection(saveChecklistAnswers(tech1, order.id, { pressure: 4, no_such_item: true }));
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).fields).toEqual({ no_such_item: ["unknown_item"] });
    // Ids that are only names of things every object has are unknown too.
    for (const key of ["__proto__", "constructor", "toString", "LEAK_FREE", ""]) {
      const bad = await rejection(saveChecklistAnswers(tech1, order.id, { [key]: true }));
      expect(bad, key).toBeInstanceOf(ValidationError);
    }
    expect((await row(order.id)).answers).toEqual({ leak_free: true });
  });

  it("rejects a malformed body", async () => {
    const order = await toStarted();
    for (const body of [{}, [], "a", null, 5, { leak_free: { a: 1 } }, { leak_free: [true] }, undefined]) {
      expect(await rejection(saveChecklistAnswers(tech1, order.id, body)), JSON.stringify(body)).toBeInstanceOf(
        ValidationError,
      );
    }
    expect(await rejection(saveChecklistAnswers(tech1, "not-a-uuid", { leak_free: true }))).toBeInstanceOf(AppError);
  });

  it("only the assigned technician writes: the second technician of the organization gets 404 and nothing changes", async () => {
    const order = await toStarted();
    const before = await row(order.id);
    const other = await rejection(saveChecklistAnswers(tech2, order.id, { leak_free: true }));
    expect(other).toBeInstanceOf(NotFoundError);
    expect((other as NotFoundError).code).toBe("not_found");
    expect(await row(order.id)).toEqual(before);
  });

  it("admin and dispatcher cannot write answers (403)", async () => {
    const order = await toStarted();
    for (const ctx of [adminA, dispatcherA]) {
      await expect(saveChecklistAnswers(ctx, order.id, { leak_free: true })).rejects.toBeInstanceOf(ForbiddenError);
    }
    expect((await row(order.id)).answers).toEqual({});
  });

  it("another organization, a missing id and a work order without a checklist are the same 404", async () => {
    const order = await toStarted();
    const noChecklist = await toStarted(null);
    const results = await Promise.all([
      rejection(saveChecklistAnswers(techB, order.id, { leak_free: true })),
      rejection(saveChecklistAnswers(tech1, "019a0000-0000-7000-8000-000000000000", { leak_free: true })),
      rejection(saveChecklistAnswers(tech1, noChecklist.id, { leak_free: true })),
    ]);
    for (const error of results) {
      expect(error).toBeInstanceOf(NotFoundError);
      expect((error as NotFoundError).code).toBe("not_found");
    }
    expect((await row(order.id)).answers).toEqual({});
  });

  it("is refused before the work starts, after completion and after cancellation (409), and changes nothing", async () => {
    const assigned = await toAssigned();
    const cancelled = await toStarted(templateA, tech2);
    await cancelWorkOrder(dispatcherA, cancelled.id, { reason: "Клиент отменил вызов" });
    const completed = await toStarted();
    await saveChecklistAnswers(tech1, completed.id, ALL_REQUIRED);
    await completeWorkOrder(tech1, completed.id, { summary: "Работа выполнена полностью" });

    const cases: [AuthContext, string][] = [
      [tech1, assigned.id],
      [tech2, cancelled.id],
      [tech1, completed.id],
    ];
    for (const [ctx, id] of cases) {
      const before = await row(id);
      const error = await rejection(saveChecklistAnswers(ctx, id, { note: "поздняя запись" }));
      expect(error).toBeInstanceOf(ConflictError);
      expect((error as ConflictError).code).toBe("invalid_status_transition");
      expect(await row(id)).toEqual(before);
    }
  });

  it("is refused for a work order reassigned to another technician (the former one gets 404)", async () => {
    const order = await toAssigned();
    await assignWorkOrder(dispatcherA, order.id, { assigneeId: tech2.userId });
    expect(await rejection(saveChecklistAnswers(tech1, order.id, { leak_free: true }))).toBeInstanceOf(NotFoundError);
  });
});

describe("completing a work order with a checklist", () => {
  it("is blocked while required items are unanswered: 409 with the ids of the missing ones, nothing changes", async () => {
    const order = await toStarted();
    await saveChecklistAnswers(tech1, order.id, { note: "только замечание" });
    const auditBefore = await auditActions(order.id);

    const error = await rejection(completeWorkOrder(tech1, order.id, { summary: "Работа выполнена полностью" }));
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).code).toBe("checklist_incomplete");
    expect((error as ConflictError).fields).toEqual({ missing: ["leak_free", "pressure"] });

    const stored = await db.workOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(stored.status).toBe("in_progress");
    expect(stored.completedAt).toBeNull();
    expect(stored.completionSummary).toBeNull();
    expect((await row(order.id)).submittedAt).toBeNull();
    expect(await db.report.count()).toBe(0);
    expect(await auditActions(order.id)).toEqual(auditBefore);

    await saveChecklistAnswers(tech1, order.id, { leak_free: true });
    const second = await rejection(completeWorkOrder(tech1, order.id, { summary: "Работа выполнена полностью" }));
    expect((second as ConflictError).fields).toEqual({ missing: ["pressure"] });
  });

  it("a required check answered 'no' counts as answered; optional items may stay empty", async () => {
    const order = await toStarted();
    await saveChecklistAnswers(tech1, order.id, { leak_free: false, pressure: 0 }); // 0 is an answer too
    const done = await completeWorkOrder(tech1, order.id, { summary: "Обнаружена утечка, нужен ремонт" });
    expect(done.status).toBe("completed");
  });

  it("sets submittedAt at completion, audits it, and puts items and answers into report version 1", async () => {
    const order = await toStarted();
    expect((await row(order.id)).submittedAt).toBeNull();
    await saveChecklistAnswers(tech1, order.id, { ...ALL_REQUIRED, note: "Шум при пуске", extra_check: false });
    const done = await completeWorkOrder(tech1, order.id, { summary: "Работа выполнена полностью" });

    const stored = await row(order.id);
    expect(stored.submittedAt).not.toBeNull();
    expect(Math.abs(stored.submittedAt!.getTime() - done.completedAt!.getTime())).toBeLessThan(2000);

    const completion = await db.auditLog.findFirstOrThrow({ where: { entityId: order.id, action: "complete" } });
    expect(completion.before).toMatchObject({ checklist: { checklistSubmittedAt: null, checklistAnswered: 4 } });
    expect(completion.after).toMatchObject({ checklist: { checklistTemplateName: "Тестовый шаблон A" } });
    expect(
      (completion.after as { checklist: { checklistSubmittedAt: string } }).checklist.checklistSubmittedAt,
    ).toBeTruthy();
    expect(await auditActions(order.id)).toEqual([
      "create",
      "checklist_attach",
      "assign",
      "start",
      "complete",
      "report_generate",
    ]);

    const [report] = await db.report.findMany({ where: { workOrderId: order.id } });
    const snapshot = report!.snapshot as { checklist: unknown };
    expect(snapshot.checklist).toEqual({
      templateName: "Тестовый шаблон A",
      items: [
        { label: "Утечек нет", type: "check", required: true, unit: null, answer: true },
        { label: "Давление всасывания", type: "number", required: true, unit: "бар", answer: 4.5 },
        { label: "Замечание", type: "text", required: false, unit: null, answer: "Шум при пуске" },
        { label: "Дополнительная проверка", type: "check", required: false, unit: null, answer: false },
      ],
    });
    // The report carries no item ids and no template id.
    const text = JSON.stringify(report!.snapshot);
    for (const forbidden of ["leak_free", "pressure", "extra_check", templateA, stored.id]) {
      expect(text, forbidden).not.toContain(forbidden);
    }
  });

  it("an unanswered optional item is in the report with no answer; a work order without a checklist has none", async () => {
    const withList = await toStarted();
    await saveChecklistAnswers(tech1, withList.id, ALL_REQUIRED);
    await completeWorkOrder(tech1, withList.id, { summary: "Работа выполнена полностью" });
    const [report] = await db.report.findMany({ where: { workOrderId: withList.id } });
    const items = (report!.snapshot as { checklist: { items: { answer: unknown }[] } }).checklist.items;
    expect(items.map((i) => i.answer)).toEqual([true, 4.5, null, null]);

    const without = await toStarted(null, tech2);
    await completeWorkOrder(tech2, without.id, { summary: "Работа выполнена полностью" });
    const [plain] = await db.report.findMany({ where: { workOrderId: without.id } });
    expect((plain!.snapshot as { checklist: unknown }).checklist).toBeNull();
    expect(await db.checklistResult.count({ where: { workOrderId: without.id } })).toBe(0);
  });

  it("the public page shows the checklist (labels and answers) and none of its ids or flags", async () => {
    const order = await toStarted();
    await saveChecklistAnswers(tech1, order.id, { ...ALL_REQUIRED, note: "Шум при пуске" });
    await completeWorkOrder(tech1, order.id, { summary: "Работа выполнена полностью" });
    const [version] = await listReports(dispatcherA, order.id);
    const token = version!.url!.split("/r/")[1]!;
    const html = renderToStaticMarkup(createElement(ReportDocument, { snapshot: await getPublicReport(token), token }));

    for (const shown of [
      "Чек-лист",
      "Тестовый шаблон A",
      "Утечек нет",
      "Да",
      "Давление всасывания",
      "4,5 бар",
      "Шум при пуске",
    ]) {
      expect(html, shown).toContain(shown);
    }
    expect(html).toContain("—"); // the unanswered optional check
    for (const hidden of ["leak_free", "pressure", "extra_check", "only_item", templateA, token, order.id]) {
      expect(html, hidden).not.toContain(hidden);
    }
    expect(html).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
  });

  it("a regenerated report keeps the same checklist and answers", async () => {
    const order = await toStarted();
    await saveChecklistAnswers(tech1, order.id, ALL_REQUIRED);
    await completeWorkOrder(tech1, order.id, { summary: "Работа выполнена полностью" });
    await db.checklistTemplate.update({ where: { id: templateA }, data: { items: OTHER_ITEMS, name: "Другое имя" } });
    await regenerateReport(dispatcherA, order.id);
    const [v1, v2] = await db.report.findMany({ where: { workOrderId: order.id }, orderBy: { version: "asc" } });
    expect((v2!.snapshot as { checklist: unknown }).checklist).toEqual(
      (v1!.snapshot as { checklist: unknown }).checklist,
    );
  });

  it("a report made before checklists existed (no checklist key) still opens", async () => {
    const order = await toStarted(null);
    await completeWorkOrder(tech1, order.id, { summary: "Работа выполнена полностью" });
    const [report] = await db.report.findMany({ where: { workOrderId: order.id } });
    const legacy: Record<string, unknown> = { ...(report!.snapshot as Record<string, unknown>) };
    delete legacy["checklist"];
    await db.report.update({ where: { id: report!.id }, data: { snapshot: legacy as object } });
    const opened = await getPublicReport(report!.publicToken);
    expect(opened.checklist).toBeUndefined();
    expect(
      renderToStaticMarkup(createElement(ReportDocument, { snapshot: opened, token: "test-token" })),
    ).not.toContain("Чек-лист");
  });

  it("after completion the checklist is read-only: no replacement, no answers, answers equal the report", async () => {
    const order = await toStarted();
    await saveChecklistAnswers(tech1, order.id, ALL_REQUIRED);
    await completeWorkOrder(tech1, order.id, { summary: "Работа выполнена полностью" });
    const frozen = await row(order.id);
    await expect(saveChecklistAnswers(tech1, order.id, { note: "поздно" })).rejects.toBeInstanceOf(ConflictError);
    await expect(setWorkOrderChecklist(dispatcherA, order.id, { templateId: templateA2 })).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(await row(order.id)).toEqual(frozen);
    expect((await getChecklist(tech1, order.id))?.submittedAt).not.toBeNull();
  });

  it("rolls back the whole completion, including submittedAt, when an audit record fails", async () => {
    for (const action of ["complete", "report_generate"]) {
      const order = await toStarted();
      await saveChecklistAnswers(tech1, order.id, ALL_REQUIRED);
      await installFailureTrigger("audit-insert", "asset", action);
      await expect(completeWorkOrder(tech1, order.id, { summary: "Работа выполнена полностью" })).rejects.toBeTruthy();
      await dropFailureTriggers();
      expect((await row(order.id)).submittedAt, action).toBeNull();
      expect((await db.workOrder.findUniqueOrThrow({ where: { id: order.id } })).status, action).toBe("in_progress");
      expect(await db.report.count({ where: { workOrderId: order.id } }), action).toBe(0);
      expect((await getChecklist(tech1, order.id))?.answers, action).toEqual(ALL_REQUIRED);
      await cancelWorkOrder(dispatcherA, order.id, { reason: "Освобождаем заявку для следующего прогона" });
    }
  });

  it("rolls back when the commit fails after the checklist was submitted", async () => {
    const order = await toStarted();
    await saveChecklistAnswers(tech1, order.id, ALL_REQUIRED);
    await installFailureTrigger("commit", "report");
    await expect(completeWorkOrder(tech1, order.id, { summary: "Работа выполнена полностью" })).rejects.toBeTruthy();
    await dropFailureTriggers();
    expect((await row(order.id)).submittedAt).toBeNull();
    expect((await db.workOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("in_progress");
  });

  it("autosave and completion race: an answer is in the report exactly when its save succeeded", async () => {
    const order = await toStarted();
    await saveChecklistAnswers(tech1, order.id, ALL_REQUIRED);
    const [save, complete] = await collide(
      order.id,
      () => saveChecklistAnswers(tech1, order.id, { note: "последняя запись", pressure: 7 }),
      () => completeWorkOrder(tech1, order.id, { summary: "Работа выполнена полностью" }),
    );
    expect(complete.status).toBe("fulfilled"); // required items were all answered before the race
    const [report] = await db.report.findMany({ where: { workOrderId: order.id } });
    const items = (report!.snapshot as { checklist: { items: { label: string; answer: unknown }[] } }).checklist.items;
    const note = items.find((i) => i.label === "Замечание")?.answer;
    const pressure = items.find((i) => i.label === "Давление всасывания")?.answer;
    const stored = await row(order.id);
    if (save.status === "fulfilled") {
      expect([note, pressure]).toEqual(["последняя запись", 7]); // saved first: completion saw it
    } else {
      expect((save.reason as AppError).code).toBe("invalid_status_transition"); // completed first: the save was refused
      expect([note, pressure]).toEqual([null, 4.5]);
    }
    // Whatever the order, the stored answers are exactly what the report froze.
    expect(stored.answers).toEqual(
      Object.fromEntries(
        [
          ["pressure", pressure],
          ["leak_free", true],
          ["note", note],
        ].filter(([, v]) => v !== null && v !== undefined),
      ),
    );
  });

  it("completion and cancellation race: one winner; a cancelled work order is never submitted", async () => {
    const order = await toStarted();
    await saveChecklistAnswers(tech1, order.id, ALL_REQUIRED);
    const [complete, cancel] = await collide(
      order.id,
      () => completeWorkOrder(tech1, order.id, { summary: "Работа выполнена полностью" }),
      () => cancelWorkOrder(dispatcherA, order.id, { reason: "Клиент отменил вызов" }),
    );
    expect([complete.status, cancel.status].filter((s) => s === "fulfilled")).toHaveLength(1);
    const stored = await db.workOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect((await row(order.id)).submittedAt !== null).toBe(stored.status === "completed");
    expect(await db.report.count({ where: { workOrderId: order.id } })).toBe(stored.status === "completed" ? 1 : 0);
  });
});

describe("isolation of the module's internal functions", () => {
  it("attachChecklist, submitChecklist and reportChecklist see nothing of another organization", async () => {
    const order = await toStarted();
    await saveChecklistAnswers(tech1, order.id, ALL_REQUIRED);
    const before = await row(order.id);

    const attach = await rejection(db.$transaction((tx) => attachChecklist(tx, adminB, order.id, templateB)));
    expect(attach).toBeInstanceOf(NotFoundError);
    expect(await db.$transaction((tx) => submitChecklist(tx, adminB, order.id, 0))).toBeNull();
    expect(await db.$transaction((tx) => reportChecklist(tx, adminB, order.id))).toBeNull();
    expect(await row(order.id)).toEqual(before);
    // Their own organization does see it.
    expect(await db.$transaction((tx) => reportChecklist(tx, adminA, order.id))).not.toBeNull();
  });

  it("each organization lists, reads and writes only its own checklists", async () => {
    const orderA = await toStarted();
    const orderBId = (
      await createWorkOrder(adminB, { locationId: locationB, title: "Заявка B", checklistTemplateId: templateB })
    ).id;
    expect((await getChecklist(adminB, orderBId))?.templateName).toBe("Тестовый шаблон B");
    expect(await rejection(getChecklist(adminB, orderA.id))).toBeInstanceOf(NotFoundError);
    expect(await rejection(getChecklist(adminA, orderBId))).toBeInstanceOf(NotFoundError);
    expect((await listChecklistTemplates(adminA)).some((t) => t.id === templateB)).toBe(false);
    expect((await listChecklistTemplates(adminB)).some((t) => t.id === templateA)).toBe(false);
  });
});
