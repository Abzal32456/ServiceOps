import { beforeEach, describe, expect, it } from "vitest";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { contextFor, seedDemoWorld } from "../../../tests/helpers";
import {
  archiveCustomer,
  createCustomer,
  getCustomer,
  listCustomers,
  restoreCustomer,
  updateCustomer,
} from "./service";

let adminA: AuthContext;
let dispatcherA: AuthContext;
let technicianA: AuthContext;
let adminB: AuthContext;

beforeEach(async () => {
  const world = await seedDemoWorld();
  adminA = await contextFor(world.email(world.orgA, "admin"));
  dispatcherA = await contextFor(world.email(world.orgA, "dispatcher"));
  technicianA = await contextFor(world.email(world.orgA, "technician"));
  adminB = await contextFor(world.email(world.orgB, "admin"));
});

const make = (ctx: AuthContext, name: string) => createCustomer(ctx, { name });
const names = async (ctx: AuthContext, query = {}) => (await listCustomers(ctx, query)).items.map((c) => c.name);

describe("customer permissions", () => {
  it("lets admin and dispatcher write", async () => {
    await expect(make(adminA, "Admin Made")).resolves.toMatchObject({ name: "Admin Made" });
    const created = await make(dispatcherA, "Dispatcher Made");
    await expect(updateCustomer(dispatcherA, created.id, { name: "Renamed" })).resolves.toBeTruthy();
    await expect(archiveCustomer(dispatcherA, created.id)).resolves.toBeTruthy();
    await expect(restoreCustomer(dispatcherA, created.id)).resolves.toBeTruthy();
  });

  it("lets a technician read but not write", async () => {
    const customer = await make(adminA, "Магнит");
    await expect(listCustomers(technicianA)).resolves.toMatchObject({ total: 1 });
    await expect(getCustomer(technicianA, customer.id)).resolves.toMatchObject({ name: "Магнит" });

    await expect(make(technicianA, "Nope")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(updateCustomer(technicianA, customer.id, { name: "Nope" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(archiveCustomer(technicianA, customer.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(restoreCustomer(technicianA, customer.id)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.customer.count()).toBe(1);
  });
});

describe("customer validation", () => {
  it("rejects a missing or too short name, with stable codes", async () => {
    const missing = await createCustomer(adminA, {}).catch((e: unknown) => e);
    expect((missing as ValidationError).fields).toEqual({ name: ["required"] });
    const short = await createCustomer(adminA, { name: " a " }).catch((e: unknown) => e);
    expect((short as ValidationError).fields).toEqual({ name: ["too_short"] });
    const long = await createCustomer(adminA, { name: "x".repeat(201) }).catch((e: unknown) => e);
    expect((long as ValidationError).fields).toEqual({ name: ["too_long"] });
  });

  it("rejects an invalid email and phone", async () => {
    const error = await createCustomer(adminA, { name: "Valid", email: "nope", phone: "abc" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).fields).toMatchObject({
      email: ["invalid_email"],
      phone: ["invalid_phone"],
    });
  });

  it("trims text, lowercases email and turns empty optional fields into null", async () => {
    const created = await createCustomer(adminA, {
      name: "  Холод Плюс  ",
      contactName: "",
      phone: "+7 (727) 123-45-67",
      email: " Info@Holod.TEST ",
      notes: "   ",
    });
    expect(created).toMatchObject({
      name: "Холод Плюс",
      contactName: null,
      phone: "+7 (727) 123-45-67",
      email: "info@holod.test",
      notes: null,
    });
  });

  it("rejects non-object input", async () => {
    await expect(createCustomer(adminA, "nope")).rejects.toBeInstanceOf(ValidationError);
    await expect(createCustomer(adminA, null)).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("customer CRUD", () => {
  it("creates, reads, updates and lists a customer", async () => {
    const created = await createCustomer(adminA, { name: "Арман", contactName: "Серик" });
    expect(await getCustomer(adminA, created.id)).toMatchObject({
      name: "Арман",
      contactName: "Серик",
      archivedAt: null,
    });

    const updated = await updateCustomer(adminA, created.id, { name: "Арман Плюс" });
    expect(updated).toMatchObject({ name: "Арман Плюс", contactName: null }); // full replace
    expect(await names(adminA)).toEqual(["Арман Плюс"]);
  });

  it("answers 404 for an unknown id and for a non-uuid id", async () => {
    await expect(getCustomer(adminA, "019a0000-0000-7000-8000-000000000000")).rejects.toBeInstanceOf(NotFoundError);
    await expect(getCustomer(adminA, "123")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("customer search", () => {
  beforeEach(async () => {
    for (const name of ["Холод Плюс", "ХОЛОДИЛЬНИК-СЕРВИС", "Арман", "100% скидка", "a_b"]) {
      await make(adminA, name);
    }
  });

  it("matches a substring case-insensitively, including Cyrillic", async () => {
    // Order is the database collation's business; assert the matching set only.
    expect((await names(adminA, { q: "холод" })).sort()).toEqual(["Холод Плюс", "ХОЛОДИЛЬНИК-СЕРВИС"].sort());
    expect(await names(adminA, { q: "РМАН" })).toEqual(["Арман"]);
    expect(await names(adminA, { q: "  арман  " })).toEqual(["Арман"]);
  });

  it("treats % and _ literally", async () => {
    expect(await names(adminA, { q: "%" })).toEqual(["100% скидка"]);
    expect(await names(adminA, { q: "a_b" })).toEqual(["a_b"]);
    expect(await names(adminA, { q: "_" })).toEqual(["a_b"]);
  });

  it("returns everything for an empty query and nothing for no match", async () => {
    expect((await listCustomers(adminA, { q: "" })).total).toBe(5);
    expect((await listCustomers(adminA, { q: "zzz" })).total).toBe(0);
  });
});

describe("customer pagination", () => {
  beforeEach(async () => {
    for (let i = 1; i <= 25; i++) await make(adminA, `Клиент ${String(i).padStart(2, "0")}`);
  });

  it("returns 20 per page by default with correct totals", async () => {
    const first = await listCustomers(adminA);
    expect(first).toMatchObject({ total: 25, page: 1, pageSize: 20, pageCount: 2 });
    expect(first.items).toHaveLength(20);
    const second = await listCustomers(adminA, { page: 2 });
    expect(second.items).toHaveLength(5);
  });

  it("pages never overlap and cover everything in name order", async () => {
    const seen: string[] = [];
    for (const page of [1, 2, 3]) seen.push(...(await names(adminA, { page, pageSize: 10 })));
    expect(seen).toHaveLength(25);
    expect(new Set(seen).size).toBe(25);
    expect(seen).toEqual([...seen].sort((a, b) => a.localeCompare(b, "ru")));
  });

  it("gives an empty page past the end and falls back to defaults on junk", async () => {
    expect((await listCustomers(adminA, { page: 99 })).items).toEqual([]);
    expect(await listCustomers(adminA, { page: "abc", pageSize: "-5", status: "bogus" })).toMatchObject({
      page: 1,
      pageSize: 20,
      total: 25,
    });
    expect((await listCustomers(adminA, { pageSize: 100000 })).pageSize).toBe(20);
  });

  it("combines search and pagination", async () => {
    const result = await listCustomers(adminA, { q: "клиент 2", pageSize: 3 });
    expect(result.total).toBe(6); // 20..25
    expect(result.items).toHaveLength(3);
    expect(result.pageCount).toBe(2);
  });
});

describe("customer archiving", () => {
  it("moves a customer between the active and archived lists", async () => {
    const customer = await make(adminA, "Архивный");
    const archived = await archiveCustomer(adminA, customer.id);
    expect(archived.archivedAt).toBeInstanceOf(Date);
    expect(await names(adminA)).toEqual([]);
    expect(await names(adminA, { status: "archived" })).toEqual(["Архивный"]);

    const restored = await restoreCustomer(adminA, customer.id);
    expect(restored.archivedAt).toBeNull();
    expect(await names(adminA)).toEqual(["Архивный"]);
  });

  it("is idempotent and keeps the original archive time", async () => {
    const customer = await make(adminA, "Дважды");
    const first = await archiveCustomer(adminA, customer.id);
    const second = await archiveCustomer(adminA, customer.id);
    expect(second.archivedAt).toEqual(first.archivedAt);
    expect((await restoreCustomer(adminA, customer.id)).archivedAt).toBeNull();
    expect((await restoreCustomer(adminA, customer.id)).archivedAt).toBeNull();
  });

  it("makes an archived customer read-only until restored", async () => {
    const customer = await make(adminA, "Только чтение");
    await archiveCustomer(adminA, customer.id);
    const error = await updateCustomer(adminA, customer.id, { name: "Изменён" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).code).toBe("archived");
    expect((await getCustomer(adminA, customer.id)).name).toBe("Только чтение");
  });
});

describe("customers: tenant isolation", () => {
  it("lists only the caller's customers, with correct totals", async () => {
    await make(adminA, "Клиент A");
    await make(adminB, "Клиент B1");
    await make(adminB, "Клиент B2");

    expect(await names(adminA)).toEqual(["Клиент A"]);
    expect(await names(adminB)).toEqual(["Клиент B1", "Клиент B2"]);
    expect((await listCustomers(adminA)).total).toBe(1);
    // Searching for the other organization's data finds nothing.
    expect(await names(adminA, { q: "Клиент B" })).toEqual([]);
    expect(await names(adminB, { q: "Клиент A" })).toEqual([]);
  });

  it("does not list another organization's archived customers either", async () => {
    const b = await make(adminB, "Архив B");
    await archiveCustomer(adminB, b.id);
    expect(await names(adminA, { status: "archived" })).toEqual([]);
  });

  it("getCustomer answers 404 for another organization's customer", async () => {
    const b = await make(adminB, "Секрет B");
    await expect(getCustomer(adminA, b.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("createCustomer always uses the caller's organization, even if the input names another", async () => {
    const created = await createCustomer(adminA, { name: "Подделка", organizationId: adminB.organizationId });
    const stored = await db.customer.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.organizationId).toBe(adminA.organizationId);
    expect(await names(adminB)).toEqual([]);
  });

  it("updateCustomer cannot touch another organization's customer", async () => {
    const b = await make(adminB, "Неприкосновенный");
    await expect(updateCustomer(adminA, b.id, { name: "Взломан" })).rejects.toBeInstanceOf(NotFoundError);
    expect((await getCustomer(adminB, b.id)).name).toBe("Неприкосновенный");
  });

  it("archiveCustomer and restoreCustomer cannot touch another organization's customer", async () => {
    const b = await make(adminB, "Живой B");
    await expect(archiveCustomer(adminA, b.id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await getCustomer(adminB, b.id)).archivedAt).toBeNull();

    await archiveCustomer(adminB, b.id);
    await expect(restoreCustomer(adminA, b.id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await getCustomer(adminB, b.id)).archivedAt).not.toBeNull();
  });
});
