import type { Prisma } from "@/generated/prisma/client";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { ConflictError, NotFoundError, ValidationError } from "@/platform/errors";
import { parseWith } from "@/platform/http";
import { toPage, type Page } from "@/platform/pagination";
import { assertCan } from "@/platform/rbac";
import { containsText } from "@/platform/search";
import { parseId } from "@/platform/zod";
import { getAsset } from "@/modules/assets";
import { record, type AuditSnapshot } from "@/modules/audit";
import { getLocation } from "@/modules/locations";
import {
  workOrderCancelInput,
  workOrderCreateInput,
  workOrderListQuery,
  type WorkOrderListQuery,
  type WorkOrderView,
} from "./schema";
import { assertTransition } from "./status";

const ROW_SELECT = {
  id: true,
  number: true,
  title: true,
  description: true,
  priority: true,
  status: true,
  locationId: true,
  assetId: true,
  cancelReason: true,
  cancelledAt: true,
  createdAt: true,
  location: { select: { name: true, customerId: true, customer: { select: { name: true } } } },
  asset: { select: { name: true } },
} satisfies Prisma.WorkOrderSelect;

type Row = Prisma.WorkOrderGetPayload<{ select: typeof ROW_SELECT }>;

/** "WO-0001". The sequence is per organization; numbers past 9999 simply grow (WO-10000). */
export function formatWorkOrderNumber(seq: number): string {
  return `WO-${String(seq).padStart(4, "0")}`;
}

function toView(row: Row): WorkOrderView {
  const { location, asset, number, ...order } = row;
  return {
    ...order,
    number: formatWorkOrderNumber(number),
    customerId: location.customerId,
    customerName: location.customer.name,
    locationName: location.name,
    assetName: asset?.name ?? null,
  };
}

/** What the audit log records about a work order (an explicit allow-list). */
function auditSnapshot(row: Row): AuditSnapshot {
  return {
    number: formatWorkOrderNumber(row.number),
    title: row.title,
    description: row.description,
    priority: row.priority,
    status: row.status,
    locationId: row.locationId,
    assetId: row.assetId,
    cancelReason: row.cancelReason,
    cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
  };
}

/** The only way to load a work order by id: scoped to the caller's organization. */
async function findOwned(ctx: AuthContext, rawId: string): Promise<Row> {
  const row = await db.workOrder.findFirst({
    where: { id: parseId(rawId), organizationId: ctx.organizationId },
    select: ROW_SELECT,
  });
  if (!row) throw new NotFoundError();
  return row;
}

// "WO-0042", "wo0042" or "42" find work order 42 (in addition to matching titles).
const NUMBER_QUERY = /^(?:wo-?)?(\d{1,9})$/i;

export async function listWorkOrders(
  ctx: AuthContext,
  rawQuery: WorkOrderListQuery | Record<string, unknown> = {},
): Promise<Page<WorkOrderView>> {
  assertCan(ctx, "work_order:read");
  const query = parseWith(workOrderListQuery, rawQuery);
  const number = query.q ? NUMBER_QUERY.exec(query.q)?.[1] : undefined;
  // Every filter is combined with organizationId, so an id of another organization just matches nothing.
  const where: Prisma.WorkOrderWhereInput = {
    organizationId: ctx.organizationId,
    ...(query.status ? { status: query.status } : {}),
    ...(query.priority ? { priority: query.priority } : {}),
    ...(query.locationId ? { locationId: query.locationId } : {}),
    ...(query.assetId ? { assetId: query.assetId } : {}),
    ...(query.customerId ? { location: { customerId: query.customerId } } : {}),
    ...(query.q
      ? { OR: [{ title: containsText(query.q) }, ...(number ? [{ number: Number(number) }] : [])] }
      : {}),
  };
  const [rows, total] = await Promise.all([
    db.workOrder.findMany({
      where,
      select: ROW_SELECT,
      // The unique (organization, number) makes this order total.
      orderBy: { number: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    db.workOrder.count({ where }),
  ]);
  return toPage(rows.map(toView), total, query.page, query.pageSize);
}

export async function getWorkOrder(ctx: AuthContext, id: string): Promise<WorkOrderView> {
  assertCan(ctx, "work_order:read");
  return toView(await findOwned(ctx, id));
}

/**
 * Creates a work order in status `new`.
 * - The location (and the asset, if given) must exist in the caller's organization and be active; another
 *   organization's id is reported exactly like a missing one.
 * - The asset must belong to the chosen location.
 * - The number comes from `organization.wo_seq`, incremented by one atomic UPDATE inside the creating
 *   transaction: concurrent creations queue on the organization row, and a rolled-back creation does not
 *   consume a number.
 * The checks run before the transaction (they use their own connections); like the archive guards they are not
 * serializable against a concurrent archive of the same location.
 */
export async function createWorkOrder(ctx: AuthContext, rawInput: unknown): Promise<WorkOrderView> {
  assertCan(ctx, "work_order:write");
  const input = parseWith(workOrderCreateInput, rawInput);

  const location = await getLocation(ctx, input.locationId).catch((error: unknown) => {
    if (error instanceof NotFoundError) throw new ValidationError({ locationId: ["location_not_found"] });
    throw error;
  });
  if (location.archivedAt) throw new ConflictError("location_archived");

  if (input.assetId) {
    const asset = await getAsset(ctx, input.assetId).catch((error: unknown) => {
      if (error instanceof NotFoundError) throw new ValidationError({ assetId: ["asset_not_found"] });
      throw error;
    });
    if (asset.archivedAt) throw new ConflictError("asset_archived");
    if (asset.locationId !== location.id) throw new ValidationError({ assetId: ["asset_location_mismatch"] });
  }

  const row = await db.$transaction(async (tx) => {
    const [counter] = await tx.$queryRaw<{ wo_seq: number }[]>`
      UPDATE organization SET wo_seq = wo_seq + 1 WHERE id = ${ctx.organizationId}::uuid RETURNING wo_seq`;
    if (!counter) throw new NotFoundError(); // the organization of a valid session always exists
    const created = await tx.workOrder.create({
      data: {
        organizationId: ctx.organizationId,
        number: counter.wo_seq,
        locationId: location.id,
        assetId: input.assetId,
        title: input.title,
        description: input.description,
        priority: input.priority,
        status: "new",
      },
      select: ROW_SELECT,
    });
    await record(tx, ctx, {
      entityType: "work_order",
      entityId: created.id,
      action: "create",
      before: null,
      after: auditSnapshot(created),
    });
    return created;
  });
  return toView(row);
}

/** Why a work order in `status` cannot be cancelled: a repeated cancellation gets its own clear error. */
function cancelRefusal(status: Row["status"]): ConflictError {
  if (status === "cancelled") return new ConflictError("already_cancelled");
  assertTransition(status, "cancelled"); // throws invalid_status_transition for a completed work order
  return new ConflictError("invalid_status_transition");
}

/**
 * Cancels a work order with a mandatory reason. `cancelled` is terminal. Cancelling twice is an error
 * (409 `already_cancelled`), never a silent success. The status change is conditional on the status that was
 * read, so two simultaneous cancellations cannot both succeed.
 */
export async function cancelWorkOrder(ctx: AuthContext, id: string, rawInput: unknown): Promise<WorkOrderView> {
  assertCan(ctx, "work_order:write");
  const { reason } = parseWith(workOrderCancelInput, rawInput);
  const existing = await findOwned(ctx, id);
  if (existing.status === "cancelled") throw cancelRefusal(existing.status);
  assertTransition(existing.status, "cancelled");

  const row = await db.$transaction(async (tx) => {
    const { count } = await tx.workOrder.updateMany({
      where: { id: existing.id, organizationId: ctx.organizationId, status: existing.status },
      data: { status: "cancelled", cancelReason: reason, cancelledAt: new Date() },
    });
    if (count === 0) {
      const current = await tx.workOrder.findFirst({
        where: { id: existing.id, organizationId: ctx.organizationId },
        select: { status: true },
      });
      throw cancelRefusal(current?.status ?? "cancelled");
    }
    const updated = await tx.workOrder.findFirstOrThrow({
      where: { id: existing.id, organizationId: ctx.organizationId },
      select: ROW_SELECT,
    });
    await record(tx, ctx, {
      entityType: "work_order",
      entityId: existing.id,
      action: "cancel",
      before: auditSnapshot(existing),
      after: auditSnapshot(updated),
    });
    return updated;
  });
  return toView(row);
}
