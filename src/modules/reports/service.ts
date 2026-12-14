import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { getEnv } from "@/platform/env";
import { ConflictError, NotFoundError } from "@/platform/errors";
import { assertCan } from "@/platform/rbac";
import { parseId } from "@/platform/zod";
import { record, type AuditSnapshot } from "@/modules/audit";
import { readPhotoFile, reportPhotos, type PhotoFile } from "@/modules/attachments";
import { reportChecklist } from "@/modules/checklists";
import { PUBLIC_TOKEN_BYTES, publicToken, reportSnapshot, type ReportSnapshot, type ReportVersionView } from "./schema";

type ReportRow = { id: string; version: number; publicToken: string; createdAt: Date; revokedAt: Date | null };

function toView(row: ReportRow): ReportVersionView {
  return {
    id: row.id,
    version: row.version,
    createdAt: row.createdAt,
    revokedAt: row.revokedAt,
    url: row.revokedAt ? null : `${getEnv().APP_URL}/r/${row.publicToken}`,
  };
}

/** What the audit log records about a report version: never the public token. */
function auditShape(row: Pick<ReportRow, "id" | "version" | "revokedAt">): AuditSnapshot {
  return {
    reportId: row.id,
    reportVersion: row.version,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
  };
}

/**
 * Serializes everything that touches the reports of one work order (new version, revoke) by locking the work order
 * row for the rest of the transaction. Also the organization check: another organization's id locks nothing.
 */
async function lockWorkOrder(tx: Prisma.TransactionClient, ctx: AuthContext, workOrderId: string): Promise<void> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM work_order WHERE id = ${workOrderId}::uuid AND organization_id = ${ctx.organizationId}::uuid FOR UPDATE`;
  if (rows.length === 0) throw new NotFoundError();
}

/** Copies the facts a customer needs out of the live data. Everything is read inside the given transaction. */
async function takeSnapshot(
  tx: Prisma.TransactionClient,
  ctx: AuthContext,
  workOrderId: string,
): Promise<ReportSnapshot> {
  const order = await tx.workOrder.findFirst({
    where: { id: workOrderId, organizationId: ctx.organizationId },
    select: {
      number: true,
      title: true,
      priority: true,
      status: true,
      startedAt: true,
      completedAt: true,
      completionSummary: true,
      organization: { select: { name: true, timezone: true } },
      location: { select: { name: true, address: true, customer: { select: { name: true } } } },
      asset: { select: { name: true, serialNumber: true } },
      assignee: { select: { name: true } },
    },
  });
  if (!order) throw new NotFoundError();
  if (order.status !== "completed") throw new ConflictError("work_order_not_completed");
  // A completed work order always went through assigned -> in progress -> completed; anything else is corrupt data.
  if (!order.startedAt || !order.completedAt || !order.completionSummary || !order.assignee) {
    throw new Error("Completed work order is missing its completion data");
  }
  return {
    schemaVersion: 1,
    organization: { name: order.organization.name, timezone: order.organization.timezone },
    customer: { name: order.location.customer.name },
    location: { name: order.location.name, address: order.location.address },
    asset: order.asset ? { name: order.asset.name, serialNumber: order.asset.serialNumber } : null,
    workOrder: { number: `WO-${String(order.number).padStart(4, "0")}`, title: order.title, priority: order.priority },
    executor: { name: order.assignee.name },
    startedAt: order.startedAt.toISOString(),
    completedAt: order.completedAt.toISOString(),
    summary: order.completionSummary,
    checklist: await reportChecklist(tx, ctx, workOrderId),
    photos: await reportPhotos(tx, ctx, workOrderId),
  };
}

/**
 * Creates the next version of the report of a completed work order inside the caller's transaction: takes a new
 * snapshot, revokes the version that is still active (if any) and records the audit entry. Called by the
 * work-orders module when a work order is completed (`generate`, version 1) and by `regenerateReport`.
 * No permission check here: the callers do their own (a technician may complete a work order but has no access
 * to reports). The work order must be of the caller's organization (404 otherwise) and completed (409).
 */
export async function createReportVersion(
  tx: Prisma.TransactionClient,
  ctx: AuthContext,
  workOrderId: string,
  kind: "generate" | "regenerate",
): Promise<ReportVersionView> {
  const id = parseId(workOrderId);
  await lockWorkOrder(tx, ctx, id);
  const snapshot = await takeSnapshot(tx, ctx, id);
  const latest = await tx.report.findFirst({
    where: { workOrderId: id, organizationId: ctx.organizationId },
    orderBy: { version: "desc" },
  });
  await tx.report.updateMany({
    where: { workOrderId: id, organizationId: ctx.organizationId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  const created = await tx.report.create({
    data: {
      organizationId: ctx.organizationId,
      workOrderId: id,
      version: (latest?.version ?? 0) + 1,
      publicToken: randomBytes(PUBLIC_TOKEN_BYTES).toString("base64url"),
      snapshot,
    },
  });
  await record(tx, ctx, {
    entityType: "work_order",
    entityId: id,
    action: kind === "generate" ? "report_generate" : "report_regenerate",
    before: latest ? auditShape(latest) : null,
    after: auditShape(created),
  });
  return toView(created);
}

/** Asserts the work order exists in the caller's organization (404 otherwise, the same for a missing id). */
async function assertWorkOrderVisible(ctx: AuthContext, workOrderId: string): Promise<string> {
  const id = parseId(workOrderId);
  const found = await db.workOrder.findFirst({
    where: { id, organizationId: ctx.organizationId },
    select: { id: true },
  });
  if (!found) throw new NotFoundError();
  return id;
}

/** All versions of the report of a work order, newest first. Empty until the work order is completed. */
export async function listReports(ctx: AuthContext, workOrderId: string): Promise<ReportVersionView[]> {
  assertCan(ctx, "report:manage");
  const id = await assertWorkOrderVisible(ctx, workOrderId);
  const rows = await db.report.findMany({
    where: { workOrderId: id, organizationId: ctx.organizationId },
    orderBy: { version: "desc" },
  });
  return rows.map(toView);
}

/**
 * Issues a new report version from the current data and revokes the previous one, so a link that was shared by
 * mistake stops working. Allowed whether or not the latest version is still active.
 */
export async function regenerateReport(ctx: AuthContext, workOrderId: string): Promise<ReportVersionView> {
  assertCan(ctx, "report:manage");
  const id = await assertWorkOrderVisible(ctx, workOrderId);
  return db.$transaction((tx) => createReportVersion(tx, ctx, id, "regenerate"));
}

/** Revokes the active version: its link answers 404 from now on. Revoking when nothing is active is a 409. */
export async function revokeReport(ctx: AuthContext, workOrderId: string): Promise<ReportVersionView> {
  assertCan(ctx, "report:manage");
  const id = await assertWorkOrderVisible(ctx, workOrderId);
  return db.$transaction(async (tx) => {
    await lockWorkOrder(tx, ctx, id);
    const active = await tx.report.findFirst({
      where: { workOrderId: id, organizationId: ctx.organizationId, revokedAt: null },
      orderBy: { version: "desc" },
    });
    if (!active) throw new ConflictError("report_not_active");
    const revoked = await tx.report.update({ where: { id: active.id }, data: { revokedAt: new Date() } });
    await record(tx, ctx, {
      entityType: "work_order",
      entityId: id,
      action: "report_revoke",
      before: auditShape(active),
      after: auditShape(revoked),
    });
    return toView(revoked);
  });
}

/**
 * The public report page: the token is the only credential. A malformed, unknown or revoked token is the same
 * NotFoundError. Returns the frozen snapshot and nothing else (no ids, no contacts).
 */
export async function getPublicReport(rawToken: string): Promise<ReportSnapshot> {
  const parsed = publicToken.safeParse(rawToken);
  if (!parsed.success) throw new NotFoundError();
  const row = await db.report.findFirst({
    where: { publicToken: parsed.data, revokedAt: null },
    select: { snapshot: true },
  });
  if (!row) throw new NotFoundError();
  return reportSnapshot.parse(row.snapshot);
}

/**
 * A photo of the public report page. The token is the credential, and the photo must be one the frozen snapshot of
 * this very report version lists: a revoked or unknown token, a malformed one, a photo of the same work order that is
 * not in the snapshot, another work order's photo and a missing id are all the same NotFoundError.
 */
export async function getPublicReportPhoto(rawToken: string, rawPhotoId: string): Promise<PhotoFile> {
  const parsed = publicToken.safeParse(rawToken);
  const photoId = z.uuid().safeParse(rawPhotoId);
  if (!parsed.success || !photoId.success) throw new NotFoundError();
  const row = await db.report.findFirst({
    where: { publicToken: parsed.data, revokedAt: null },
    select: { organizationId: true, workOrderId: true, snapshot: true },
  });
  if (!row) throw new NotFoundError();
  const snapshot = reportSnapshot.parse(row.snapshot);
  if (!snapshot.photos?.some((photo) => photo.id === photoId.data)) throw new NotFoundError();
  return readPhotoFile(row.organizationId, row.workOrderId, photoId.data);
}
