import { z } from "zod";
import { emailField } from "@/modules/auth";
import { requiredText, shortMessage, text } from "@/platform/zod";

/**
 * At most this many ACTIVE users per organization (creating or reactivating one beyond it is 409 `user_limit_reached`).
 * A deactivated user cannot be deleted but no longer counts. HYPOTHESIS (verify via interviews): a size that suits the
 * small and medium companies this is built for; it is also a guard for the shared demo host.
 */
export const MAX_USERS_PER_ORGANIZATION = 50;

export const USER_ROLES = ["admin", "dispatcher", "technician"] as const;
export const userRole = z.enum(USER_ROLES, { error: "invalid_role" });

/** The admin creates an account for someone else; the password is generated, never chosen here. */
export const userCreateInput = z.object({
  email: emailField,
  name: requiredText(2, 100),
  role: userRole,
});
export type UserCreateInput = z.input<typeof userCreateInput>;

export const userRoleInput = z.object({ role: userRole });

const newPassword = text().min(8, shortMessage("password_too_short")).max(128, "too_long");

/**
 * The operator's recovery command: the e-mail and the exact name of the organization it belongs to (both required, so a
 * typo cannot reach somebody else's account).
 */
export const opsPasswordResetInput = z.object({
  email: emailField,
  organization: z.string().trim().min(1, "required").max(200, "too_long"),
});

/** A user changing their own password: the current one proves it is them, not whoever holds an open session. */
export const passwordChangeInput = z.object({
  currentPassword: text().min(1, "required").max(128, "too_long"),
  newPassword,
});
export type PasswordChangeInput = z.input<typeof passwordChangeInput>;

/** Public shape of a user. The password hash never leaves the module. */
export const userSummary = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  role: userRole,
  isActive: z.boolean(),
  mustChangePassword: z.boolean(),
  createdAt: z.date(),
});
export type UserSummary = z.infer<typeof userSummary>;

/** An account the admin just created or reset, with its temporary password: this is the only time it exists in clear. */
export type UserWithTemporaryPassword = { user: UserSummary; temporaryPassword: string };

/** What an admin needs to know before taking someone off their work. */
export type UserWorkload = { assigned: number; inProgress: number };
