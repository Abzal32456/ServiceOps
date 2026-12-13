import { z } from "zod";

export const userId = z.uuid();

/** Public shape of a user. The password hash never leaves the module. */
export const userSummary = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  role: z.enum(["admin", "dispatcher", "technician"]),
  isActive: z.boolean(),
  createdAt: z.date(),
});
export type UserSummary = z.infer<typeof userSummary>;
