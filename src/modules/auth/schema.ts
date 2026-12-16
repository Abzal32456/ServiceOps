import { z } from "zod";
import { requiredText, shortMessage, text } from "@/platform/zod";

// Messages are stable codes; the UI translates them (see src/i18n/ru.ts).
export const emailField = text()
  .trim()
  .toLowerCase()
  .max(254, "too_long")
  .pipe(z.email({ error: (issue) => (issue.input === "" ? "required" : "invalid_email") }));

export const signUpInput = z.object({
  organizationName: requiredText(2, 100),
  name: requiredText(2, 100),
  email: emailField,
  password: text().min(8, shortMessage("password_too_short")).max(128, "too_long"),
});
export type SignUpInput = z.input<typeof signUpInput>;

export const loginInput = z.object({
  email: emailField,
  password: text().min(1, "required").max(128, "too_long"),
});
export type LoginInput = z.input<typeof loginInput>;

export const sessionUser = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  role: z.enum(["admin", "dispatcher", "technician"]),
});
