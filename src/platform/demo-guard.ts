import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { AuthContext } from "./auth-context";
import { isDemoMode } from "./env";
import { ForbiddenError } from "./errors";

/**
 * The public demo publishes its password, so anything that could lock the next visitor out (creating, deactivating
 * or re-roling accounts, changing or resetting passwords) is refused there: 403 `demo_restricted`. It applies when the
 * whole deployment is the demo (DEMO_MODE=true) and also to the fictional organizations created by the demo seed
 * (`organization.is_demo`), wherever they happen to run. Call it inside the transaction of the operation.
 */
export async function assertNotDemo(
  client: Pick<PrismaClient | Prisma.TransactionClient, "organization">,
  ctx: AuthContext,
) {
  if (isDemoMode()) throw new ForbiddenError("demo_restricted");
  const organization = await client.organization.findUnique({
    where: { id: ctx.organizationId },
    select: { isDemo: true },
  });
  if (organization?.isDemo) throw new ForbiddenError("demo_restricted");
}

/** For the UI: whether the account pages should offer the restricted actions at all. */
export async function isDemoOrganization(client: Pick<PrismaClient, "organization">, organizationId: string) {
  if (isDemoMode()) return true;
  const organization = await client.organization.findUnique({
    where: { id: organizationId },
    select: { isDemo: true },
  });
  return organization?.isDemo === true;
}
