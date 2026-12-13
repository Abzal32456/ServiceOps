import type { Role } from "@/generated/prisma/client";

/**
 * Who is calling a service. Built only from a verified session on the server,
 * never from request input. `organizationId` is the tenant boundary: every
 * business query must filter by it.
 */
export type AuthContext = {
  readonly userId: string;
  readonly organizationId: string;
  readonly role: Role;
};
