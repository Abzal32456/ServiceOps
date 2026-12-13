import { z } from "zod";
import { listQueryFields } from "@/platform/pagination";
import { optionalEmail, optionalPhone, optionalText, requiredText } from "@/platform/zod";

// Create and update share one schema: updates replace all editable fields (the form always sends them all).
export const customerInput = z.object({
  name: requiredText(2, 200),
  contactName: optionalText(100),
  phone: optionalPhone(),
  email: optionalEmail(),
  notes: optionalText(2000),
});
export type CustomerInput = z.input<typeof customerInput>;

export const customerListQuery = z.object(listQueryFields);
export type CustomerListQuery = z.input<typeof customerListQuery>;

export const customerView = z.object({
  id: z.string(),
  name: z.string(),
  contactName: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  notes: z.string().nullable(),
  archivedAt: z.date().nullable(),
  createdAt: z.date(),
});
export type CustomerView = z.infer<typeof customerView>;
