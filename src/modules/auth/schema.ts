import { z } from "zod";

// Messages are stable codes; the UI translates them (see src/i18n/ru.ts).
// A missing or non-string value reports "required" instead of Zod's English default text.
const text = () => z.string({ error: "required" });

const email = text()
  .trim()
  .toLowerCase()
  .max(254, "too_long")
  .pipe(z.email("invalid_email"));

export const signUpInput = z.object({
  organizationName: text().trim().min(2, "too_short").max(100, "too_long"),
  name: text().trim().min(2, "too_short").max(100, "too_long"),
  email,
  password: text().min(8, "password_too_short").max(128, "too_long"),
});
export type SignUpInput = z.input<typeof signUpInput>;

export const loginInput = z.object({
  email,
  password: text().min(1, "required").max(128, "too_long"),
});
export type LoginInput = z.input<typeof loginInput>;

export const sessionUser = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  role: z.enum(["admin", "dispatcher", "technician"]),
});
