import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { LocalDiskStorage, setStorage } from "@/platform/storage";
import { seedDemoWorlds } from "@/seed/demo-world";
import { seedDemoWorld as seedDemoUsers } from "./helpers";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "serviceops-metrics-"));
  setStorage(new LocalDiskStorage(root));
});
afterEach(async () => {
  setStorage(null);
  await rm(root, { recursive: true, force: true });
});

/** The rich demo world (work orders, checklists, photos, reports), built through the real services. */
async function seedDemoWorld() {
  const users = await seedDemoUsers();
  await seedDemoWorlds(db);
  return users;
}

// docs/pilot-metrics.sql is run by hand in a pilot's database; this keeps it from rotting when a column is renamed. Every
// query must run (psql's \echo lines and comments are dropped and the two psql variables are filled in), and the numbers
// of the demo world must be the ones that the seed defines.
function queries(org: string): string[] {
  const text = readFileSync("docs/pilot-metrics.sql", "utf8")
    .split(/\r?\n/)
    .filter((line) => !line.startsWith("--") && !line.startsWith("\\echo"))
    .join("\n")
    .replaceAll(":org", `'${org}'::uuid`)
    .replaceAll(":from", "'2000-01-01'::timestamptz");
  return text
    .split(/;\s*(?:\n|$)/)
    .map((q) => q.trim())
    .filter(Boolean);
}

describe("docs/pilot-metrics.sql", () => {
  it("runs on the demo world and agrees with the data", async () => {
    const { orgA } = await seedDemoWorld();
    const org = await db.organization.findFirstOrThrow({ where: { name: orgA.name } });
    const all = queries(org.id);
    expect(all).toHaveLength(10);
    const results: Record<string, unknown>[][] = [];
    for (const sql of all) results.push(await db.$queryRawUnsafe<Record<string, unknown>[]>(sql));

    // 1: statuses add up to the organization's work orders.
    const byStatus = results[1]!;
    const total = byStatus.reduce((sum, row) => sum + Number(row["work_orders"]), 0);
    expect(total).toBeGreaterThan(0);
    expect(total).toBe(await db.workOrder.count({ where: { organizationId: org.id } }));

    // 4: completed orders, and every completed order has a report.
    const documentation = results[4]![0]!;
    const completed = await db.workOrder.count({ where: { organizationId: org.id, status: "completed" } });
    expect(completed).toBeGreaterThan(0);
    expect(Number(documentation["completed"])).toBe(completed);
    expect(Number(documentation["with_report"])).toBe(completed);

    // 8 and 9: only people of this organization are counted.
    const people = results[9]!.reduce((sum, row) => sum + Number(row["people"]), 0);
    const ofOrg = await db.user.count({ where: { organizationId: org.id } });
    expect(people).toBeLessThanOrEqual(ofOrg);
  });

  it("counts only the organization it is given", async () => {
    const { orgA, orgB } = await seedDemoWorld();
    const totals: number[] = [];
    for (const spec of [orgA, orgB]) {
      const org = await db.organization.findFirstOrThrow({ where: { name: spec.name } });
      const rows = await db.$queryRawUnsafe<{ work_orders: bigint }[]>(queries(org.id)[1]!);
      const counted = rows.reduce((sum, r) => sum + Number(r.work_orders), 0);
      expect(counted).toBe(await db.workOrder.count({ where: { organizationId: org.id } }));
      totals.push(counted);
    }
    expect(totals[0]).not.toBe(totals[1]);
  });
});
