import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { NotFoundError } from "@/platform/errors";
import { assertCan } from "@/platform/rbac";

/** The caller's own organization. The id comes from the AuthContext, never from input. */
export async function getCurrentOrganization(ctx: AuthContext) {
  assertCan(ctx, "org:read");
  const organization = await db.organization.findFirst({
    where: { id: ctx.organizationId },
    select: { id: true, name: true, timezone: true },
  });
  if (!organization) throw new NotFoundError();
  return organization;
}
