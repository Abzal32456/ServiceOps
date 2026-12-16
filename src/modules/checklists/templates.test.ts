import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { createCustomer } from "@/modules/customers";
import { createLocation } from "@/modules/locations";
import { createWorkOrder } from "@/modules/work-orders";
import { contextFor, dropFailureTriggers, installFailureTrigger, seedDemoWorld } from "../../../tests/helpers";
import { getChecklist, listChecklistTemplates } from "./service";
import {
  archiveTemplate,
  createTemplate,
  getTemplate,
  listTemplates,
  restoreTemplate,
  updateTemplate,
} from "./templates";

let adminA: AuthContext;
let dispatcherA: AuthContext;
let technicianA: AuthContext;
let adminB: AuthContext;
let dispatcherB: AuthContext;

beforeEach(async () => {
  const world = await seedDemoWorld();
  adminA = await contextFor(world.email(world.orgA, "admin"));
  dispatcherA = await contextFor(world.email(world.orgA, "dispatcher"));
  technicianA = await contextFor(world.email(world.orgA, "technician"));
  adminB = await contextFor(world.email(world.orgB, "admin"));
  dispatcherB = await contextFor(world.email(world.orgB, "dispatcher"));
});

afterEach(async () => {
  await dropFailureTriggers();
});

const sample = (overrides: Record<string, unknown> = {}) => ({
  name: "Пусконаладка чиллера",
  minPhotos: 2,
  items: [
    { label: "Осмотр выполнен", type: "check", required: true },
    { label: "Давление нагнетания", type: "number", required: true, unit: "бар" },
    { label: "Замечания", type: "text", required: false },
  ],
  ...overrides,
});

const auditOf = (entityId: string) => db.auditLog.findMany({ where: { entityId }, orderBy: { createdAt: "asc" } });

describe("createTemplate", () => {
  it("stores items in the given order with generated ids, for an admin and for a dispatcher", async () => {
    const byAdmin = await createTemplate(adminA, sample());
    const byDispatcher = await createTemplate(dispatcherA, sample({ name: "Другой шаблон" }));
    expect(byAdmin.items.map((item) => item.label)).toEqual(["Осмотр выполнен", "Давление нагнетания", "Замечания"]);
    expect(byAdmin.items.map((item) => item.type)).toEqual(["check", "number", "text"]);
    expect(byAdmin.items[1]).toMatchObject({ unit: "бар", required: true });
    expect(byAdmin.items[0]).not.toHaveProperty("unit");
    expect(new Set(byAdmin.items.map((item) => item.id)).size).toBe(3);
    for (const item of byAdmin.items) expect(item.id).toMatch(/^[a-z][a-z0-9_]{0,39}$/);
    expect(byAdmin.minPhotos).toBe(2);
    const row = await db.checklistTemplate.findUniqueOrThrow({ where: { id: byDispatcher.id } });
    expect(row.organizationId).toBe(dispatcherA.organizationId);
  });

  it("treats an empty unit as no unit and keeps the ids it is given", async () => {
    const created = await createTemplate(
      adminA,
      sample({
        items: [
          { id: "my_check", label: "Пункт", type: "check", required: false, unit: "" },
          { label: "Число", type: "number", required: false, unit: "" },
        ],
      }),
    );
    expect(created.items[0]).toEqual({ id: "my_check", label: "Пункт", type: "check", required: false });
    expect(created.items[1]).not.toHaveProperty("unit");
  });

  it("writes an audit record with the full item list", async () => {
    const created = await createTemplate(adminA, sample());
    const [entry, ...rest] = await auditOf(created.id);
    expect(rest).toHaveLength(0);
    expect(entry).toMatchObject({
      organizationId: adminA.organizationId,
      actorUserId: adminA.userId,
      entityType: "checklist_template",
      action: "create",
      before: null,
      after: { name: "Пусконаладка чиллера", minPhotos: 2, archived: false },
    });
    expect((entry!.after as { items: unknown[] }).items).toHaveLength(3);
  });

  it("rolls back with its audit record", async () => {
    await installFailureTrigger("audit-insert");
    await expect(createTemplate(adminA, sample())).rejects.toBeInstanceOf(Error);
    expect(await db.checklistTemplate.count({ where: { name: "Пусконаладка чиллера" } })).toBe(0);
  });

  it("refuses a duplicate name within the organization (archived ones count), but not across organizations", async () => {
    const first = await createTemplate(adminA, sample());
    await expect(createTemplate(dispatcherA, sample())).rejects.toMatchObject({
      status: 409,
      code: "template_name_taken",
    });
    await archiveTemplate(adminA, first.id);
    await expect(createTemplate(adminA, sample())).rejects.toMatchObject({ code: "template_name_taken" });
    await expect(createTemplate(adminB, sample())).resolves.toBeDefined();
  });

  it("validates: 1 to 50 items, known types, units only on numbers, unique ids, a sensible minimum of photos", async () => {
    const item = (n: number) => ({ label: `Пункт ${n}`, type: "check", required: false });
    const bad: unknown[] = [
      sample({ items: [] }),
      sample({ items: Array.from({ length: 51 }, (_, i) => item(i)) }),
      sample({ items: [{ label: "x", type: "photo", required: false }] }),
      sample({ items: [{ label: "x", type: "check", required: false, unit: "бар" }] }),
      sample({ items: [{ label: "  ", type: "check", required: false }] }),
      sample({
        items: [
          { id: "dup", label: "a", type: "check", required: false },
          { id: "dup", label: "b", type: "check", required: false },
        ],
      }),
      sample({ items: [{ id: "Bad Id", label: "a", type: "check", required: false }] }),
      sample({ name: "ab" }),
      sample({ minPhotos: -1 }),
      sample({ minPhotos: 21 }),
      sample({ items: "nope" }),
      {},
    ];
    for (const input of bad) await expect(createTemplate(adminA, input)).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createTemplate(adminA, sample({ name: "Ровно пятьдесят", items: Array.from({ length: 50 }, (_, i) => item(i)) })),
    ).resolves.toBeDefined();
  });

  it("is for admins and dispatchers only", async () => {
    await expect(createTemplate(technicianA, sample())).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("listTemplates and getTemplate: tenant isolation", () => {
  it("lists only the caller's organization, active by default, archived on request", async () => {
    const mine = await createTemplate(adminA, sample({ name: "Мой шаблон" }));
    const gone = await createTemplate(adminA, sample({ name: "Старый шаблон" }));
    await archiveTemplate(adminA, gone.id);
    await createTemplate(adminB, sample({ name: "Чужой шаблон" }));

    const active = await listTemplates(dispatcherA);
    expect(active.map((t) => t.name)).toEqual(
      expect.arrayContaining(["Мой шаблон", "Плановое ТО холодильной установки", "Диагностика кондиционера"]),
    );
    expect(active.map((t) => t.name)).not.toContain("Чужой шаблон");
    expect(active.map((t) => t.name)).not.toContain("Старый шаблон");
    expect(active.find((t) => t.id === mine.id)).toMatchObject({ itemCount: 3, minPhotos: 2, archivedAt: null });
    const archived = await listTemplates(adminA, { status: "archived" });
    expect(archived.map((t) => t.name)).toEqual(["Старый шаблон"]);
    expect(await listTemplates(adminA, { status: "junk" })).toHaveLength(active.length);
  });

  it("answers 404 for another organization's template, like for a missing id", async () => {
    const foreign = await createTemplate(adminB, sample({ name: "Чужой шаблон" }));
    for (const id of [foreign.id, "019a0000-0000-7000-8000-000000000000", "oops"]) {
      await expect(getTemplate(adminA, id)).rejects.toBeInstanceOf(NotFoundError);
    }
    await expect(getTemplate(adminB, foreign.id)).resolves.toMatchObject({ name: "Чужой шаблон" });
  });

  it("is for admins and dispatchers only", async () => {
    await expect(listTemplates(technicianA)).rejects.toBeInstanceOf(ForbiddenError);
    const created = await createTemplate(adminA, sample());
    await expect(getTemplate(technicianA, created.id)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("updateTemplate", () => {
  it("adds, removes and reorders items, keeping the ids of the ones that stay, with before and after in the audit", async () => {
    const created = await createTemplate(adminA, sample());
    const [first, second, third] = created.items;
    const updated = await updateTemplate(dispatcherA, created.id, {
      name: "Пусконаладка чиллера v2",
      minPhotos: 0,
      items: [third, { label: "Новый пункт", type: "check", required: true }, first],
    });
    expect(updated.items.map((item) => item.label)).toEqual(["Замечания", "Новый пункт", "Осмотр выполнен"]);
    expect(updated.items[0]?.id).toBe(third!.id);
    expect(updated.items[2]?.id).toBe(first!.id);
    expect(updated.items.map((item) => item.id)).not.toContain(second!.id);
    expect(updated).toMatchObject({ name: "Пусконаладка чиллера v2", minPhotos: 0 });

    const [, entry] = await auditOf(created.id);
    expect(entry).toMatchObject({
      action: "update",
      actorUserId: dispatcherA.userId,
      before: { name: "Пусконаладка чиллера", minPhotos: 2 },
      after: { name: "Пусконаладка чиллера v2", minPhotos: 0 },
    });
    expect((entry!.before as { items: unknown[] }).items).toHaveLength(3);
  });

  it("does not touch the checklists already attached to work orders (their own frozen copy), only new ones see the change", async () => {
    const template = await createTemplate(adminA, sample({ name: "Шаблон для копий" }));
    const customer = await createCustomer(adminA, { name: "Клиент" });
    const location = await createLocation(adminA, {
      customerId: customer.id,
      name: "Объект",
      address: "г. Алматы, ул. Абая 1",
    });
    const before = await createWorkOrder(dispatcherA, {
      locationId: location.id,
      title: "Заявка до правки",
      checklistTemplateId: template.id,
    });
    const checklistBefore = await getChecklist(dispatcherA, before.id);

    await updateTemplate(adminA, template.id, {
      name: "Шаблон для копий",
      minPhotos: 5,
      items: [{ label: "Совсем другой пункт", type: "text", required: true }],
    });
    await archiveTemplate(adminA, template.id);

    const checklistAfter = await getChecklist(dispatcherA, before.id);
    expect(checklistAfter).toEqual(checklistBefore);
    expect(checklistAfter?.items.map((item) => item.label)).toEqual([
      "Осмотр выполнен",
      "Давление нагнетания",
      "Замечания",
    ]);
    expect(checklistAfter?.minPhotos).toBe(2);

    await restoreTemplate(adminA, template.id);
    const after = await createWorkOrder(dispatcherA, {
      locationId: location.id,
      title: "Заявка после правки",
      checklistTemplateId: template.id,
    });
    const checklistNew = await getChecklist(dispatcherA, after.id);
    expect(checklistNew?.items.map((item) => item.label)).toEqual(["Совсем другой пункт"]);
    expect(checklistNew?.minPhotos).toBe(5);
  });

  it("refuses an archived template and a name that another template already has", async () => {
    const a = await createTemplate(adminA, sample({ name: "Первый шаблон" }));
    const b = await createTemplate(adminA, sample({ name: "Второй шаблон" }));
    await expect(updateTemplate(adminA, b.id, sample({ name: "Первый шаблон" }))).rejects.toMatchObject({
      code: "template_name_taken",
    });
    await archiveTemplate(adminA, a.id);
    const error = await updateTemplate(adminA, a.id, sample({ name: "Первый шаблон" })).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).toMatchObject({ code: "template_archived" });
  });

  it("validates like creation and changes nothing when the input is invalid", async () => {
    const created = await createTemplate(adminA, sample());
    await expect(updateTemplate(adminA, created.id, sample({ items: [] }))).rejects.toBeInstanceOf(ValidationError);
    expect(await getTemplate(adminA, created.id)).toEqual(created);
    expect(await auditOf(created.id)).toHaveLength(1);
  });

  it("does not see another organization's templates", async () => {
    const foreign = await createTemplate(adminB, sample({ name: "Чужой шаблон" }));
    for (const id of [foreign.id, "oops"]) {
      await expect(updateTemplate(adminA, id, sample())).rejects.toBeInstanceOf(NotFoundError);
    }
    expect((await getTemplate(adminB, foreign.id)).name).toBe("Чужой шаблон");
    expect(await auditOf(foreign.id)).toHaveLength(1);
  });

  it("is for admins and dispatchers only", async () => {
    const created = await createTemplate(adminA, sample());
    await expect(updateTemplate(technicianA, created.id, sample())).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("two edits at the same moment are applied one after the other (the last one wins, both are audited)", async () => {
    const created = await createTemplate(adminA, sample());
    const results = await Promise.allSettled([
      updateTemplate(adminA, created.id, sample({ name: "Правка один" })),
      updateTemplate(dispatcherA, created.id, sample({ name: "Правка два" })),
    ]);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    expect((await auditOf(created.id)).map((e) => e.action)).toEqual(["create", "update", "update"]);
  });
});

describe("archiveTemplate and restoreTemplate", () => {
  it("hides an archived template from new work orders and brings it back on restore", async () => {
    const template = await createTemplate(adminA, sample({ name: "Временный шаблон" }));
    const customer = await createCustomer(adminA, { name: "Клиент" });
    const location = await createLocation(adminA, {
      customerId: customer.id,
      name: "Объект",
      address: "г. Алматы, ул. Абая 1",
    });
    expect((await listChecklistTemplates(dispatcherA)).map((t) => t.id)).toContain(template.id);

    await archiveTemplate(adminA, template.id);
    expect((await listChecklistTemplates(dispatcherA)).map((t) => t.id)).not.toContain(template.id);
    await expect(
      createWorkOrder(dispatcherA, { locationId: location.id, title: "Заявка", checklistTemplateId: template.id }),
    ).rejects.toMatchObject({
      status: 409,
      code: "template_archived",
    });

    await restoreTemplate(dispatcherA, template.id);
    expect((await listChecklistTemplates(dispatcherA)).map((t) => t.id)).toContain(template.id);
    await expect(
      createWorkOrder(dispatcherA, { locationId: location.id, title: "Заявка", checklistTemplateId: template.id }),
    ).resolves.toBeDefined();
  });

  it("is idempotent and audits each real change once", async () => {
    const template = await createTemplate(adminA, sample());
    await archiveTemplate(adminA, template.id);
    await archiveTemplate(adminA, template.id);
    await restoreTemplate(adminA, template.id);
    await restoreTemplate(adminA, template.id);
    expect((await auditOf(template.id)).map((e) => e.action)).toEqual(["create", "archive", "restore"]);
  });

  it("does not see another organization's templates", async () => {
    const foreign = await createTemplate(adminB, sample({ name: "Чужой шаблон" }));
    for (const operation of [archiveTemplate, restoreTemplate]) {
      for (const id of [foreign.id, "oops"]) await expect(operation(adminA, id)).rejects.toBeInstanceOf(NotFoundError);
    }
    expect((await getTemplate(dispatcherB, foreign.id)).archivedAt).toBeNull();
  });

  it("is for admins and dispatchers only", async () => {
    const template = await createTemplate(adminA, sample());
    await expect(archiveTemplate(technicianA, template.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(restoreTemplate(technicianA, template.id)).rejects.toBeInstanceOf(ForbiddenError);
  });
});
