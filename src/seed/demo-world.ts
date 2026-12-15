import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { createAsset } from "@/modules/assets";
import { listChecklistTemplates, saveChecklistAnswers } from "@/modules/checklists";
import { createCustomer } from "@/modules/customers";
import { createLocation } from "@/modules/locations";
import { uploadPhoto } from "@/modules/attachments";
import { regenerateReport, revokeReport } from "@/modules/reports";
import {
  assignWorkOrder,
  cancelWorkOrder,
  completeWorkOrder,
  createWorkOrder,
  startWorkOrder,
} from "@/modules/work-orders";
import type { AuthContext } from "@/platform/auth-context";
import { getStorage, setStorage, type Storage } from "@/platform/storage";
import { renderDemoPhoto } from "./demo-photos";
import { DEMO_WORLDS, type DemoOrderSpec, type DemoWorldSpec } from "./demo-world-data";

const DAY = 86_400_000;
const TEMPLATE_NAMES = {
  service: "Плановое ТО холодильной установки",
  diagnostic: "Диагностика кондиционера",
} as const;

export type DemoWorldReport = {
  organization: string;
  status: "created" | "exists";
  customers: number;
  locations: number;
  assets: number;
  workOrders: number;
  photos: number;
};

/**
 * Fills a demo organization with a lived-in world: customers, locations, equipment and work orders in every status, with
 * checklists, photos and customer reports. Everything goes through the same services the app uses (so the rules, the audit
 * log and the numbering are the real ones); only the clock is adjusted afterwards, so that the history spreads over weeks
 * instead of a few seconds. It is not a business operation, it writes timestamps directly, and that is the one thing here
 * that no service would ever allow.
 *
 * Idempotent in the cautious direction: an organization that already has any customer is left alone ("exists"), so
 * running it twice never duplicates anything and never touches data that people have entered. `demo:reset` removes the
 * organization's data first and then calls this.
 */
export async function seedDemoWorlds(
  db: PrismaClient,
  specs: DemoWorldSpec[] = DEMO_WORLDS,
  options: { storage?: Storage; now?: Date } = {},
): Promise<DemoWorldReport[]> {
  const previousStorage = getStorage();
  if (options.storage) setStorage(options.storage);
  try {
    const reports: DemoWorldReport[] = [];
    for (const spec of specs) reports.push(await seedOne(db, spec, options.now ?? new Date()));
    return reports;
  } finally {
    setStorage(previousStorage);
  }
}

async function seedOne(db: PrismaClient, spec: DemoWorldSpec, now: Date): Promise<DemoWorldReport> {
  const organization = await db.organization.findFirst({
    where: { name: spec.organization },
    select: { id: true, users: { select: { id: true, email: true, role: true } } },
  });
  if (!organization) throw new Error(`Demo organization "${spec.organization}" does not exist; seed the users first`);
  const empty: DemoWorldReport = {
    organization: spec.organization,
    status: "exists",
    customers: 0,
    locations: 0,
    assets: 0,
    workOrders: 0,
    photos: 0,
  };
  if ((await db.customer.count({ where: { organizationId: organization.id } })) > 0) return empty;

  const ctxOf = (localPart: string): AuthContext => {
    const user = organization.users.find((candidate) => candidate.email.startsWith(`${localPart}@`));
    if (!user) throw new Error(`Demo organization "${spec.organization}" has no ${localPart} user`);
    return { userId: user.id, organizationId: organization.id, role: user.role };
  };
  const admin = ctxOf("admin");
  const dispatcher = ctxOf("dispatcher");
  const technicians = { technician: ctxOf("technician"), technician2: ctxOf("technician2") };

  // Customers, locations, equipment.
  const locationIds = new Map<string, string>();
  const assetIds = new Map<string, { id: string; locationId: string }>();
  const report = { ...empty, status: "created" as const };
  for (const customerSpec of spec.customers) {
    const { locations, ...customerFields } = customerSpec;
    const customer = await createCustomer(admin, customerFields);
    report.customers += 1;
    for (const locationSpec of locations) {
      const { key, assets, ...locationFields } = locationSpec;
      const location = await createLocation(admin, { ...locationFields, customerId: customer.id });
      locationIds.set(key, location.id);
      report.locations += 1;
      for (const assetSpec of assets) {
        const { key: assetKey, ...assetFields } = assetSpec;
        const asset = await createAsset(admin, { ...assetFields, locationId: location.id });
        assetIds.set(assetKey, { id: asset.id, locationId: location.id });
        report.assets += 1;
      }
    }
  }

  const templates = new Map((await listChecklistTemplates(dispatcher)).map((template) => [template.name, template.id]));

  // Oldest first, so that the work order numbers grow with time like they would in real life.
  const orders = [...spec.orders].sort((a, b) => b.daysAgo - a.daysAgo);
  let photoSeed = 0;
  for (const order of orders) {
    const created = await buildOrder(order);
    report.workOrders += 1;
    report.photos += order.photos?.length ?? 0;
    await backdate(created.id, order);
  }
  return report;

  async function buildOrder(order: DemoOrderSpec) {
    const target = order.asset ? assetIds.get(order.asset) : undefined;
    if (order.asset && !target) throw new Error(`Demo world: unknown asset "${order.asset}"`);
    const locationId = target?.locationId ?? (order.location ? locationIds.get(order.location) : undefined);
    if (!locationId) throw new Error(`Demo world: order "${order.title}" has no valid asset or location`);
    const templateId = order.template ? templates.get(TEMPLATE_NAMES[order.template]) : undefined;
    if (order.template && !templateId) throw new Error(`Demo world: template "${order.template}" is missing`);

    const created = await createWorkOrder(dispatcher, {
      locationId,
      assetId: target?.id,
      checklistTemplateId: templateId,
      title: order.title,
      description: order.description,
      priority: order.priority,
    });
    if (order.final === "new") return created;
    if (order.final === "cancelled" && !order.cancelAfterAssign) {
      await cancelWorkOrder(dispatcher, created.id, { reason: order.cancelReason });
      return created;
    }

    const technician = technicians[order.assignee ?? "technician"];
    await assignWorkOrder(dispatcher, created.id, { assigneeId: technician.userId });
    if (order.final === "cancelled") {
      await cancelWorkOrder(dispatcher, created.id, { reason: order.cancelReason });
      return created;
    }
    if (order.final === "assigned") return created;

    await startWorkOrder(technician, created.id);
    if (order.answers) await saveChecklistAnswers(technician, created.id, order.answers);
    for (const photo of order.photos ?? []) {
      photoSeed += 1;
      await uploadPhoto(technician, created.id, {
        bytes: renderDemoPhoto(photo.kind, photoSeed),
        caption: photo.caption,
      });
    }
    if (order.final === "in_progress") return created;

    await completeWorkOrder(technician, created.id, { summary: order.summary });
    if (order.report === "revoked") await revokeReport(admin, created.id);
    if (order.report === "reissued") await regenerateReport(admin, created.id);
    return created;
  }

  /** Moves the history of one work order back in time: created `daysAgo` days ago, worked on a day later, done hours after. */
  async function backdate(workOrderId: string, order: DemoOrderSpec) {
    const created = new Date(now.getTime() - order.daysAgo * DAY - 2 * 3_600_000);
    const started = new Date(created.getTime() + (order.daysAgo > 0 ? 20 : 1) * 3_600_000);
    const completed = new Date(started.getTime() + 150 * 60_000);
    const where = { workOrderId, organizationId: organization!.id };
    const data: Prisma.WorkOrderUpdateInput = { createdAt: created };
    if (order.final === "in_progress" || order.final === "completed") data.startedAt = started;
    if (order.final === "completed") data.completedAt = completed;
    if (order.final === "cancelled") data.cancelledAt = new Date(created.getTime() + 5 * 3_600_000);
    await db.workOrder.update({ where: { id: workOrderId }, data });
    if (order.final === "completed" || order.final === "in_progress") {
      const photoRows = await db.attachment.findMany({ where, orderBy: { createdAt: "asc" }, select: { id: true } });
      for (const [index, row] of photoRows.entries()) {
        await db.attachment.update({
          where: { id: row.id },
          data: { createdAt: new Date(started.getTime() + (index + 1) * 12 * 60_000) },
        });
      }
      await db.checklistResult.updateMany({
        where,
        data: {
          createdAt: created,
          updatedAt: order.final === "completed" ? completed : new Date(started.getTime() + 40 * 60_000),
          ...(order.final === "completed" ? { submittedAt: completed } : {}),
        },
      });
    }
    if (order.final === "completed") {
      const reports = await db.report.findMany({
        where,
        orderBy: { version: "asc" },
        select: { id: true, revokedAt: true, snapshot: true },
      });
      for (const [index, row] of reports.entries()) {
        // The frozen snapshot carries the times too: it must tell the same story as the work order, not "today".
        const snapshot = {
          ...(row.snapshot as Record<string, unknown>),
          startedAt: started.toISOString(),
          completedAt: completed.toISOString(),
        };
        await db.report.update({
          where: { id: row.id },
          data: {
            snapshot: snapshot as Prisma.InputJsonValue,
            createdAt: new Date(completed.getTime() + index * 3_600_000),
            ...(row.revokedAt ? { revokedAt: new Date(completed.getTime() + (index + 1) * 3_600_000) } : {}),
          },
        });
      }
    }
  }
}
