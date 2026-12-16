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
    "work_order:assign",
    "report:manage",
    "checklist_template:manage",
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
    "work_order:assign",
    "report:manage",
    "checklist_template:manage",
  ],
  // A technician reads and works only the work orders assigned to them (start, complete); no access to reports.
  technician: [
    "org:read",
    "customer:read",
    "location:read",
    "asset:read",
    "work_order:read_assigned",
    "work_order:execute",
  ],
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
