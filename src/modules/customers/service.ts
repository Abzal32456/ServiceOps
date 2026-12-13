import type { Prisma } from "@/generated/prisma/client";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { ConflictError, NotFoundError } from "@/platform/errors";
import { parseWith } from "@/platform/http";
import { toPage, type Page } from "@/platform/pagination";
import { assertCan } from "@/platform/rbac";
import { containsText } from "@/platform/search";
import { parseId } from "@/platform/zod";
import {
  customerInput,
  customerListQuery,
  type CustomerListQuery,
  type CustomerView,
} from "./schema";

const VIEW_SELECT = {
  id: true,
  name: true,
  contactName: true,
  phone: true,
  email: true,
  notes: true,
  archivedAt: true,
  createdAt: true,
} as const;

/** The only way to load a customer by id: scoped to the caller's organization. */
async function findOwned(ctx: AuthContext, rawId: string): Promise<CustomerView> {
  const customer = await db.customer.findFirst({
    where: { id: parseId(rawId), organizationId: ctx.organizationId },
    select: VIEW_SELECT,
  });
  if (!customer) throw new NotFoundError();
  return customer;
}

export async function listCustomers(
  ctx: AuthContext,
  rawQuery: CustomerListQuery | Record<string, unknown> = {},
): Promise<Page<CustomerView>> {
  assertCan(ctx, "customer:read");
  const query = parseWith(customerListQuery, rawQuery);
  const where: Prisma.CustomerWhereInput = {
    organizationId: ctx.organizationId,
    archivedAt: query.status === "active" ? null : { not: null },
    ...(query.q ? { name: containsText(query.q) } : {}),
  };
  const [items, total] = await Promise.all([
    db.customer.findMany({
      where,
      select: VIEW_SELECT,
      // Fixed order: name, then id as a tie-breaker so pages never overlap. No user-chosen sorting in Phase 1.
      orderBy: [{ name: "asc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    db.customer.count({ where }),
  ]);
  return toPage(items, total, query.page, query.pageSize);
}

export async function getCustomer(ctx: AuthContext, id: string): Promise<CustomerView> {
  assertCan(ctx, "customer:read");
  return findOwned(ctx, id);
}

export async function createCustomer(ctx: AuthContext, rawInput: unknown): Promise<CustomerView> {
  assertCan(ctx, "customer:write");
  const input = parseWith(customerInput, rawInput);
  return db.customer.create({
    data: { ...input, organizationId: ctx.organizationId },
    select: VIEW_SELECT,
  });
}

export async function updateCustomer(
  ctx: AuthContext,
  id: string,
  rawInput: unknown,
): Promise<CustomerView> {
  assertCan(ctx, "customer:write");
  const input = parseWith(customerInput, rawInput);
  const existing = await findOwned(ctx, id);
  if (existing.archivedAt) throw new ConflictError("archived");
  return db.customer.update({
    where: { id: existing.id, organizationId: ctx.organizationId },
    data: input,
    select: VIEW_SELECT,
  });
}

/**
 * Archiving is refused while the customer still has active locations (no cascade): archiving a customer
 * must not silently hide sites, and later their assets and open work orders. The user archives the
 * locations first, deliberately. Archiving an already archived customer is a no-op.
 *
 * Reads the `location` table directly (a count) so that customers does not import the locations
 * module, which depends on customers. Not serializable against a concurrent "create location"; the
 * invariant is also enforced when locations are created or restored.
 */
export async function archiveCustomer(ctx: AuthContext, id: string): Promise<CustomerView> {
  assertCan(ctx, "customer:write");
  const existing = await findOwned(ctx, id);
  if (existing.archivedAt) return existing;
  const activeLocations = await db.location.count({
    where: { organizationId: ctx.organizationId, customerId: existing.id, archivedAt: null },
  });
  if (activeLocations > 0) throw new ConflictError("customer_has_active_locations");
  return db.customer.update({
    where: { id: existing.id, organizationId: ctx.organizationId },
    data: { archivedAt: new Date() },
    select: VIEW_SELECT,
  });
}

/** Restoring a customer does not restore its locations: they stay archived until restored one by one. */
export async function restoreCustomer(ctx: AuthContext, id: string): Promise<CustomerView> {
  assertCan(ctx, "customer:write");
  const existing = await findOwned(ctx, id);
  if (!existing.archivedAt) return existing;
  return db.customer.update({
    where: { id: existing.id, organizationId: ctx.organizationId },
    data: { archivedAt: null },
    select: VIEW_SELECT,
  });
}
