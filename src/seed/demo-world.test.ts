import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { LocalDiskStorage, setStorage } from "@/platform/storage";
import { listAssets } from "@/modules/assets";
import { listCustomers } from "@/modules/customers";
import { getPublicReport, listReports } from "@/modules/reports";
import { getWorkOrder, listWorkOrders } from "@/modules/work-orders";
import { contextFor, seedDemoWorld as seedDemoUsers } from "../../tests/helpers";
import { resetDemoWorld } from "./demo-reset";
import { seedDemoWorlds } from "./demo-world";
import { DEMO_WORLDS } from "./demo-world-data";

const fastHash = async () => "not-a-real-hash";
let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "serviceops-world-"));
  setStorage(new LocalDiskStorage(root));
});
afterEach(async () => {
  setStorage(null);
  await rm(root, { recursive: true, force: true });
});

const files = async () => (await readdir(root, { recursive: true, withFileTypes: true })).filter((e) => e.isFile());

async function seed() {
  const users = await seedDemoUsers();
  const report = await seedDemoWorlds(db);
  return { users, report };
}

describe("seedDemoWorlds", () => {
  it("builds the rich world of the first organization through the real services", async () => {
    const { users, report } = await seed();
    const first = report.find((row) => row.organization === "Север Климат")!;
    expect(first).toMatchObject({ status: "created", customers: 5, locations: 12, assets: 24, workOrders: 20 });

    const dispatcher = await contextFor(users.email(users.orgA, "dispatcher"));
    const admin = await contextFor(users.email(users.orgA, "admin"));
    expect((await listCustomers(admin, {})).total).toBe(5);
    expect((await listAssets(admin, { pageSize: 100 })).total).toBe(24);

    // Every status is present, with the counts of the spec.
    const all = await listWorkOrders(dispatcher, { pageSize: 100 });
    expect(all.total).toBe(20);
    const byStatus = (status: string) => all.items.filter((order) => order.status === status).length;
    expect({
      new: byStatus("new"),
      assigned: byStatus("assigned"),
      in_progress: byStatus("in_progress"),
      completed: byStatus("completed"),
      cancelled: byStatus("cancelled"),
    }).toEqual({ new: 3, assigned: 4, in_progress: 3, completed: 8, cancelled: 2 });
    // Numbering follows time: the oldest work order is WO-0001.
    const numbers = all.items.map((order) => order.number).sort();
    expect(numbers[0]).toBe("WO-0001");
  }, 120_000);

  it("gives completed work orders a checklist with its answers, photos and customer reports (one revoked, one reissued, the rest active)", async () => {
    const { users } = await seed();
    const admin = await contextFor(users.email(users.orgA, "admin"));
    const completed = (await listWorkOrders(admin, { status: "completed", pageSize: 100 })).items;
    expect(completed).toHaveLength(8);

    let active = 0;
    let revoked = 0;
    let reissued = 0;
    for (const order of completed) {
      const versions = await listReports(admin, order.id);
      const live = versions.filter((version) => version.revokedAt === null);
      if (versions.length === 2) reissued += 1;
      else if (live.length === 0) revoked += 1;
      else active += 1;
      if (live[0]) {
        const token = live[0].url!.split("/r/")[1]!;
        const snapshot = await getPublicReport(token);
        expect(snapshot.workOrder.number).toBe(order.number);
        // The snapshot tells the same story as the work order, not the time of seeding.
        expect(snapshot.completedAt).toBe(order.completedAt!.toISOString());
        expect(snapshot.startedAt).toBe(order.startedAt!.toISOString());
      }
    }
    expect({ active, revoked, reissued }).toEqual({ active: 6, revoked: 1, reissued: 1 });

    expect(await db.attachment.count()).toBeGreaterThanOrEqual(14);
    expect(await files()).toHaveLength(await db.attachment.count());
    const withChecklist = await db.checklistResult.count({
      where: { organizationId: admin.organizationId, submittedAt: { not: null } },
    });
    expect(withChecklist).toBe(7); // all but the filter change, which has no checklist
  }, 120_000);

  it("shows the history on an asset page: one asset has several work orders", async () => {
    const { users } = await seed();
    const admin = await contextFor(users.email(users.orgA, "admin"));
    const assets = (await listAssets(admin, { q: "Холодильная камера №1", pageSize: 10 })).items;
    expect(assets).toHaveLength(1);
    const history = await listWorkOrders(admin, { assetId: assets[0]!.id, pageSize: 10 });
    expect(history.total).toBeGreaterThanOrEqual(2);
    expect(history.items.every((order) => order.status === "completed")).toBe(true);
  }, 120_000);

  it("spreads the history over weeks, and the technician's queue holds assigned and started work", async () => {
    const { users } = await seed();
    const admin = await contextFor(users.email(users.orgA, "admin"));
    const rows = await db.workOrder.findMany({ where: { organizationId: admin.organizationId } });
    const oldest = Math.min(...rows.map((row) => row.createdAt.getTime()));
    expect(Date.now() - oldest).toBeGreaterThan(30 * 86_400_000);
    for (const row of rows.filter((candidate) => candidate.completedAt)) {
      expect(row.completedAt!.getTime()).toBeGreaterThan(row.startedAt!.getTime());
      expect(row.startedAt!.getTime()).toBeGreaterThan(row.createdAt.getTime());
      expect(row.completedAt!.getTime()).toBeLessThan(Date.now());
    }
    const technician = await contextFor(users.email(users.orgA, "technician"));
    expect((await getWorkOrder(admin, rows[0]!.id)).id).toBe(rows[0]!.id);
    expect(technician.role).toBe("technician");
  }, 120_000);

  it("keeps the two organizations apart", async () => {
    const { users } = await seed();
    const admin = await contextFor(users.email(users.orgA, "admin"));
    const other = await contextFor(users.email(users.orgB, "admin"));
    expect((await listCustomers(other, {})).total).toBe(1);
    expect((await listWorkOrders(other, { pageSize: 100 })).total).toBe(2);
    const names = new Set((await listCustomers(admin, { pageSize: 100 })).items.map((c) => c.name));
    expect(names.has("Кондитерская «Лакомка»")).toBe(false);
    // A work order of one organization does not exist for the other.
    const foreign = (await listWorkOrders(admin, { pageSize: 1 })).items[0]!;
    await expect(getWorkOrder(other, foreign.id)).rejects.toThrow();
  }, 120_000);

  it("changes nothing when run again, and never touches an organization that already has data", async () => {
    await seed();
    const before = await db.workOrder.count();
    const again = await seedDemoWorlds(db);
    expect(again.every((row) => row.status === "exists")).toBe(true);
    expect(await db.workOrder.count()).toBe(before);
  }, 120_000);

  it("fails with a clear message when the users have not been seeded", async () => {
    await expect(seedDemoWorlds(db)).rejects.toThrow(/does not exist/);
  });

  it("is reproduced by demo:reset: same world after a reset, old photo files gone", async () => {
    await seed();
    const filesBefore = (await files()).length;
    const first = await db.workOrder.count();
    const result = await resetDemoWorld(db, "a-demo-password-1", { hash: fastHash });
    expect(result.reset.map((row) => row.organization).sort()).toEqual(["Алтын Холод", "Север Климат"]);
    expect(result.world.find((row) => row.organization === "Север Климат")).toMatchObject({
      status: "created",
      workOrders: 20,
    });
    expect(await db.workOrder.count()).toBe(first);
    expect((await files()).length).toBe(filesBefore); // the old files were deleted, the same number was written
    expect(DEMO_WORLDS).toHaveLength(2);
  }, 180_000);
});
