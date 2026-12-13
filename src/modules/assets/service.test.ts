import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { createCustomer } from "@/modules/customers";
import { archiveLocation, createLocation } from "@/modules/locations";
import { contextFor, seedDemoWorld } from "../../../tests/helpers";
import {
  archiveAsset,
  createAsset,
  getAsset,
  getAssetByQrToken,
  listAssets,
  restoreAsset,
  updateAsset,
} from "./service";

let adminA: AuthContext;
let dispatcherA: AuthContext;
let technicianA: AuthContext;
let adminB: AuthContext;
let locationA: string;
let locationA2: string;
let locationB: string;

beforeEach(async () => {
  const world = await seedDemoWorld();
  adminA = await contextFor(world.email(world.orgA, "admin"));
  dispatcherA = await contextFor(world.email(world.orgA, "dispatcher"));
  technicianA = await contextFor(world.email(world.orgA, "technician"));
  adminB = await contextFor(world.email(world.orgB, "admin"));
  const customerA = (await createCustomer(adminA, { name: "Сеть A" })).id;
  const customerB = (await createCustomer(adminB, { name: "Сеть B" })).id;
  const site = (customerId: string, name: string) => ({ customerId, name, address: "г. Алматы, ул. Абая 1" });
  locationA = (await createLocation(adminA, site(customerA, "Магазин A1"))).id;
  locationA2 = (await createLocation(adminA, site(customerA, "Магазин A2"))).id;
  locationB = (await createLocation(adminB, site(customerB, "Магазин B1"))).id;
});

const input = (locationId: string, name: string, extra: Record<string, unknown> = {}) => ({
  locationId,
  name,
  category: "refrigeration",
  ...extra,
});
const make = (ctx: AuthContext, locationId: string, name: string, extra = {}) =>
  createAsset(ctx, input(locationId, name, extra));
const names = async (ctx: AuthContext, query = {}) => (await listAssets(ctx, query)).items.map((a) => a.name);
const code = async (promise: Promise<unknown>) => ((await promise.catch((e: unknown) => e)) as ConflictError).code;
const auditRows = () => db.auditLog.findMany({ orderBy: { createdAt: "asc" } });

describe("asset permissions", () => {
  it("lets admin and dispatcher write", async () => {
    const created = await make(dispatcherA, locationA, "Витрина 1");
    await expect(updateAsset(dispatcherA, created.id, { name: "Витрина 1А", category: "hvac" })).resolves.toBeTruthy();
    await expect(archiveAsset(dispatcherA, created.id)).resolves.toBeTruthy();
    await expect(restoreAsset(dispatcherA, created.id)).resolves.toBeTruthy();
    await expect(make(adminA, locationA, "Витрина 2")).resolves.toBeTruthy();
  });

  it("lets a technician read but not write, and writes nothing, not even audit", async () => {
    const asset = await make(adminA, locationA, "Витрина");
    const before = await db.auditLog.count();
    await expect(listAssets(technicianA)).resolves.toMatchObject({ total: 1 });
    await expect(getAsset(technicianA, asset.id)).resolves.toMatchObject({ name: "Витрина" });
    await expect(getAssetByQrToken(technicianA, asset.qrToken)).resolves.toMatchObject({ id: asset.id });

    await expect(make(technicianA, locationA, "Nope")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(updateAsset(technicianA, asset.id, { name: "Nope", category: "other" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(archiveAsset(technicianA, asset.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(restoreAsset(technicianA, asset.id)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.asset.count()).toBe(1);
    expect(await db.auditLog.count()).toBe(before);
  });
});

describe("asset validation", () => {
  it("requires locationId, name and category with stable codes", async () => {
    const error = await createAsset(adminA, {}).catch((e: unknown) => e);
    expect((error as ValidationError).fields).toEqual({
      locationId: ["invalid_id"],
      name: ["required"],
      category: ["invalid_category"],
    });
  });

  it("rejects an unknown category and a too short name", async () => {
    const error = await createAsset(adminA, input(locationA, "x", { category: "boiler" })).catch((e: unknown) => e);
    expect((error as ValidationError).fields).toEqual({ name: ["too_short"], category: ["invalid_category"] });
  });

  it("validates the installation date", async () => {
    const fields = async (installedAt: string) =>
      ((await createAsset(adminA, input(locationA, "Агрегат", { installedAt })).catch((e: unknown) => e)) as ValidationError).fields;
    expect(await fields("2020-13-45")).toEqual({ installedAt: ["invalid_date"] });
    expect(await fields("2020-02-30")).toEqual({ installedAt: ["invalid_date"] });
    expect(await fields("12.05.2020")).toEqual({ installedAt: ["invalid_date"] });
    expect(await fields("2999-01-01")).toEqual({ installedAt: ["date_in_future"] });
    expect(await db.asset.count()).toBe(0);
  });

  it("normalizes optional fields and returns the date as YYYY-MM-DD", async () => {
    const created = await make(adminA, locationA, "  Чиллер  ", {
      manufacturer: "",
      model: " X-100 ",
      serialNumber: "  SN-1 ",
      installedAt: "2021-06-15",
      notes: "   ",
    });
    expect(created).toMatchObject({
      name: "Чиллер",
      category: "refrigeration",
      manufacturer: null,
      model: "X-100",
      serialNumber: "SN-1",
      installedAt: "2021-06-15",
      notes: null,
      locationName: "Магазин A1",
      customerName: "Сеть A",
      archivedAt: null,
    });
  });
});

describe("an asset is bound to an active location of the same organization", () => {
  it("creates an asset under the caller's location", async () => {
    const created = await make(adminA, locationA, "Витрина");
    expect(created.locationId).toBe(locationA);
    const stored = await db.asset.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.organizationId).toBe(adminA.organizationId);
  });

  it("refuses another organization's location exactly like a missing one, and stores nothing", async () => {
    const foreign = await make(adminA, locationB, "Подмена").catch((e: unknown) => e);
    const missing = await make(adminA, "019a0000-0000-7000-8000-000000000000", "Подмена").catch((e: unknown) => e);
    expect(foreign).toBeInstanceOf(ValidationError);
    expect((foreign as ValidationError).fields).toEqual({ locationId: ["location_not_found"] });
    expect((missing as ValidationError).fields).toEqual((foreign as ValidationError).fields);
    expect(await db.asset.count()).toBe(0);
    expect(await db.auditLog.count()).toBe(0);
  });

  it("refuses an archived location", async () => {
    await archiveLocation(adminA, locationA);
    expect(await code(make(adminA, locationA, "Витрина"))).toBe("location_archived");
    expect(await db.asset.count()).toBe(0);
  });

  it("cannot move an asset to another location, even one of the same organization", async () => {
    const asset = await make(adminA, locationA, "Витрина");
    const updated = await updateAsset(adminA, asset.id, { name: "Витрина", category: "hvac", locationId: locationA2 });
    expect(updated.locationId).toBe(locationA);
  });
});

describe("QR token", () => {
  it("is 16 random bytes in base64url (22 characters) and unique per asset", async () => {
    const tokens = new Set<string>();
    for (let i = 0; i < 20; i++) tokens.add((await make(adminA, locationA, `Агрегат ${i + 10}`)).qrToken);
    expect(tokens.size).toBe(20);
    for (const token of tokens) {
      expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
      expect(Buffer.from(token, "base64url")).toHaveLength(16);
    }
  });

  it("is never changed by update, archive or restore", async () => {
    const asset = await make(adminA, locationA, "Витрина");
    await updateAsset(adminA, asset.id, { name: "Витрина 2", category: "hvac", serialNumber: "S1" });
    expect((await getAsset(adminA, asset.id)).qrToken).toBe(asset.qrToken);
    await archiveAsset(adminA, asset.id);
    await restoreAsset(adminA, asset.id);
    expect((await getAsset(adminA, asset.id)).qrToken).toBe(asset.qrToken);
    expect((await getAssetByQrToken(adminA, asset.qrToken)).id).toBe(asset.id);
  });

  it("ignores a qrToken sent in the update input", async () => {
    const asset = await make(adminA, locationA, "Витрина");
    await updateAsset(adminA, asset.id, { name: "Витрина", category: "other", qrToken: "A".repeat(22) });
    expect((await getAsset(adminA, asset.id)).qrToken).toBe(asset.qrToken);
  });

  it("resolves a token of the caller's organization, also for archived assets", async () => {
    const asset = await make(adminA, locationA, "Витрина");
    await archiveAsset(adminA, asset.id);
    const found = await getAssetByQrToken(adminA, asset.qrToken);
    expect(found).toMatchObject({ id: asset.id, name: "Витрина" });
    expect(found.archivedAt).not.toBeNull();
  });

  it("answers the same 404 for another organization's token, an unknown token and a malformed token", async () => {
    const foreign = await make(adminB, locationB, "Секрет B");
    const unknownToken = "A".repeat(22);
    const errors = await Promise.all(
      [foreign.qrToken, unknownToken, "short", "", "a".repeat(23), "!".repeat(22), "%2e%2e/%2e%2e"].map(
        (token) => getAssetByQrToken(adminA, token).catch((e: unknown) => e),
      ),
    );
    for (const error of errors) {
      expect(error).toBeInstanceOf(NotFoundError);
      expect(error).toMatchObject({ status: 404, code: "not_found", fields: undefined });
    }
    // ...and the owner can still use it.
    await expect(getAssetByQrToken(adminB, foreign.qrToken)).resolves.toMatchObject({ id: foreign.id });
  });
});

describe("serial numbers are not unique, but duplicates are reported", () => {
  it("allows the same serial number twice, in one organization and in different ones", async () => {
    await make(adminA, locationA, "Первый", { serialNumber: "SN-777" });
    await expect(make(adminA, locationA2, "Второй", { serialNumber: "SN-777" })).resolves.toBeTruthy();
    await expect(make(adminB, locationB, "Чужой", { serialNumber: "SN-777" })).resolves.toBeTruthy();
    expect(await db.asset.count({ where: { serialNumber: "SN-777" } })).toBe(3);
  });

  it("lists other active assets of the same organization with the same serial, case-insensitively", async () => {
    const first = await make(adminA, locationA, "Первый", { serialNumber: "sn-777" });
    const second = await make(adminA, locationA2, "Второй", { serialNumber: "SN-777" });
    await make(adminA, locationA, "Другой серийник", { serialNumber: "SN-778" });
    await make(adminA, locationA, "Без серийника");

    const detail = await getAsset(adminA, first.id);
    expect(detail.serialDuplicates).toEqual([{ id: second.id, name: "Второй", locationName: "Магазин A2" }]);
    expect((await getAsset(adminA, second.id)).serialDuplicates.map((d) => d.id)).toEqual([first.id]);
  });

  it("never reports its own record, archived assets, assets without a serial or another organization's assets", async () => {
    const asset = await make(adminA, locationA, "Основной", { serialNumber: "SN-1" });
    expect((await getAsset(adminA, asset.id)).serialDuplicates).toEqual([]);

    const archived = await make(adminA, locationA, "Старый", { serialNumber: "SN-1" });
    await archiveAsset(adminA, archived.id);
    await make(adminB, locationB, "Чужой", { serialNumber: "SN-1" });
    expect((await getAsset(adminA, asset.id)).serialDuplicates).toEqual([]);
    expect((await getAsset(adminA, (await make(adminA, locationA, "Без", {})).id)).serialDuplicates).toEqual([]);
  });

  it("treats % and _ in a serial number literally", async () => {
    const a = await make(adminA, locationA, "Агрегат 1", { serialNumber: "A_B" });
    await make(adminA, locationA, "Агрегат 2", { serialNumber: "AxB" });
    await make(adminA, locationA, "Агрегат 3", { serialNumber: "%" });
    expect((await getAsset(adminA, a.id)).serialDuplicates).toEqual([]);
  });

  it("shows at most five duplicates", async () => {
    const first = await make(adminA, locationA, "Агрегат 0", { serialNumber: "DUP" });
    for (let i = 1; i <= 7; i++) await make(adminA, locationA, `Агрегат ${i}`, { serialNumber: "DUP" });
    expect((await getAsset(adminA, first.id)).serialDuplicates).toHaveLength(5);
  });
});

describe("asset CRUD, list and search", () => {
  it("reads and updates an asset (full replace)", async () => {
    const created = await make(adminA, locationA, "Витрина", { manufacturer: "Carrier", serialNumber: "S-1" });
    const updated = await updateAsset(adminA, created.id, { name: "Витрина 2", category: "hvac", model: "Z" });
    expect(updated).toMatchObject({ name: "Витрина 2", category: "hvac", model: "Z", manufacturer: null, serialNumber: null });
  });

  it("answers 404 for an unknown or non-uuid id", async () => {
    await expect(getAsset(adminA, "019a0000-0000-7000-8000-000000000000")).rejects.toBeInstanceOf(NotFoundError);
    await expect(getAsset(adminA, "oops")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("filters by location, searches by name and paginates", async () => {
    for (let i = 1; i <= 25; i++) await make(adminA, locationA, `Витрина ${String(i).padStart(2, "0")}`);
    await make(adminA, locationA2, "Чиллер Север");

    expect((await listAssets(adminA, { locationId: locationA })).total).toBe(25);
    expect(await names(adminA, { locationId: locationA2 })).toEqual(["Чиллер Север"]);
    expect(await names(adminA, { q: "ЧИЛЛЕР" })).toEqual(["Чиллер Север"]);
    expect((await listAssets(adminA, { locationId: locationA, q: "витрина 2" })).total).toBe(6);
    const seen = new Set<string>();
    for (const page of [1, 2, 3]) {
      for (const asset of (await listAssets(adminA, { locationId: locationA, pageSize: 10, page })).items) seen.add(asset.id);
    }
    expect(seen.size).toBe(25);
    await expect(listAssets(adminA, { locationId: "junk" })).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("asset archiving", () => {
  it("moves an asset between the active and archived lists and back", async () => {
    const asset = await make(adminA, locationA, "Витрина");
    expect((await archiveAsset(adminA, asset.id)).archivedAt).toBeInstanceOf(Date);
    expect(await names(adminA)).toEqual([]);
    expect(await names(adminA, { status: "archived" })).toEqual(["Витрина"]);
    expect((await restoreAsset(adminA, asset.id)).archivedAt).toBeNull();
    expect(await names(adminA)).toEqual(["Витрина"]);
  });

  it("is idempotent: no second audit record and the original archive time is kept", async () => {
    const asset = await make(adminA, locationA, "Витрина");
    const first = await archiveAsset(adminA, asset.id);
    expect((await archiveAsset(adminA, asset.id)).archivedAt).toEqual(first.archivedAt);
    await restoreAsset(adminA, asset.id);
    await restoreAsset(adminA, asset.id);
    expect((await auditRows()).map((r) => r.action)).toEqual(["create", "archive", "restore"]);
  });

  it("makes an archived asset read-only", async () => {
    const asset = await make(adminA, locationA, "Витрина");
    await archiveAsset(adminA, asset.id);
    expect(await code(updateAsset(adminA, asset.id, { name: "Новое", category: "other" }))).toBe("archived");
  });

  it("refuses to restore an asset into an archived location", async () => {
    const asset = await make(adminA, locationA, "Витрина");
    await archiveAsset(adminA, asset.id);
    await archiveLocation(adminA, locationA);
    expect(await code(restoreAsset(adminA, asset.id))).toBe("location_archived");
  });
});

describe("archiving a location that has assets (decision: forbid, as in ADR 0003)", () => {
  it("refuses while the location has an active asset, and changes nothing", async () => {
    await make(adminA, locationA, "Витрина");
    expect(await code(archiveLocation(adminA, locationA))).toBe("location_has_active_assets");
    expect((await db.location.findUniqueOrThrow({ where: { id: locationA } })).archivedAt).toBeNull();
  });

  it("succeeds once every asset is archived, ignoring other locations' assets", async () => {
    await make(adminA, locationA2, "Чужой для A1");
    const a = await make(adminA, locationA, "Витрина 1");
    const b = await make(adminA, locationA, "Витрина 2");
    await archiveAsset(adminA, a.id);
    expect(await code(archiveLocation(adminA, locationA))).toBe("location_has_active_assets");
    await archiveAsset(adminA, b.id);
    await expect(archiveLocation(adminA, locationA)).resolves.toMatchObject({ archivedAt: expect.any(Date) });
  });

  it("does not count another organization's assets", async () => {
    await make(adminB, locationB, "Витрина B");
    await expect(archiveLocation(adminA, locationA)).resolves.toMatchObject({ archivedAt: expect.any(Date) });
  });
});

describe("audit trail of assets", () => {
  it("records create with a null before and the full allow-listed after", async () => {
    const asset = await make(adminA, locationA, "Витрина", { manufacturer: "Carrier", serialNumber: "S-1", installedAt: "2021-06-15" });
    const [row] = await auditRows();
    expect(row).toMatchObject({
      organizationId: adminA.organizationId,
      actorUserId: adminA.userId,
      entityType: "asset",
      entityId: asset.id,
      action: "create",
      before: null,
      after: {
        name: "Витрина",
        category: "refrigeration",
        manufacturer: "Carrier",
        model: null,
        serialNumber: "S-1",
        installedAt: "2021-06-15",
        notes: null,
        locationId: locationA,
        archivedAt: null,
      },
    });
  });

  it("records update with the previous and the new state, by the actor who made it", async () => {
    const asset = await make(adminA, locationA, "Витрина", { manufacturer: "Carrier" });
    await updateAsset(dispatcherA, asset.id, { name: "Витрина 2", category: "hvac", manufacturer: "Carrier", notes: "новая заметка" });
    const rows = await auditRows();
    expect(rows.map((r) => r.action)).toEqual(["create", "update"]);
    expect(rows[1]).toMatchObject({
      actorUserId: dispatcherA.userId,
      before: { name: "Витрина", category: "refrigeration", notes: null },
      after: { name: "Витрина 2", category: "hvac", notes: "новая заметка" },
    });
    expect((rows[1]!.before as { manufacturer: string }).manufacturer).toBe("Carrier");
  });

  it("records archive and restore with the archived_at transition", async () => {
    const asset = await make(adminA, locationA, "Витрина");
    await archiveAsset(adminA, asset.id);
    await restoreAsset(adminA, asset.id);
    const [, archive, restore] = await auditRows();
    expect(archive).toMatchObject({ action: "archive", before: { archivedAt: null }, after: { archivedAt: expect.any(String) } });
    expect(restore).toMatchObject({ action: "restore", before: { archivedAt: expect.any(String) }, after: { archivedAt: null } });
  });

  it("writes no record for an update that changes nothing", async () => {
    const asset = await make(adminA, locationA, "Витрина", { serialNumber: "S-1" });
    await updateAsset(adminA, asset.id, { name: "Витрина", category: "refrigeration", serialNumber: "S-1" });
    expect(await db.auditLog.count()).toBe(1);
  });

  it("never contains the QR token or any secret", async () => {
    const asset = await make(adminA, locationA, "Витрина");
    await updateAsset(adminA, asset.id, { name: "Витрина 2", category: "hvac" });
    await archiveAsset(adminA, asset.id);
    const dump = JSON.stringify(await auditRows());
    expect(dump).not.toContain(asset.qrToken);
    expect(dump).not.toMatch(/qrToken|qr_token|passwordHash|password_hash/i);
  });

  it("is attributed to the caller's organization, per organization", async () => {
    await make(adminA, locationA, "Витрина A");
    await make(adminB, locationB, "Витрина B");
    const rows = await auditRows();
    expect(rows.filter((r) => r.organizationId === adminA.organizationId)).toHaveLength(1);
    expect(rows.filter((r) => r.organizationId === adminB.organizationId)).toHaveLength(1);
  });
});

describe("atomicity: a change and its audit record are committed together or not at all", () => {
  const dropTriggers = async () => {
    await db.$executeRawUnsafe("DROP TRIGGER IF EXISTS test_fail_audit ON audit_log");
    await db.$executeRawUnsafe("DROP TRIGGER IF EXISTS test_fail_commit ON asset");
    await db.$executeRawUnsafe("DROP FUNCTION IF EXISTS test_fail()");
  };
  const createFunction = () =>
    db.$executeRawUnsafe(
      "CREATE FUNCTION test_fail() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'forced failure'; END $$ LANGUAGE plpgsql",
    );
  // The audit insert itself fails.
  const failAuditInsert = async () => {
    await createFunction();
    await db.$executeRawUnsafe(
      "CREATE TRIGGER test_fail_audit BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION test_fail()",
    );
  };
  // Both the change and the audit insert succeed, and the commit itself fails (deferred constraint trigger).
  const failAtCommit = async () => {
    await createFunction();
    await db.$executeRawUnsafe(
      "CREATE CONSTRAINT TRIGGER test_fail_commit AFTER INSERT OR UPDATE ON asset DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION test_fail()",
    );
  };

  afterEach(dropTriggers);

  const state = async () => ({
    assets: await db.asset.findMany({ orderBy: { id: "asc" } }),
    audit: await db.auditLog.count(),
  });

  const operations = {
    create: { prepare: async () => undefined, run: () => make(adminA, locationA, "Новый") },
    update: {
      prepare: async () => (await make(adminA, locationA, "Старый")).id,
      run: (id?: string) => updateAsset(adminA, id!, { name: "Изменён", category: "hvac" }),
    },
    archive: {
      prepare: async () => (await make(adminA, locationA, "Живой")).id,
      run: (id?: string) => archiveAsset(adminA, id!),
    },
    restore: {
      prepare: async () => {
        const asset = await make(adminA, locationA, "В архиве");
        await archiveAsset(adminA, asset.id);
        return asset.id;
      },
      run: (id?: string) => restoreAsset(adminA, id!),
    },
  };

  for (const [name, operation] of Object.entries(operations)) {
    it(`${name}: if the audit record cannot be written, the change is rolled back`, async () => {
      const id = await operation.prepare();
      const before = await state();
      await failAuditInsert();
      await expect(operation.run(id)).rejects.toThrow();
      expect(await state()).toEqual(before);
    });

    it(`${name}: if the commit fails, neither the change nor the audit record remains`, async () => {
      const id = await operation.prepare();
      const before = await state();
      await failAtCommit();
      await expect(operation.run(id)).rejects.toThrow();
      expect(await state()).toEqual(before);
    });
  }

  it("works again once the failure is gone (the helpers leave no trigger behind)", async () => {
    await dropTriggers();
    await expect(make(adminA, locationA, "Нормальный")).resolves.toBeTruthy();
    expect(await db.auditLog.count()).toBe(1);
  });
});

describe("assets: tenant isolation", () => {
  it("lists only the caller's assets, also with search, archived tab and a foreign location filter", async () => {
    await make(adminA, locationA, "Витрина A");
    const b = await make(adminB, locationB, "Витрина B");
    await archiveAsset(adminB, b.id);
    await make(adminB, locationB, "Витрина B2");

    expect(await names(adminA)).toEqual(["Витрина A"]);
    expect((await listAssets(adminA)).total).toBe(1);
    expect(await names(adminA, { q: "Витрина B" })).toEqual([]);
    expect(await names(adminA, { status: "archived" })).toEqual([]);
    expect((await listAssets(adminA, { locationId: locationB })).items).toEqual([]);
    expect(await names(adminB)).toEqual(["Витрина B2"]);
  });

  it("getAsset answers 404 for another organization's asset", async () => {
    const b = await make(adminB, locationB, "Секрет B");
    await expect(getAsset(adminA, b.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("createAsset ignores an organizationId in the input", async () => {
    const created = await make(adminA, locationA, "Витрина", { organizationId: adminB.organizationId });
    expect((await db.asset.findUniqueOrThrow({ where: { id: created.id } })).organizationId).toBe(adminA.organizationId);
    expect(await names(adminB)).toEqual([]);
  });

  it("updateAsset cannot touch another organization's asset, and writes no audit record", async () => {
    const b = await make(adminB, locationB, "Неприкосновенный");
    const audits = await db.auditLog.count();
    await expect(updateAsset(adminA, b.id, { name: "Взломан", category: "other" })).rejects.toBeInstanceOf(NotFoundError);
    expect((await getAsset(adminB, b.id)).name).toBe("Неприкосновенный");
    expect(await db.auditLog.count()).toBe(audits);
  });

  it("archiveAsset and restoreAsset cannot touch another organization's asset, and write no audit record", async () => {
    const b = await make(adminB, locationB, "Живой B");
    await expect(archiveAsset(adminA, b.id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await getAsset(adminB, b.id)).archivedAt).toBeNull();
    await archiveAsset(adminB, b.id);
    const audits = await db.auditLog.count();
    await expect(restoreAsset(adminA, b.id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await getAsset(adminB, b.id)).archivedAt).not.toBeNull();
    expect(await db.auditLog.count()).toBe(audits);
  });

  it("getAssetByQrToken never opens another organization's asset (see the QR token tests)", async () => {
    const b = await make(adminB, locationB, "Секрет B");
    await expect(getAssetByQrToken(adminA, b.qrToken)).rejects.toBeInstanceOf(NotFoundError);
  });
});
