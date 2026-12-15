import type { Prisma } from "@/generated/prisma/client";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { AppError, ConflictError, NotFoundError, ValidationError } from "@/platform/errors";
import { parseWith } from "@/platform/parse";
import { assertCan, can } from "@/platform/rbac";
import { getStorage, newStorageKey, StorageKeyNotFoundError } from "@/platform/storage";
import { parseId } from "@/platform/zod";
import { record, type AuditSnapshot } from "@/modules/audit";
import {
  MAX_PHOTO_BYTES,
  MAX_ATTACHMENTS_PER_ORGANIZATION,
  MAX_PHOTOS_PER_WORK_ORDER,
  detectPhotoType,
  photoMetaInput,
  PHOTO_TYPES,
  type PhotoType,
  type PhotoView,
} from "./schema";

type Row = { id: string; caption: string | null; contentType: string; sizeBytes: number; createdAt: Date };

function toView(row: Row): PhotoView {
  const contentType = PHOTO_TYPES.find((type) => type === row.contentType);
  if (!contentType) throw new Error("Stored photo has an unknown content type");
  return { id: row.id, caption: row.caption, contentType, sizeBytes: row.sizeBytes, createdAt: row.createdAt };
}

/** What the audit log records about a photo: ids and sizes, never the file or its name. */
function auditShape(row: { id: string; contentType: string; sizeBytes: number }, photoCount: number): AuditSnapshot {
  return { photoId: row.id, contentType: row.contentType, sizeBytes: row.sizeBytes, photoCount };
}

/**
 * Locks the work order row for the rest of the transaction (the lock completion, checklist saves and
 * replacements also take), so an upload, a deletion and the completion are serialized.
 */
async function lockWorkOrder(tx: Prisma.TransactionClient, ctx: AuthContext, workOrderId: string) {
  const rows = await tx.$queryRaw<{ status: string; assigneeId: string | null }[]>`
    SELECT status::text AS status, assignee_id AS "assigneeId" FROM work_order
    WHERE id = ${workOrderId}::uuid AND organization_id = ${ctx.organizationId}::uuid FOR UPDATE`;
  return rows[0] ?? null;
}

/** Photos can only be changed by the assigned technician while the work is in progress. */
function assertChangeable(order: { status: string; assigneeId: string | null } | null, ctx: AuthContext): void {
  // Another technician's work order, another organization's and a missing one are the same 404.
  if (!order || order.assigneeId !== ctx.userId) throw new NotFoundError();
  if (order.status !== "in_progress") throw new ConflictError("invalid_status_transition");
}

/** Admin and dispatcher see the photos of any work order of their organization, a technician only of their own. */
async function assertVisible(ctx: AuthContext, workOrderId: string): Promise<void> {
  let where: Prisma.WorkOrderWhereInput;
  if (can(ctx, "work_order:read")) {
    where = { organizationId: ctx.organizationId };
  } else {
    assertCan(ctx, "work_order:read_assigned");
    where = { organizationId: ctx.organizationId, assigneeId: ctx.userId };
  }
  if (!(await db.workOrder.findFirst({ where: { ...where, id: workOrderId }, select: { id: true } }))) {
    throw new NotFoundError();
  }
}

/** The photos of a work order the caller may see, oldest first. */
export async function listPhotos(ctx: AuthContext, rawWorkOrderId: string): Promise<PhotoView[]> {
  const workOrderId = parseId(rawWorkOrderId);
  await assertVisible(ctx, workOrderId);
  const rows = await db.attachment.findMany({
    where: { workOrderId, organizationId: ctx.organizationId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return rows.map(toView);
}

export type PhotoFile = { bytes: Uint8Array; contentType: PhotoType };

/**
 * The bytes of a photo the caller may see. The photo must belong to that work order and to the caller's
 * organization: anything else (another organization, another technician's work order, a photo of a different work
 * order, a missing id) is the same NotFoundError.
 */
export async function getPhotoFile(ctx: AuthContext, rawWorkOrderId: string, rawPhotoId: string): Promise<PhotoFile> {
  const workOrderId = parseId(rawWorkOrderId);
  const photoId = parseId(rawPhotoId);
  await assertVisible(ctx, workOrderId);
  return readPhotoFile(ctx.organizationId, workOrderId, photoId);
}

/**
 * Reads a photo of a work order from the storage, no permission check: the caller has authorized the access (the
 * signed-in routes above, the report module for the public page).
 */
export async function readPhotoFile(organizationId: string, workOrderId: string, photoId: string): Promise<PhotoFile> {
  const row = await db.attachment.findFirst({ where: { id: photoId, workOrderId, organizationId } });
  if (!row) throw new NotFoundError();
  const contentType = toView(row).contentType;
  try {
    return { bytes: await getStorage().get(row.storageKey), contentType };
  } catch (error) {
    if (error instanceof StorageKeyNotFoundError) throw new NotFoundError();
    throw error;
  }
}

export type PhotoUploadInput = {
  bytes: Uint8Array;
  caption?: string | null;
};

/**
 * The assigned technician adds a photo to a work order that is in progress.
 * - The type comes from the file's first bytes (JPEG, PNG, WebP): 415 `unsupported_file_type` otherwise, whatever the
 *   name or the Content-Type says. At most 10 MB (413 `file_too_large`) and at most 20 photos per work order (409 `photo_limit_reached`)
 *   and at most 500 per organization (409 `organization_quota_reached`).
 * - The caption is cleaned. The client's file name is not used at all; the storage key is `{organizationId}/{yyyy}/{uuid}`.
 * - Order: the file is stored first, then the row and the audit record are written in one transaction. If that
 *   fails for any reason, the file is removed again, so a failed upload leaves neither a row nor a file.
 */
export async function uploadPhoto(
  ctx: AuthContext,
  rawWorkOrderId: string,
  input: PhotoUploadInput,
): Promise<PhotoView> {
  assertCan(ctx, "work_order:execute");
  const workOrderId = parseId(rawWorkOrderId);
  const meta = parseWith(photoMetaInput, { caption: input.caption });

  // Cheap refusals first, without a write: whose work order, which state, what file, how many.
  const order = await db.workOrder.findFirst({
    where: { id: workOrderId, organizationId: ctx.organizationId, assigneeId: ctx.userId },
    select: { status: true, assigneeId: true },
  });
  assertChangeable(order, ctx);
  if (input.bytes.length === 0) throw new ValidationError({ file: ["file_empty"] });
  if (input.bytes.length > MAX_PHOTO_BYTES) throw new AppError(413, "file_too_large");
  const contentType = detectPhotoType(input.bytes);
  if (!contentType) throw new AppError(415, "unsupported_file_type");
  const existing = await db.attachment.count({ where: { workOrderId, organizationId: ctx.organizationId } });
  if (existing >= MAX_PHOTOS_PER_WORK_ORDER) throw new ConflictError("photo_limit_reached");
  if (
    (await db.attachment.count({ where: { organizationId: ctx.organizationId } })) >= MAX_ATTACHMENTS_PER_ORGANIZATION
  ) {
    throw new ConflictError("organization_quota_reached");
  }

  const storageKey = newStorageKey(ctx.organizationId);
  const storage = getStorage();
  await storage.put(storageKey, input.bytes);
  try {
    const row = await db.$transaction(async (tx) => {
      // The real check, under the lock: the work order may have been completed or reassigned meanwhile.
      assertChangeable(await lockWorkOrder(tx, ctx, workOrderId), ctx);
      const count = await tx.attachment.count({ where: { workOrderId, organizationId: ctx.organizationId } });
      if (count >= MAX_PHOTOS_PER_WORK_ORDER) throw new ConflictError("photo_limit_reached");
      // The organization-wide quota spans many work orders, so the work order lock does not protect it: a lock per
      // organization (released at the end of the transaction) serializes the uploads of one organization for this check.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${ctx.organizationId}, 0))`;
      const total = await tx.attachment.count({ where: { organizationId: ctx.organizationId } });
      if (total >= MAX_ATTACHMENTS_PER_ORGANIZATION) throw new ConflictError("organization_quota_reached");
      const created = await tx.attachment.create({
        data: {
          organizationId: ctx.organizationId,
          workOrderId,
          uploadedById: ctx.userId,
          storageKey,
          contentType,
          sizeBytes: input.bytes.length,
          caption: meta.caption,
        },
      });
      await record(tx, ctx, {
        entityType: "work_order",
        entityId: workOrderId,
        action: "photo_upload",
        before: null,
        after: auditShape(created, count + 1),
      });
      return created;
    });
    return toView(row);
  } catch (error) {
    // Nothing points at the file any more (the transaction is rolled back): do not leave it behind.
    await storage.delete(storageKey).catch((deleteError: unknown) => {
      console.error("Could not remove the file of a failed upload", deleteError);
    });
    throw error;
  }
}

/**
 * The assigned technician deletes a photo of a work order that is in progress. The row and the audit record go in
 * one transaction; the file is removed after it commits. If removing the file fails, the deletion stands (nothing
 * links to the file any more) and an orphan file stays in the storage: logged, accepted as debt.
 */
export async function deletePhoto(ctx: AuthContext, rawWorkOrderId: string, rawPhotoId: string): Promise<void> {
  assertCan(ctx, "work_order:execute");
  const workOrderId = parseId(rawWorkOrderId);
  const photoId = parseId(rawPhotoId);
  const storageKey = await db.$transaction(async (tx) => {
    assertChangeable(await lockWorkOrder(tx, ctx, workOrderId), ctx);
    const row = await tx.attachment.findFirst({
      where: { id: photoId, workOrderId, organizationId: ctx.organizationId },
    });
    if (!row) throw new NotFoundError();
    await tx.attachment.delete({ where: { id: row.id } });
    const remaining = await tx.attachment.count({ where: { workOrderId, organizationId: ctx.organizationId } });
    await record(tx, ctx, {
      entityType: "work_order",
      entityId: workOrderId,
      action: "photo_delete",
      before: auditShape(row, remaining + 1),
      after: null,
    });
    return row.storageKey;
  });
  await getStorage()
    .delete(storageKey)
    .catch((error: unknown) => {
      console.error("Photo deleted from the database but its file could not be removed (orphan)", error);
    });
}

/** In-transaction helper for the completion: how many photos the work order has. */
export async function countPhotos(
  tx: Prisma.TransactionClient,
  ctx: AuthContext,
  workOrderId: string,
): Promise<number> {
  return tx.attachment.count({ where: { workOrderId, organizationId: ctx.organizationId } });
}

/** In-transaction helper for the report snapshot: the photos (id and caption), oldest first. */
export async function reportPhotos(
  tx: Prisma.TransactionClient,
  ctx: AuthContext,
  workOrderId: string,
): Promise<{ id: string; caption: string | null }[]> {
  const rows = await tx.attachment.findMany({
    where: { workOrderId, organizationId: ctx.organizationId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, caption: true },
  });
  return rows;
}
