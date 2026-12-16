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
  /**
   * Set from the session of a user who has to choose a new password first. Only `requireAuthApi` / `requireAuthPage`
   * act on it (everything but the password change is refused); services do not look at it.
   */
  readonly mustChangePassword?: boolean;
};
