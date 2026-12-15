import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { LocalDiskStorage, setStorage } from "@/platform/storage";
import { uploadPhoto } from "@/modules/attachments";
import { createCustomer } from "@/modules/customers";
import { createLocation } from "@/modules/locations";
import { assignWorkOrder, createWorkOrder, startWorkOrder } from "@/modules/work-orders";
import { contextFor, createOrg, seedDemoWorld } from "../../tests/helpers";
import { resetDemoData } from "./demo-reset";

const PASSWORD = "a-demo-password-1";
const fastHash = async () => "not-a-real-hash";
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16, 7)]);

let root: string;
let storage: LocalDiskStorage;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "serviceops-reset-"));
  storage = new LocalDiskStorage(root);
  setStorage(storage);
});
afterEach(async () => {
  setStorage(null);
  await rm(root, { recursive: true, force: true });
});

const files = async () => (await readdir(root, { recursive: true, withFileTypes: true })).filter((e) => e.isFile());

/** Fills the first demo organization with a customer, a started work order and a photo. */
async function fillDemoOrganization() {
  const world = await seedDemoWorld();
  const admin = await contextFor(world.email(world.orgA, "admin"));
  const dispatcher = await contextFor(world.email(world.orgA, "dispatcher"));
  const tech = await contextFor(world.orgA.users.find((u) => u.role === "technician")!.email);
  const customer = await createCustomer(admin, { name: "Сеть" });
  const location = await createLocation(admin, { customerId: customer.id, name: "Магазин", address: "г. Алматы, 1" });
  const order = await createWorkOrder(dispatcher, { locationId: location.id, title: "Поломка" });
  await assignWorkOrder(dispatcher, order.id, { assigneeId: tech.userId });
  await startWorkOrder(tech, order.id);
  await uploadPhoto(tech, order.id, { bytes: JPEG });
  return { world, admin };
}

describe("resetDemoData", () => {
  it("deletes the demo organizations with their rows and photo files and creates them again, and leaves other organizations alone", async () => {
    const { admin } = await fillDemoOrganization();
    const real = await createOrg("Real");
    const realCtx = await contextFor(real.email);
    await createCustomer(realCtx, { name: "Настоящий клиент" });
    expect(await files()).toHaveLength(1);
    const oldOrganizationId = admin.organizationId;

    const report = await resetDemoData(db, PASSWORD, { hash: fastHash });

    expect(report.map((row) => row.organization).sort()).toEqual(["Алтын Холод", "Север Климат"]);
    const first = report.find((row) => row.organization === "Север Климат")!;
    expect(first.deleted).toMatchObject({
      customer: 1,
      location: 1,
      work_order: 1,
      attachment: 1,
      user: 4,
      organization: 1,
    });
    expect(first.files).toBe(1);
    expect(await files()).toHaveLength(0);

    // The old organization is gone, the demo organizations exist again, empty, with their users.
    expect(await db.organization.findUnique({ where: { id: oldOrganizationId } })).toBeNull();
    const demo = await db.organization.findMany({ where: { name: { in: ["Север Климат", "Алтын Холод"] } } });
    expect(demo).toHaveLength(2);
    expect(await db.customer.count({ where: { organizationId: { in: demo.map((o) => o.id) } } })).toBe(0);
    expect(await db.user.count({ where: { organizationId: { in: demo.map((o) => o.id) } } })).toBe(8);
    // Numbering starts again, and the real organization with its data is untouched.
    expect(await db.customer.count({ where: { organizationId: realCtx.organizationId } })).toBe(1);
    expect(await db.user.count({ where: { organizationId: realCtx.organizationId } })).toBe(1);
  });

  it("works on a database where the demo organizations do not exist yet", async () => {
    const report = await resetDemoData(db, PASSWORD, { hash: fastHash });
    expect(report).toEqual([]);
    expect(await db.organization.count()).toBe(2);
  });

  it("refuses everything, deleting nothing, when a demo organization holds a user that is not demo data", async () => {
    const { world, admin } = await fillDemoOrganization();
    await db.user.create({
      data: {
        organizationId: admin.organizationId,
        email: "real.person@company.example",
        name: "Real Person",
        role: "dispatcher",
        passwordHash: "x",
      },
    });
    await expect(resetDemoData(db, PASSWORD, { hash: fastHash })).rejects.toThrow(/not pure demo data/);
    expect(await db.customer.count()).toBe(1);
    expect(await db.user.count()).toBe(world.orgA.users.length + world.orgB.users.length + 1);
    expect(await files()).toHaveLength(1);
  });

  it("refuses an organization that only has the demo name", async () => {
    const real = await createOrg("Real");
    await db.organization.update({ where: { id: real.auth.organizationId }, data: { name: "Север Климат" } });
    await expect(resetDemoData(db, PASSWORD, { hash: fastHash })).rejects.toThrow(/not pure demo data/);
    expect(await db.organization.count()).toBe(1);
  });

  it("refuses a spec whose e-mails are not in the reserved .test domain", async () => {
    await expect(
      resetDemoData(db, PASSWORD, {
        specs: [{ name: "X", users: [{ role: "admin", name: "A", email: "a@real-company.com" }] }],
      }),
    ).rejects.toThrow(/\.test/);
  });
});
