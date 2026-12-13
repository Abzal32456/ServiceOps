import { z } from "zod";
import { listQueryFields } from "@/platform/pagination";
import { optionalPhone, optionalText, requiredText } from "@/platform/zod";

const editableFields = {
  name: requiredText(2, 200),
  // Hypothesis (verify via interviews): every service site has a postal address a technician can navigate to.
  address: requiredText(5, 300),
  contactName: optionalText(100),
  phone: optionalPhone(),
  accessNotes: optionalText(2000),
};

/** A location is created under a customer... */
export const locationCreateInput = z.object({
  customerId: z.uuid("invalid_id"),
  ...editableFields,
});
export type LocationCreateInput = z.input<typeof locationCreateInput>;

/** ...and cannot be moved to another customer afterwards (no consumer for that yet). */
export const locationUpdateInput = z.object(editableFields);

export const locationListQuery = z.object({
  ...listQueryFields,
  customerId: z.uuid("invalid_id").optional(),
});
export type LocationListQuery = z.input<typeof locationListQuery>;

export const locationView = z.object({
  id: z.string(),
  customerId: z.string(),
  customerName: z.string(),
  name: z.string(),
  address: z.string(),
  contactName: z.string().nullable(),
  phone: z.string().nullable(),
  accessNotes: z.string().nullable(),
  archivedAt: z.date().nullable(),
  createdAt: z.date(),
});
export type LocationView = z.infer<typeof locationView>;
