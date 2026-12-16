import type { Prisma, WorkOrderStatus } from "@/generated/prisma/client";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { ConflictError, NotFoundError, ValidationError } from "@/platform/errors";
import { parseWith } from "@/platform/parse";
import { toPage, type Page } from "@/platform/pagination";
import { assertCan, can } from "@/platform/rbac";
import { containsText } from "@/platform/search";
import { parseId } from "@/platform/zod";
import { formatWorkOrderNumber } from "@/platform/work-order-number";
import { getAsset } from "@/modules/assets";
import { record, type AuditSnapshot } from "@/modules/audit";
import { countPhotos } from "@/modules/attachments";
import { attachChecklist, submitChecklist } from "@/modules/checklists";
import { getLocation } from "@/modules/locations";
import { createReportVersion } from "@/modules/reports";
import { getAssignableTechnician } from "@/modules/users";
import {
  myWorkOrdersQuery,
  workOrderAssignInput,
  workOrderCancelInput,
  workOrderCompleteInput,
  workOrderCreateInput,
  workOrderListQuery,
  type MyWorkOrdersQuery,
  type WorkOrderListQuery,
  type WorkOrderView,
} from "./schema";
import { assertCanAssign, assertTransition, canAssign, OPEN_STATUSES, TERMINAL_STATUSES } from "./status";

const ROW_SELECT = {
  id: true,
  number: true,
  title: true,
  description: true,
  priority: true,
  status: true,
  locationId: true,
  assetId: true,
  assigneeId: true,
  cancelReason: true,
  cancelledAt: true,
  startedAt: true,
  completedAt: true,
  completionSummary: true,
  createdAt: true,
  location: { select: { name: true, address: true, customerId: true, customer: { select: { name: true } } } },
  asset: { select: { name: true } },
  assignee: { select: { name: true, isActive: true, role: true } },
} satisfies Prisma.WorkOrderSelect;

type Row = Prisma.WorkOrderGetPayload<{ select: typeof ROW_SELECT }>;

export { formatWorkOrderNumber };

/** `forTechnician`: a technician learns that a work order was cancelled, never the (internal) reason. */
function toView(row: Row, forTechnician = false): WorkOrderView {
  const { location, asset, assignee, number, ...order } = row;
  return {
    ...order,
    cancelReason: forTechnician ? null : order.cancelReason,
    number: formatWorkOrderNumber(number),
    customerId: location.customerId,
    customerName: location.customer.name,
    locationName: location.name,
    locationAddress: location.address,
    assetName: asset?.name ?? null,
    assigneeName: assignee?.name ?? null,
    assigneeUnavailable: assignee ? !assignee.isActive || assignee.role !== "technician" : false,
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
    assigneeId: row.assigneeId,
    cancelReason: row.cancelReason,
    cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    completionSummary: row.completionSummary,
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

/**
 * The work orders the caller may read: all of the organization for admin and dispatcher, only their own
 * assigned ones for a technician. Anyone else gets Forbidden.
 */
function visibleWhere(ctx: AuthContext): Prisma.WorkOrderWhereInput {
  if (can(ctx, "work_order:read")) return { organizationId: ctx.organizationId };
  assertCan(ctx, "work_order:read_assigned");
  return { organizationId: ctx.organizationId, assigneeId: ctx.userId };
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
    ...(query.q ? { OR: [{ title: containsText(query.q) }, ...(number ? [{ number: Number(number) }] : [])] } : {}),
    // Work that is still open but whose holder was switched off (or is no longer a technician): to be reassigned.
    ...(query.assignee === "inactive"
      ? {
          AND: [
            { status: { in: ["assigned", "in_progress"] as WorkOrderStatus[] } },
            { assignee: { is: { OR: [{ isActive: false }, { role: { not: "technician" as const } }] } } },
          ],
        }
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
  return toPage(
    rows.map((row) => toView(row)),
    total,
    query.page,
    query.pageSize,
  );
}

/**
 * A work order the caller may read. For a technician that is only one assigned to them: anyone else's work
 * order and a nonexistent id are the same NotFoundError.
 */
export async function getWorkOrder(ctx: AuthContext, rawId: string): Promise<WorkOrderView> {
  const row = await db.workOrder.findFirst({
    where: { ...visibleWhere(ctx), id: parseId(rawId) },
    select: ROW_SELECT,
  });
  if (!row) throw new NotFoundError();
  return toView(row, !can(ctx, "work_order:read"));
}

/**
 * "My work orders" for a technician: only those assigned to them, active ones (new/assigned/in progress) first,
 * then finished and cancelled ones. A work order cancelled after assignment stays here, marked by its status, so
 * the technician does not drive out for nothing. A reassigned work order leaves this list at once.
 */
export async function listMyWorkOrders(
  ctx: AuthContext,
  rawQuery: MyWorkOrdersQuery | Record<string, unknown> = {},
): Promise<Page<WorkOrderView>> {
  assertCan(ctx, "work_order:read_assigned");
  const query = parseWith(myWorkOrdersQuery, rawQuery);
  const mine = { organizationId: ctx.organizationId, assigneeId: ctx.userId };
  const active = { ...mine, status: { in: [...OPEN_STATUSES] } };
  const finished = { ...mine, status: { in: [...TERMINAL_STATUSES] } };

  const [activeCount, finishedCount] = await Promise.all([
    db.workOrder.count({ where: active }),
    db.workOrder.count({ where: finished }),
  ]);
  // One ordered list "active, then finished" paged by arithmetic over the two groups.
  const offset = (query.page - 1) * query.pageSize;
  const activeTake = Math.max(0, Math.min(query.pageSize, activeCount - offset));
  const finishedSkip = Math.max(0, offset - activeCount);
  const finishedTake = Math.min(query.pageSize - activeTake, Math.max(0, finishedCount - finishedSkip));
  const order = { orderBy: { number: "desc" } } as const;
  const [activeRows, finishedRows] = await Promise.all([
    activeTake > 0
      ? db.workOrder.findMany({ where: active, select: ROW_SELECT, ...order, skip: offset, take: activeTake })
      : [],
    finishedTake > 0
      ? db.workOrder.findMany({ where: finished, select: ROW_SELECT, ...order, skip: finishedSkip, take: finishedTake })
      : [],
  ]);
  const rows = [...activeRows, ...finishedRows].map((row) => toView(row, true));
  return toPage(rows, activeCount + finishedCount, query.page, query.pageSize);
}

/**
 * Creates a work order in status `new`.
 * - The location (and the asset, if given) must exist in the caller's organization and be active; another
 *   organization's id is reported exactly like a missing one.
 * - The asset must belong to the chosen location.
 * - The number comes from `organization.wo_seq`, incremented by one atomic UPDATE inside the creating
 *   transaction: concurrent creations queue on the organization row, and a rolled-back creation does not
 *   consume a number.
 * - An optional checklist template is copied into the work order's own checklist in the same transaction (see
 *   `attachChecklist`); an unknown, foreign or archived template refuses the whole creation.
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
    if (input.checklistTemplateId) {
      await attachChecklist(tx, ctx, created.id, input.checklistTemplateId, "checklistTemplateId");
    }
    return created;
  });
  return toView(row);
}

/**
 * Why a cancellation of a work order that is now in `status` did not go through: it is already cancelled, it is
 * finished, or it is still cancellable but was changed by someone else after we read it (the caller retries).
 */
function cancelRefusal(status: Row["status"]): ConflictError {
  if (status === "cancelled") return new ConflictError("already_cancelled");
  if (TERMINAL_STATUSES.includes(status)) return new ConflictError("invalid_status_transition");
  return new ConflictError("work_order_changed");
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
  assertTransition(existing.status, "cancelled"); // 409 invalid_status_transition for a completed one

  const row = await db.$transaction(async (tx) => {
    const { count } = await tx.workOrder.updateMany({
      // Status and assignee are what the audit "before" snapshot was built from: if either changed meanwhile
      // (e.g. a reassignment), this cancellation loses with a 409 instead of recording a stale "before".
      where: {
        id: existing.id,
        organizationId: ctx.organizationId,
        status: existing.status,
        assigneeId: existing.assigneeId,
      },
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

/**
 * Assigns a technician (new -> assigned) or changes the technician (assigned -> assigned). The assignee must be
 * an active technician of the caller's organization; another organization's user, an inactive user, a user who
 * is not a technician and a missing user all give the same `assignee_not_found`. Assigning the technician who
 * already has the work order changes nothing and writes no audit record.
 *
 * The change is a conditional update (WHERE status and assignee are what was read), so it cannot silently
 * overwrite a concurrent cancellation or another assignment: the loser gets 409.
 */
export async function assignWorkOrder(ctx: AuthContext, id: string, rawInput: unknown): Promise<WorkOrderView> {
  assertCan(ctx, "work_order:assign");
  const { assigneeId } = parseWith(workOrderAssignInput, rawInput);
  const existing = await findOwned(ctx, id);
  const assignee = await getAssignableTechnician(ctx, assigneeId).catch((error: unknown) => {
    if (error instanceof NotFoundError) throw new ValidationError({ assigneeId: ["assignee_not_found"] });
    throw error;
  });
  assertCanAssign(existing.status);
  if (existing.status === "assigned" && existing.assigneeId === assignee.id) return toView(existing);

  const row = await db.$transaction(async (tx) => {
    const { count } = await tx.workOrder.updateMany({
      where: {
        id: existing.id,
        organizationId: ctx.organizationId,
        status: existing.status,
        assigneeId: existing.assigneeId,
      },
      data: { status: "assigned", assigneeId: assignee.id },
    });
    if (count === 0) {
      const current = await tx.workOrder.findFirst({
        where: { id: existing.id, organizationId: ctx.organizationId },
        select: { status: true },
      });
      // Cancelled or otherwise no longer assignable, or assignable but changed by someone else meanwhile.
      throw current && canAssign(current.status)
        ? new ConflictError("work_order_changed")
        : new ConflictError("invalid_status_transition");
    }
    const updated = await tx.workOrder.findFirstOrThrow({
      where: { id: existing.id, organizationId: ctx.organizationId },
      select: ROW_SELECT,
    });
    await record(tx, ctx, {
      entityType: "work_order",
      entityId: existing.id,
      action: existing.status === "new" ? "assign" : "reassign",
      before: auditSnapshot(existing),
      after: auditSnapshot(updated),
    });
    return updated;
  });
  return toView(row);
}

/** The work order assigned to the caller (a technician); anyone else's, an unassigned one and a missing id are the same 404. */
async function findAssignedToCaller(ctx: AuthContext, rawId: string): Promise<Row> {
  const row = await db.workOrder.findFirst({
    where: { id: parseId(rawId), organizationId: ctx.organizationId, assigneeId: ctx.userId },
    select: ROW_SELECT,
  });
  if (!row) throw new NotFoundError();
  return row;
}

/**
 * Why a start or completion that was based on `existing` did not go through. The work order is still the
 * caller's but in another status (cancelled, completed, started by a double tap): `invalid_status_transition`.
 * It is no longer the caller's (reassigned meanwhile): `work_order_changed`.
 */
function executionRefusal(current: { status: Row["status"]; assigneeId: string | null } | null, ctx: AuthContext) {
  return current && current.assigneeId === ctx.userId
    ? new ConflictError("invalid_status_transition")
    : new ConflictError("work_order_changed");
}

/**
 * Inside a transaction: locks the work order row, then the caller's user row, and refuses (409 `assignee_inactive`)
 * when the account has been switched off or is no longer a technician. The order of the locks (work order first,
 * user second) is the one the deactivation uses, so the two cannot deadlock; the user row is read in a statement of
 * its own, after the work order lock was granted, so a deactivation that committed while this call waited is seen.
 * (A subquery inside the UPDATE would not do: it keeps the snapshot of the statement's start.)
 */
async function assertAssigneeAvailable(tx: Prisma.TransactionClient, ctx: AuthContext, workOrderId: string) {
  await tx.$queryRaw`SELECT id FROM work_order WHERE id = ${workOrderId}::uuid AND organization_id = ${ctx.organizationId}::uuid FOR UPDATE`;
  const [user] = await tx.$queryRaw<{ isActive: boolean; role: string }[]>`
    SELECT is_active AS "isActive", role::text AS role FROM "user"
    WHERE id = ${ctx.userId}::uuid AND organization_id = ${ctx.organizationId}::uuid FOR SHARE`;
  if (!user || !user.isActive || user.role !== "technician") throw new ConflictError("assignee_inactive");
}

/**
 * The assigned technician starts work: assigned -> in_progress, with the start time. Only the technician the work
 * order is assigned to can do it (another technician, even of the same organization, gets a 404). The change is a
 * conditional update on status and assignee, so it cannot overwrite a concurrent cancellation or reassignment. An
 * account that was switched off meanwhile cannot start (409 `assignee_inactive`): the deactivation refuses a
 * technician with started work, so whichever of the two reaches the work order first wins and the other gets a 409.
 */
export async function startWorkOrder(ctx: AuthContext, id: string): Promise<WorkOrderView> {
  assertCan(ctx, "work_order:execute");
  const existing = await findAssignedToCaller(ctx, id);
  assertTransition(existing.status, "in_progress");

  const row = await db.$transaction(async (tx) => {
    await assertAssigneeAvailable(tx, ctx, existing.id);
    const { count } = await tx.workOrder.updateMany({
      where: { id: existing.id, organizationId: ctx.organizationId, status: "assigned", assigneeId: ctx.userId },
      data: { status: "in_progress", startedAt: new Date() },
    });
    if (count === 0) {
      const current = await tx.workOrder.findFirst({
        where: { id: existing.id, organizationId: ctx.organizationId },
        select: { status: true, assigneeId: true },
      });
      throw executionRefusal(current, ctx);
    }
    const updated = await tx.workOrder.findFirstOrThrow({
      where: { id: existing.id, organizationId: ctx.organizationId },
      select: ROW_SELECT,
    });
    await record(tx, ctx, {
      entityType: "work_order",
      entityId: existing.id,
      action: "start",
      before: auditSnapshot(existing),
      after: auditSnapshot(updated),
    });
    return updated;
  });
  return toView(row, true);
}

/**
 * The assigned technician completes the work: in_progress -> completed with a mandatory summary. In the same
 * transaction the first version of the customer report is created (a snapshot of the facts at this moment), so a
 * completed work order always has a report. `completed` is terminal: nothing changes the work order afterwards.
 * Conditional update on status and assignee; the loser of a race (a cancellation, a double tap) gets a 409.
 * With a checklist, every required item must be answered and its minimum of photos uploaded (409
 * `checklist_incomplete` listing the missing item ids, or `photos_missing` with the numbers needed and uploaded;
 * nothing changes) and the checklist is submitted in the same transaction; its answers go into the report.
 */
export async function completeWorkOrder(ctx: AuthContext, id: string, rawInput: unknown): Promise<WorkOrderView> {
  assertCan(ctx, "work_order:execute");
  const { summary } = parseWith(workOrderCompleteInput, rawInput);
  const existing = await findAssignedToCaller(ctx, id);
  assertTransition(existing.status, "completed");

  const row = await db.$transaction(async (tx) => {
    const { count } = await tx.workOrder.updateMany({
      where: { id: existing.id, organizationId: ctx.organizationId, status: "in_progress", assigneeId: ctx.userId },
      data: { status: "completed", completedAt: new Date(), completionSummary: summary },
    });
    if (count === 0) {
      const current = await tx.workOrder.findFirst({
        where: { id: existing.id, organizationId: ctx.organizationId },
        select: { status: true, assigneeId: true },
      });
      throw executionRefusal(current, ctx);
    }
    const updated = await tx.workOrder.findFirstOrThrow({
      where: { id: existing.id, organizationId: ctx.organizationId },
      select: ROW_SELECT,
    });
    // Takes the answers as they are now: the autosave of the same work order is locked out by our row lock.
    const checklist = await submitChecklist(tx, ctx, existing.id, await countPhotos(tx, ctx, existing.id));
    await record(tx, ctx, {
      entityType: "work_order",
      entityId: existing.id,
      action: "complete",
      before: { ...auditSnapshot(existing), ...(checklist ? { checklist: checklist.before } : {}) },
      after: { ...auditSnapshot(updated), ...(checklist ? { checklist: checklist.after } : {}) },
    });
    await createReportVersion(tx, ctx, existing.id, "generate");
    return updated;
  });
  return toView(row, true);
}
