import type { Prisma } from "@/generated/prisma/client";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { ConflictError, NotFoundError, ValidationError } from "@/platform/errors";
import { parseWith } from "@/platform/http";
import { toPage, type Page } from "@/platform/pagination";
import { assertCan } from "@/platform/rbac";
import { containsText } from "@/platform/search";
import { parseId } from "@/platform/zod";
import { getCustomer } from "@/modules/customers";
import {
  locationCreateInput,
  locationListQuery,
  locationUpdateInput,
  type LocationListQuery,
  type LocationView,
} from "./schema";

const ROW_SELECT = {
  id: true,
  customerId: true,
  name: true,
  address: true,
  contactName: true,
  phone: true,
  accessNotes: true,
  archivedAt: true,
  createdAt: true,
  customer: { select: { name: true, archivedAt: true } },
} satisfies Prisma.LocationSelect;

type Row = Prisma.LocationGetPayload<{ select: typeof ROW_SELECT }>;

function toView({ customer, ...location }: Row): LocationView {
  return { ...location, customerName: customer.name };
}

/** The only way to load a location by id: scoped to the caller's organization. */
async function findOwned(ctx: AuthContext, rawId: string): Promise<Row> {
  const row = await db.location.findFirst({
    where: { id: parseId(rawId), organizationId: ctx.organizationId },
    select: ROW_SELECT,
  });
  if (!row) throw new NotFoundError();
  return row;
}

export async function listLocations(
  ctx: AuthContext,
  rawQuery: LocationListQuery | Record<string, unknown> = {},
): Promise<Page<LocationView>> {
  assertCan(ctx, "location:read");
  const query = parseWith(locationListQuery, rawQuery);
  const where: Prisma.LocationWhereInput = {
    organizationId: ctx.organizationId,
    archivedAt: query.status === "active" ? null : { not: null },
    // A customerId from another organization simply matches nothing (organizationId is always applied).
    ...(query.customerId ? { customerId: query.customerId } : {}),
    ...(query.q ? { name: containsText(query.q) } : {}),
  };
  const [rows, total] = await Promise.all([
    db.location.findMany({
      where,
      select: ROW_SELECT,
      orderBy: [{ name: "asc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    db.location.count({ where }),
  ]);
  return toPage(rows.map(toView), total, query.page, query.pageSize);
}

export async function getLocation(ctx: AuthContext, id: string): Promise<LocationView> {
  assertCan(ctx, "location:read");
  return toView(await findOwned(ctx, id));
}

/**
 * The customer must exist in the caller's organization and be active. A customer of another
 * organization is reported exactly like a missing one.
 */
export async function createLocation(ctx: AuthContext, rawInput: unknown): Promise<LocationView> {
  assertCan(ctx, "location:write");
  const input = parseWith(locationCreateInput, rawInput);

  const customer = await getCustomer(ctx, input.customerId).catch((error: unknown) => {
    if (error instanceof NotFoundError) {
      throw new ValidationError({ customerId: ["customer_not_found"] });
    }
    throw error;
  });
  if (customer.archivedAt) throw new ConflictError("customer_archived");

  return toView(
    await db.location.create({
      data: { ...input, organizationId: ctx.organizationId },
      select: ROW_SELECT,
    }),
  );
}

export async function updateLocation(
  ctx: AuthContext,
  id: string,
  rawInput: unknown,
): Promise<LocationView> {
  assertCan(ctx, "location:write");
  const input = parseWith(locationUpdateInput, rawInput);
  const existing = await findOwned(ctx, id);
  if (existing.archivedAt) throw new ConflictError("archived");
  return toView(
    await db.location.update({
      where: { id: existing.id, organizationId: ctx.organizationId },
      data: input,
      select: ROW_SELECT,
    }),
  );
}

/**
 * Refused while the location still has active assets or open work orders (ADR 0003: archive deliberately, no
 * cascade). Counts rows in the `asset` and `work_order` tables directly because those modules depend on this one.
 * Archiving an already archived location is a no-op.
 */
export async function archiveLocation(ctx: AuthContext, id: string): Promise<LocationView> {
  assertCan(ctx, "location:write");
  const existing = await findOwned(ctx, id);
  if (existing.archivedAt) return toView(existing);
  const activeAssets = await db.asset.count({
    where: { organizationId: ctx.organizationId, locationId: existing.id, archivedAt: null },
  });
  if (activeAssets > 0) throw new ConflictError("location_has_active_assets");
  // "Open" = not completed and not cancelled. The status list is spelled out here (instead of importing the
  // work-orders module, which depends on this one); a test ties it to the state machine.
  const openOrders = await db.workOrder.count({
    where: {
      organizationId: ctx.organizationId,
      locationId: existing.id,
      status: { notIn: ["completed", "cancelled"] },
    },
  });
  if (openOrders > 0) throw new ConflictError("location_has_open_work_orders");
  return toView(
    await db.location.update({
      where: { id: existing.id, organizationId: ctx.organizationId },
      data: { archivedAt: new Date() },
      select: ROW_SELECT,
    }),
  );
}

/** An active location must not belong to an archived customer, so restore the customer first. */
export async function restoreLocation(ctx: AuthContext, id: string): Promise<LocationView> {
  assertCan(ctx, "location:write");
  const existing = await findOwned(ctx, id);
  if (!existing.archivedAt) return toView(existing);
  if (existing.customer.archivedAt) throw new ConflictError("customer_archived");
  return toView(
    await db.location.update({
      where: { id: existing.id, organizationId: ctx.organizationId },
      data: { archivedAt: null },
      select: ROW_SELECT,
    }),
  );
}
