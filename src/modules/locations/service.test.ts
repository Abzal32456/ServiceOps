import { beforeEach, describe, expect, it } from "vitest";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { archiveCustomer, createCustomer, restoreCustomer } from "@/modules/customers";
import { contextFor, seedDemoWorld } from "../../../tests/helpers";
import {
  archiveLocation,
  createLocation,
  getLocation,
  listLocations,
  restoreLocation,
  updateLocation,
} from "./service";

let adminA: AuthContext;
let dispatcherA: AuthContext;
let technicianA: AuthContext;
let adminB: AuthContext;
let customerA: string; // customer of org A
let customerB: string; // customer of org B

beforeEach(async () => {
  const world = await seedDemoWorld();
  adminA = await contextFor(world.email(world.orgA, "admin"));
  dispatcherA = await contextFor(world.email(world.orgA, "dispatcher"));
  technicianA = await contextFor(world.email(world.orgA, "technician"));
  adminB = await contextFor(world.email(world.orgB, "admin"));
  customerA = (await createCustomer(adminA, { name: "Сеть A" })).id;
  customerB = (await createCustomer(adminB, { name: "Сеть B" })).id;
});

const input = (customerId: string, name: string, extra = {}) => ({
  customerId,
  name,
  address: "г. Алматы, ул. Абая 1",
  ...extra,
});
const make = (ctx: AuthContext, customerId: string, name: string) => createLocation(ctx, input(customerId, name));
const names = async (ctx: AuthContext, query = {}) => (await listLocations(ctx, query)).items.map((l) => l.name);
const code = async (promise: Promise<unknown>) => ((await promise.catch((e: unknown) => e)) as ConflictError).code;

describe("location permissions", () => {
  it("lets admin and dispatcher write", async () => {
    const created = await make(dispatcherA, customerA, "Магазин 1");
    await expect(
      updateLocation(dispatcherA, created.id, { name: "Магазин 1А", address: "ул. Абая 2" }),
    ).resolves.toBeTruthy();
    await expect(archiveLocation(dispatcherA, created.id)).resolves.toBeTruthy();
    await expect(restoreLocation(dispatcherA, created.id)).resolves.toBeTruthy();
    await expect(make(adminA, customerA, "Магазин 2")).resolves.toBeTruthy();
  });

  it("lets a technician read but not write", async () => {
    const location = await make(adminA, customerA, "Магазин");
    await expect(listLocations(technicianA)).resolves.toMatchObject({ total: 1 });
    await expect(getLocation(technicianA, location.id)).resolves.toMatchObject({ name: "Магазин" });

    await expect(make(technicianA, customerA, "Nope")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      updateLocation(technicianA, location.id, { name: "Nope", address: "ул. Абая 2" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(archiveLocation(technicianA, location.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(restoreLocation(technicianA, location.id)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.location.count()).toBe(1);
  });
});

describe("location validation", () => {
  it("requires customerId, name and address, with stable codes", async () => {
    const error = await createLocation(adminA, {}).catch((e: unknown) => e);
    expect((error as ValidationError).fields).toEqual({
      customerId: ["invalid_id"],
      name: ["required"],
      address: ["required"],
    });
  });

  it("rejects a malformed customerId and too short values", async () => {
    const error = await createLocation(adminA, { customerId: "123", name: "a", address: "x" }).catch((e: unknown) => e);
    expect((error as ValidationError).fields).toEqual({
      customerId: ["invalid_id"],
      name: ["too_short"],
      address: ["too_short"],
    });
  });

  it("rejects an invalid phone and normalizes optional fields", async () => {
    const bad = await createLocation(adminA, input(customerA, "Магазин", { phone: "call me" })).catch(
      (e: unknown) => e,
    );
    expect((bad as ValidationError).fields).toEqual({ phone: ["invalid_phone"] });

    const ok = await createLocation(
      adminA,
      input(customerA, "  Магазин  ", { contactName: "", accessNotes: "  Вход со двора " }),
    );
    expect(ok).toMatchObject({ name: "Магазин", contactName: null, phone: null, accessNotes: "Вход со двора" });
  });
});

describe("a location is bound to a customer of the same organization", () => {
  it("creates a location under the caller's own customer", async () => {
    const created = await make(adminA, customerA, "Магазин");
    expect(created).toMatchObject({ customerId: customerA, customerName: "Сеть A", archivedAt: null });
    const stored = await db.location.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.organizationId).toBe(adminA.organizationId);
  });

  it("refuses a customer of another organization exactly like a missing customer", async () => {
    const foreign = await createLocation(adminA, input(customerB, "Подмена")).catch((e: unknown) => e);
    const missing = await createLocation(adminA, input("019a0000-0000-7000-8000-000000000000", "Подмена")).catch(
      (e: unknown) => e,
    );

    expect(foreign).toBeInstanceOf(ValidationError);
    expect((foreign as ValidationError).fields).toEqual({ customerId: ["customer_not_found"] });
    expect((missing as ValidationError).fields).toEqual((foreign as ValidationError).fields);
    expect(await db.location.count()).toBe(0);
  });

  it("refuses to create a location under an archived customer", async () => {
    await archiveCustomer(adminA, customerA);
    expect(await code(make(adminA, customerA, "Магазин"))).toBe("customer_archived");
  });

  it("cannot move a location to another customer, even one of the same organization", async () => {
    const other = (await createCustomer(adminA, { name: "Другая сеть" })).id;
    const location = await make(adminA, customerA, "Магазин");
    const updated = await updateLocation(adminA, location.id, {
      name: "Магазин",
      address: "ул. Абая 1",
      customerId: other,
    });
    expect(updated.customerId).toBe(customerA);
  });
});

describe("location CRUD", () => {
  it("reads and updates a location (full replace)", async () => {
    const created = await createLocation(adminA, input(customerA, "Магазин", { contactName: "Серик" }));
    expect(await getLocation(adminA, created.id)).toMatchObject({ contactName: "Серик" });
    const updated = await updateLocation(adminA, created.id, { name: "Магазин 2", address: "ул. Абая 5" });
    expect(updated).toMatchObject({ name: "Магазин 2", address: "ул. Абая 5", contactName: null });
  });

  it("answers 404 for an unknown or non-uuid id", async () => {
    await expect(getLocation(adminA, "019a0000-0000-7000-8000-000000000000")).rejects.toBeInstanceOf(NotFoundError);
    await expect(getLocation(adminA, "oops")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("location list: filter, search and pagination", () => {
  let otherCustomer: string;

  beforeEach(async () => {
    otherCustomer = (await createCustomer(adminA, { name: "Другая сеть" })).id;
    for (let i = 1; i <= 25; i++) await make(adminA, customerA, `Магазин ${String(i).padStart(2, "0")}`);
    await make(adminA, otherCustomer, "Склад Север");
  });

  it("filters by customer", async () => {
    expect((await listLocations(adminA, { customerId: customerA })).total).toBe(25);
    expect(await names(adminA, { customerId: otherCustomer })).toEqual(["Склад Север"]);
    expect((await listLocations(adminA)).total).toBe(26);
  });

  it("rejects a malformed customerId filter instead of ignoring it", async () => {
    await expect(listLocations(adminA, { customerId: "junk" })).rejects.toBeInstanceOf(ValidationError);
  });

  it("paginates the customer's locations without overlap", async () => {
    const first = await listLocations(adminA, { customerId: customerA, pageSize: 10 });
    expect(first).toMatchObject({ total: 25, pageCount: 3 });
    const seen = [...first.items];
    for (const page of [2, 3])
      seen.push(...(await listLocations(adminA, { customerId: customerA, pageSize: 10, page })).items);
    expect(new Set(seen.map((l) => l.id)).size).toBe(25);
  });

  it("searches by name, case-insensitively, within a customer", async () => {
    expect(await names(adminA, { customerId: customerA, q: "магазин 2" })).toHaveLength(6);
    expect(await names(adminA, { q: "СЕВЕР" })).toEqual(["Склад Север"]);
  });
});

describe("location archiving", () => {
  it("moves a location between the active and archived lists and back", async () => {
    const location = await make(adminA, customerA, "Магазин");
    const archived = await archiveLocation(adminA, location.id);
    expect(archived.archivedAt).toBeInstanceOf(Date);
    expect(await names(adminA)).toEqual([]);
    expect(await names(adminA, { status: "archived" })).toEqual(["Магазин"]);
    expect((await restoreLocation(adminA, location.id)).archivedAt).toBeNull();
    expect(await names(adminA)).toEqual(["Магазин"]);
  });

  it("is idempotent and keeps the original archive time", async () => {
    const location = await make(adminA, customerA, "Магазин");
    const first = await archiveLocation(adminA, location.id);
    expect((await archiveLocation(adminA, location.id)).archivedAt).toEqual(first.archivedAt);
  });

  it("makes an archived location read-only", async () => {
    const location = await make(adminA, customerA, "Магазин");
    await archiveLocation(adminA, location.id);
    expect(await code(updateLocation(adminA, location.id, { name: "Новое имя", address: "ул. Абая 9" }))).toBe(
      "archived",
    );
  });
});

describe("archiving a customer that has locations (decision: forbid, no cascade)", () => {
  it("refuses while the customer has an active location, and changes nothing", async () => {
    const location = await make(adminA, customerA, "Магазин");
    expect(await code(archiveCustomer(adminA, customerA))).toBe("customer_has_active_locations");
    expect(await names(adminA)).toEqual(["Магазин"]);
    expect((await getLocation(adminA, location.id)).archivedAt).toBeNull();
    expect((await db.customer.findUniqueOrThrow({ where: { id: customerA } })).archivedAt).toBeNull();
  });

  it("succeeds once every location is archived, and ignores other customers' locations", async () => {
    const other = (await createCustomer(adminA, { name: "Другая сеть" })).id;
    await make(adminA, other, "Чужой магазин");
    const a = await make(adminA, customerA, "Магазин 1");
    const b = await make(adminA, customerA, "Магазин 2");
    await archiveLocation(adminA, a.id);
    expect(await code(archiveCustomer(adminA, customerA))).toBe("customer_has_active_locations");
    await archiveLocation(adminA, b.id);
    await expect(archiveCustomer(adminA, customerA)).resolves.toMatchObject({ archivedAt: expect.any(Date) });
  });

  it("does not count another organization's locations", async () => {
    await make(adminB, customerB, "Магазин B");
    await expect(archiveCustomer(adminA, customerA)).resolves.toMatchObject({ archivedAt: expect.any(Date) });
  });

  it("keeps locations archived when the customer is restored, and blocks restoring them under an archived customer", async () => {
    const location = await make(adminA, customerA, "Магазин");
    await archiveLocation(adminA, location.id);
    await archiveCustomer(adminA, customerA);

    expect(await code(restoreLocation(adminA, location.id))).toBe("customer_archived");
    await restoreCustomer(adminA, customerA);
    expect((await getLocation(adminA, location.id)).archivedAt).not.toBeNull(); // no cascade on restore
    await expect(restoreLocation(adminA, location.id)).resolves.toMatchObject({ archivedAt: null });
  });
});

describe("locations: tenant isolation", () => {
  it("lists only the caller's locations", async () => {
    await make(adminA, customerA, "Магазин A");
    await make(adminB, customerB, "Магазин B");
    expect(await names(adminA)).toEqual(["Магазин A"]);
    expect(await names(adminB)).toEqual(["Магазин B"]);
    expect(await names(adminA, { q: "Магазин B" })).toEqual([]);
    expect((await listLocations(adminA)).total).toBe(1);
  });

  it("filtering by another organization's customer id returns nothing", async () => {
    await make(adminB, customerB, "Магазин B");
    expect((await listLocations(adminA, { customerId: customerB })).items).toEqual([]);
    expect((await listLocations(adminA, { customerId: customerB, status: "archived" })).total).toBe(0);
  });

  it("getLocation answers 404 for another organization's location", async () => {
    const b = await make(adminB, customerB, "Секрет B");
    await expect(getLocation(adminA, b.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("createLocation ignores an organizationId in the input", async () => {
    const created = await createLocation(
      adminA,
      input(customerA, "Магазин", { organizationId: adminB.organizationId }),
    );
    expect((await db.location.findUniqueOrThrow({ where: { id: created.id } })).organizationId).toBe(
      adminA.organizationId,
    );
    expect(await names(adminB)).toEqual([]);
  });

  it("updateLocation cannot touch another organization's location", async () => {
    const b = await make(adminB, customerB, "Неприкосновенный");
    await expect(updateLocation(adminA, b.id, { name: "Взломан", address: "ул. Абая 1" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect((await getLocation(adminB, b.id)).name).toBe("Неприкосновенный");
  });

  it("archiveLocation and restoreLocation cannot touch another organization's location", async () => {
    const b = await make(adminB, customerB, "Живой B");
    await expect(archiveLocation(adminA, b.id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await getLocation(adminB, b.id)).archivedAt).toBeNull();
    await archiveLocation(adminB, b.id);
    await expect(restoreLocation(adminA, b.id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await getLocation(adminB, b.id)).archivedAt).not.toBeNull();
  });
});
