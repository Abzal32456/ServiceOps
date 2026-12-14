import type { Role } from "@/generated/prisma/client";
import type { AuthContext } from "./auth-context";
import { ForbiddenError } from "./errors";

/**
 * Static role -> permission map. Checked inside services, never only in the UI.
 * Later slices extend this map together with the feature that needs the permission.
 */
export const PERMISSIONS = {
  admin: [
    "org:read",
    "user:manage",
    "customer:read",
    "customer:write",
    "location:read",
    "location:write",
    "asset:read",
    "asset:write",
    "work_order:read",
    "work_order:write",
  ],
  dispatcher: [
    "org:read",
    "customer:read",
    "customer:write",
    "location:read",
    "location:write",
    "asset:read",
    "asset:write",
    "work_order:read",
    "work_order:write",
  ],
  technician: ["org:read", "customer:read", "location:read", "asset:read"],
} as const satisfies Record<Role, readonly string[]>;

export type Permission = (typeof PERMISSIONS)[Role][number];

export function can(ctx: Pick<AuthContext, "role">, permission: Permission): boolean {
  // Fail closed: a role missing from the map (corrupted data) gets no permissions.
  const granted: readonly string[] | undefined = (PERMISSIONS as Record<string, readonly string[]>)[ctx.role];
  return granted?.includes(permission) ?? false;
}

export function assertCan(ctx: Pick<AuthContext, "role">, permission: Permission): void {
  if (!can(ctx, permission)) {
    throw new ForbiddenError();
  }
}
