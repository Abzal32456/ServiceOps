import type { PrismaClient } from "@/generated/prisma/client";
import { getStorage, StorageKeyNotFoundError, type Storage } from "@/platform/storage";
import { createPasswordSource, DEMO_ORGANIZATIONS, seedDemoData, type SeedOrganizationSpec } from "./demo-data";
import { seedDemoWorlds, type DemoWorldReport } from "./demo-world";
import { DEMO_WORLDS, type DemoWorldSpec } from "./demo-world-data";

export type DemoResetReport = { organization: string; deleted: Record<string, number>; files: number }[];

/**
 * What identifies a demo organization, and the only thing this module will ever delete: an organization whose name
 * is one of the seed specs AND all of whose users are exactly users of that spec (same e-mails, the reserved .test
 * domain). One extra user, or a different name, means "this is somebody's real data" and the whole reset refuses,
 * before anything is deleted.
 */
async function findDemoOrganizations(db: PrismaClient, specs: SeedOrganizationSpec[]) {
  const found: { id: string; name: string }[] = [];
  for (const spec of specs) {
    const specEmails = new Set(spec.users.map((user) => user.email));
    if (![...specEmails].every((email) => email.endsWith(".test"))) {
      throw new Error(`Refusing: the demo spec "${spec.name}" has an e-mail outside the reserved .test domain`);
    }
    const organizations = await db.organization.findMany({
      where: { OR: [{ name: spec.name }, { users: { some: { email: { in: [...specEmails] } } } }] },
      select: { id: true, name: true, users: { select: { email: true } } },
    });
    for (const organization of organizations) {
      const foreign = organization.users.filter((user) => !specEmails.has(user.email));
      if (organization.name !== spec.name || foreign.length > 0) {
        throw new Error(
          `Refusing: organization "${organization.name}" (${organization.id}) is not pure demo data ` +
            `(${foreign.length} user(s) outside the demo list, or its name differs). Nothing was deleted.`,
        );
      }
      found.push({ id: organization.id, name: organization.name });
    }
  }
  return found;
}

/**
 * Deletes the demo organizations with everything that belongs to them (rows and photo files) and creates them again
 * from the seed. Production is not special-cased and not bypassed: the caller (prisma/demo-reset.ts) demands the
 * explicit confirmation flag and a password, exactly like `db:seed:demo`; `db:seed` stays closed in production.
 */
export async function resetDemoData(
  db: PrismaClient,
  password: string,
  options: {
    storage?: Storage;
    specs?: SeedOrganizationSpec[];
    hash?: (password: string) => Promise<string>;
  } = {},
): Promise<DemoResetReport> {
  const specs = options.specs ?? DEMO_ORGANIZATIONS;
  const storage = options.storage ?? getStorage();
  const organizations = await findDemoOrganizations(db, specs);
  const report: DemoResetReport = [];

  for (const organization of organizations) {
    const where = { organizationId: organization.id };
    const keys = (await db.attachment.findMany({ where, select: { storageKey: true } })).map((a) => a.storageKey);
    // Children first: every foreign key points at a table deleted earlier. All in one transaction, so a failure
    // leaves the organization as it was.
    const deleted = await db.$transaction(
      async (tx) => ({
        attachment: (await tx.attachment.deleteMany({ where })).count,
        report: (await tx.report.deleteMany({ where })).count,
        checklist_result: (await tx.checklistResult.deleteMany({ where })).count,
        work_order: (await tx.workOrder.deleteMany({ where })).count,
        checklist_template: (await tx.checklistTemplate.deleteMany({ where })).count,
        asset: (await tx.asset.deleteMany({ where })).count,
        location: (await tx.location.deleteMany({ where })).count,
        customer: (await tx.customer.deleteMany({ where })).count,
        // The one place that deletes audit records, on purpose: the history of throw-away demo organizations goes
        // with them (a foreign key would block deleting the organization otherwise). Never reached for any other
        // organization: findDemoOrganizations refuses everything that is not pure demo data.
        // eslint-disable-next-line no-restricted-syntax -- see the comment above
        audit_log: (await tx.auditLog.deleteMany({ where })).count,
        session: (await tx.session.deleteMany({ where })).count,
        user: (await tx.user.deleteMany({ where })).count,
        organization: (await tx.organization.deleteMany({ where: { id: organization.id } })).count,
      }),
      { timeout: 60_000 },
    );
    let files = 0;
    for (const key of keys) {
      try {
        await storage.delete(key);
        files += 1;
      } catch (error) {
        if (!(error instanceof StorageKeyNotFoundError)) throw error;
      }
    }
    report.push({ organization: organization.name, deleted, files });
  }

  await seedDemoData(db, createPasswordSource(password), specs, options.hash);
  return report;
}

/**
 * What `pnpm demo:reset` does: the reset above, and then the whole demo world (customers, equipment, work orders in every
 * status, checklists, photos, reports) is built again, so that the demo looks the same after every reset.
 */
export async function resetDemoWorld(
  db: PrismaClient,
  password: string,
  options: Parameters<typeof resetDemoData>[2] & { worlds?: DemoWorldSpec[] } = {},
): Promise<{ reset: DemoResetReport; world: DemoWorldReport[] }> {
  const { worlds = DEMO_WORLDS, ...resetOptions } = options;
  const reset = await resetDemoData(db, password, resetOptions);
  const world = await seedDemoWorlds(db, worlds, { storage: resetOptions.storage });
  return { reset, world };
}
