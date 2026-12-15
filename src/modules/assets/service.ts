import { randomBytes } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { ConflictError, NotFoundError, ValidationError } from "@/platform/errors";
import { parseWith } from "@/platform/parse";
import { toPage, type Page } from "@/platform/pagination";
import { assertCan } from "@/platform/rbac";
import { containsText } from "@/platform/search";
import { parseId } from "@/platform/zod";
import { record, type AuditSnapshot } from "@/modules/audit";
import { getLocation } from "@/modules/locations";
import {
  assetCreateInput,
  assetListQuery,
  assetUpdateInput,
  type AssetDetail,
  type AssetListQuery,
  type AssetView,
} from "./schema";

const ROW_SELECT = {
  id: true,
  locationId: true,
  name: true,
  category: true,
  manufacturer: true,
  model: true,
  serialNumber: true,
  installedAt: true,
  notes: true,
  qrToken: true,
  archivedAt: true,
  createdAt: true,
  location: {
    select: {
      name: true,
      archivedAt: true,
      customerId: true,
      customer: { select: { name: true } },
    },
  },
} satisfies Prisma.AssetSelect;

type Row = Prisma.AssetGetPayload<{ select: typeof ROW_SELECT }>;

const isoDay = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null);

function toView(row: Row): AssetView {
  const { location, installedAt, ...asset } = row;
  return {
    ...asset,
    installedAt: isoDay(installedAt),
    locationName: location.name,
    customerId: location.customerId,
    customerName: location.customer.name,
  };
}

/**
 * What the audit log records about an asset: an explicit allow-list. The QR token is deliberately not
 * part of it (it never changes and is a capability for reaching the asset page).
 */
function auditSnapshot(row: Row): AuditSnapshot {
  return {
    name: row.name,
    category: row.category,
    manufacturer: row.manufacturer,
    model: row.model,
    serialNumber: row.serialNumber,
    installedAt: isoDay(row.installedAt),
    notes: row.notes,
    locationId: row.locationId,
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
  };
}

/** The only way to load an asset by id: scoped to the caller's organization. */
async function findOwned(ctx: AuthContext, rawId: string): Promise<Row> {
  const row = await db.asset.findFirst({
    where: { id: parseId(rawId), organizationId: ctx.organizationId },
    select: ROW_SELECT,
  });
  if (!row) throw new NotFoundError();
  return row;
}

async function toDetail(ctx: AuthContext, row: Row): Promise<AssetDetail> {
  const view = toView(row);
  if (!view.serialNumber) return { ...view, serialDuplicates: [] };
  // Raw SQL on purpose: Prisma's case-insensitive `equals` compiles to ILIKE, which would treat `_` and `%`
  // in a serial number as wildcards. organization_id is filtered explicitly, like in every other query.
  const duplicates = await db.$queryRaw<{ id: string; name: string; location_name: string }[]>`
    SELECT a.id, a.name, l.name AS location_name
    FROM asset a
    JOIN location l ON l.id = a.location_id
    WHERE a.organization_id = ${ctx.organizationId}::uuid
      AND a.id <> ${view.id}::uuid
      AND a.archived_at IS NULL
      AND lower(a.serial_number) = lower(${view.serialNumber})
    ORDER BY a.name, a.id
    LIMIT 5`;
  return {
    ...view,
    serialDuplicates: duplicates.map((d) => ({ id: d.id, name: d.name, locationName: d.location_name })),
  };
}

export async function listAssets(
  ctx: AuthContext,
  rawQuery: AssetListQuery | Record<string, unknown> = {},
): Promise<Page<AssetView>> {
  assertCan(ctx, "asset:read");
  const query = parseWith(assetListQuery, rawQuery);
  const where: Prisma.AssetWhereInput = {
    organizationId: ctx.organizationId,
    archivedAt: query.status === "active" ? null : { not: null },
    // A locationId from another organization simply matches nothing (organizationId is always applied).
    ...(query.locationId ? { locationId: query.locationId } : {}),
    ...(query.q ? { name: containsText(query.q) } : {}),
  };
  const [rows, total] = await Promise.all([
    db.asset.findMany({
      where,
      select: ROW_SELECT,
      orderBy: [{ name: "asc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    db.asset.count({ where }),
  ]);
  return toPage(rows.map(toView), total, query.page, query.pageSize);
}

export async function getAsset(ctx: AuthContext, id: string): Promise<AssetDetail> {
  assertCan(ctx, "asset:read");
  return toDetail(ctx, await findOwned(ctx, id));
}

// 16 random bytes, base64url, no padding = 22 characters.
const QR_TOKEN_FORMAT = /^[A-Za-z0-9_-]{22}$/;

/**
 * Resolves the token printed on a sticker. A malformed token, an unknown token and a token of another
 * organization are indistinguishable: all are a plain NotFoundError, so nothing reveals that an asset exists.
 */
export async function getAssetByQrToken(ctx: AuthContext, token: string): Promise<AssetDetail> {
  assertCan(ctx, "asset:read");
  if (!QR_TOKEN_FORMAT.test(token)) throw new NotFoundError();
  const row = await db.asset.findFirst({
    where: { qrToken: token, organizationId: ctx.organizationId },
    select: ROW_SELECT,
  });
  if (!row) throw new NotFoundError();
  return toDetail(ctx, row);
}

/** The location must exist in the caller's organization (another organization's is reported as missing) and be active. */
export async function createAsset(ctx: AuthContext, rawInput: unknown): Promise<AssetView> {
  assertCan(ctx, "asset:write");
  const { locationId, installedAt, ...fields } = parseWith(assetCreateInput, rawInput);

  const location = await getLocation(ctx, locationId).catch((error: unknown) => {
    if (error instanceof NotFoundError) {
      throw new ValidationError({ locationId: ["location_not_found"] });
    }
    throw error;
  });
  if (location.archivedAt) throw new ConflictError("location_archived");

  const row = await db.$transaction(async (tx) => {
    const created = await tx.asset.create({
      data: {
        ...fields,
        locationId: location.id,
        installedAt: installedAt ? new Date(`${installedAt}T00:00:00Z`) : null,
        organizationId: ctx.organizationId,
        qrToken: randomBytes(16).toString("base64url"),
      },
      select: ROW_SELECT,
    });
    await record(tx, ctx, {
      entityType: "asset",
      entityId: created.id,
      action: "create",
      before: null,
      after: auditSnapshot(created),
    });
    return created;
  });
  return toView(row);
}

/** Replaces all editable fields. The QR token and the location are never changed. An update that changes nothing writes no audit record. */
export async function updateAsset(ctx: AuthContext, id: string, rawInput: unknown): Promise<AssetView> {
  assertCan(ctx, "asset:write");
  const { installedAt, ...fields } = parseWith(assetUpdateInput, rawInput);
  const existing = await findOwned(ctx, id);
  if (existing.archivedAt) throw new ConflictError("archived");

  const row = await db.$transaction(async (tx) => {
    const updated = await tx.asset.update({
      where: { id: existing.id, organizationId: ctx.organizationId },
      data: { ...fields, installedAt: installedAt ? new Date(`${installedAt}T00:00:00Z`) : null },
      select: ROW_SELECT,
    });
    const before = auditSnapshot(existing);
    const after = auditSnapshot(updated);
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      await record(tx, ctx, { entityType: "asset", entityId: existing.id, action: "update", before, after });
    }
    return updated;
  });
  return toView(row);
}

/** Idempotent: archiving an archived asset changes nothing and writes no audit record. */
export async function archiveAsset(ctx: AuthContext, id: string): Promise<AssetView> {
  assertCan(ctx, "asset:write");
  const existing = await findOwned(ctx, id);
  if (existing.archivedAt) return toView(existing);
  // Open = not completed and not cancelled (a test ties this list to the work order state machine). Counted
  // directly in the table because the work-orders module depends on this one.
  const openOrders = await db.workOrder.count({
    where: { organizationId: ctx.organizationId, assetId: existing.id, status: { notIn: ["completed", "cancelled"] } },
  });
  if (openOrders > 0) throw new ConflictError("asset_has_open_work_orders");
  return toView(await setArchived(ctx, existing, new Date(), "archive"));
}

/** An active asset must not sit in an archived location, so restore the location first. */
export async function restoreAsset(ctx: AuthContext, id: string): Promise<AssetView> {
  assertCan(ctx, "asset:write");
  const existing = await findOwned(ctx, id);
  if (!existing.archivedAt) return toView(existing);
  if (existing.location.archivedAt) throw new ConflictError("location_archived");
  return toView(await setArchived(ctx, existing, null, "restore"));
}

async function setArchived(
  ctx: AuthContext,
  existing: Row,
  archivedAt: Date | null,
  action: "archive" | "restore",
): Promise<Row> {
  return db.$transaction(async (tx) => {
    const updated = await tx.asset.update({
      where: { id: existing.id, organizationId: ctx.organizationId },
      data: { archivedAt },
      select: ROW_SELECT,
    });
    await record(tx, ctx, {
      entityType: "asset",
      entityId: existing.id,
      action,
      before: auditSnapshot(existing),
      after: auditSnapshot(updated),
    });
    return updated;
  });
}
