import { beforeEach, describe, expect, it } from "vitest";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { ValidationError } from "@/platform/errors";
import { contextFor, seedDemoWorld } from "../../../tests/helpers";
import { record, recordMany } from "./service";

let adminA: AuthContext;
let adminB: AuthContext;
const entityId = "019a0000-0000-7000-8000-0000000000aa";

beforeEach(async () => {
  const world = await seedDemoWorld();
  adminA = await contextFor(world.email(world.orgA, "admin"));
  adminB = await contextFor(world.email(world.orgB, "admin"));
});

const write = (ctx: AuthContext, entry: Parameters<typeof record>[2]) =>
  db.$transaction((tx) => record(tx, ctx, entry));

describe("audit record", () => {
  it("stores actor, organization, entity, action and the before/after snapshots", async () => {
    await write(adminA, {
      entityType: "asset",
      entityId,
      action: "update",
      before: { name: "Old", count: 1, nested: { ok: true } },
      after: { name: "New", count: 2, nested: { ok: false } },
    });
    const rows = await db.auditLog.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      organizationId: adminA.organizationId,
      actorUserId: adminA.userId,
      entityType: "asset",
      entityId,
      action: "update",
      before: { name: "Old", count: 1, nested: { ok: true } },
      after: { name: "New", count: 2, nested: { ok: false } },
    });
    expect(rows[0]?.createdAt).toBeInstanceOf(Date);
  });

  it("stores SQL NULL, not a JSON null, when there is no before or after state", async () => {
    await write(adminA, { entityType: "asset", entityId, action: "create", before: null, after: { name: "X" } });
    const [row] = await db.$queryRaw<{ before_is_null: boolean; after_is_null: boolean }[]>`
      SELECT before IS NULL AS before_is_null, after IS NULL AS after_is_null FROM audit_log`;
    expect(row).toEqual({ before_is_null: true, after_is_null: false });
  });

  it("takes the organization and actor from the context, never from the entry", async () => {
    await write(adminB, { entityType: "asset", entityId, action: "create", before: null, after: {} });
    const [row] = await db.auditLog.findMany();
    expect(row?.organizationId).toBe(adminB.organizationId);
    expect(row?.actorUserId).toBe(adminB.userId);
  });

  it("redacts secrets at any depth and leaves the rest intact", async () => {
    await write(adminA, {
      entityType: "asset",
      entityId,
      action: "update",
      before: {
        name: "A",
        passwordHash: "scrypt$secret",
        qrToken: "abc",
        nested: { apiKey: "k", list: [{ sessionToken: "t", ok: 1 }] },
      },
      after: { name: "B", Password: "hunter2", cookie: "c", authorization: "Bearer x" },
    });
    const [row] = await db.auditLog.findMany();
    expect(row?.before).toEqual({
      name: "A",
      passwordHash: "[redacted]",
      qrToken: "[redacted]",
      nested: { apiKey: "[redacted]", list: [{ sessionToken: "[redacted]", ok: 1 }] },
    });
    expect(row?.after).toEqual({
      name: "B",
      Password: "[redacted]",
      cookie: "[redacted]",
      authorization: "[redacted]",
    });
    expect(JSON.stringify(row)).not.toMatch(/hunter2|scrypt\$secret|Bearer/);
  });

  it("rejects an unknown entity type, action or malformed entity id", async () => {
    await expect(
      // @ts-expect-error invalid on purpose
      write(adminA, { entityType: "invoice", entityId, action: "create", before: null, after: null }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      // @ts-expect-error invalid on purpose
      write(adminA, { entityType: "asset", entityId, action: "explode", before: null, after: null }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      write(adminA, { entityType: "asset", entityId: "nope", action: "create", before: null, after: null }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(await db.auditLog.count()).toBe(0);
  });

  it("rolls back with the surrounding transaction", async () => {
    await expect(
      db.$transaction(async (tx) => {
        await record(tx, adminA, { entityType: "asset", entityId, action: "create", before: null, after: {} });
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await db.auditLog.count()).toBe(0);
  });
});

describe("audit recordMany", () => {
  const ids = [1, 2, 3].map((n) => `019a0000-0000-7000-8000-0000000000b${n}`);
  const many = (ctx: AuthContext, entries: Parameters<typeof recordMany>[2]) =>
    db.$transaction((tx) => recordMany(tx, ctx, entries));

  it("writes every entry for the caller's organization and actor, redacting secrets like record()", async () => {
    await many(
      adminA,
      ids.map((id, i) => ({
        entityType: "customer" as const,
        entityId: id,
        action: "import_create" as const,
        before: null,
        after: { name: `N${i}`, apiToken: "secret" },
      })),
    );
    const rows = await db.auditLog.findMany({ orderBy: { entityId: "asc" } });
    expect(rows.map((r) => r.entityId)).toEqual(ids);
    expect(rows.every((r) => r.organizationId === adminA.organizationId && r.actorUserId === adminA.userId)).toBe(true);
    expect(rows[0]).toMatchObject({
      action: "import_create",
      before: null,
      after: { name: "N0", apiToken: "[redacted]" },
    });
    expect(await db.auditLog.count({ where: { organizationId: adminB.organizationId } })).toBe(0);
  });

  it("writes nothing when one entry is invalid, and nothing for an empty list; it rolls back with the transaction", async () => {
    const good = {
      entityType: "asset" as const,
      entityId: ids[0]!,
      action: "create" as const,
      before: null,
      after: {},
    };
    await expect(many(adminA, [good, { ...good, entityId: "nope" }])).rejects.toBeInstanceOf(ValidationError);
    await many(adminA, []);
    expect(await db.auditLog.count()).toBe(0);
    await expect(
      db.$transaction(async (tx) => {
        await recordMany(tx, adminA, [good]);
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await db.auditLog.count()).toBe(0);
  });
});
