import { z } from "zod";
import { listQueryFields } from "@/platform/pagination";
import { optionalText, requiredText, text } from "@/platform/zod";

export const ASSET_CATEGORIES = ["refrigeration", "hvac", "other"] as const;
export const assetCategory = z.enum(ASSET_CATEGORIES, { error: "invalid_category" });

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

/** Returns the validation code for a "YYYY-MM-DD" string, or null when it is a real date that is not in the future. */
function dateProblem(value: string): "invalid_date" | "date_in_future" | null {
  const time = Date.parse(`${value}T00:00:00Z`);
  // The round trip rejects impossible dates such as 2020-02-30, which Date silently rolls over.
  if (!isoDate.test(value) || Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value) {
    return "invalid_date";
  }
  // One day of slack so a user ahead of UTC can enter "today".
  return value > new Date(Date.now() + 86_400_000).toISOString().slice(0, 10) ? "date_in_future" : null;
}

/** Optional calendar date as "YYYY-MM-DD" (what <input type="date"> sends); "" and null mean unknown. */
const optionalDate = () =>
  text()
    .trim()
    .nullish()
    .transform((value) => value || null)
    .pipe(
      z
        .string()
        .superRefine((value, ctx) => {
          const problem = dateProblem(value);
          if (problem) ctx.addIssue({ code: "custom", message: problem });
        })
        .nullable(),
    );

const editableFields = {
  name: requiredText(2, 200),
  category: assetCategory,
  manufacturer: optionalText(100),
  model: optionalText(100),
  serialNumber: optionalText(100),
  installedAt: optionalDate(),
  notes: optionalText(2000),
};

/** An asset is created under a location... */
export const assetCreateInput = z.object({ locationId: z.uuid("invalid_id"), ...editableFields });
export type AssetCreateInput = z.input<typeof assetCreateInput>;

/** ...and is not moved to another location afterwards (no consumer yet). The QR token is never an input. */
export const assetUpdateInput = z.object(editableFields);

export const assetListQuery = z.object({
  ...listQueryFields,
  locationId: z.uuid("invalid_id").optional(),
});
export type AssetListQuery = z.input<typeof assetListQuery>;

export const assetView = z.object({
  id: z.string(),
  locationId: z.string(),
  locationName: z.string(),
  customerId: z.string(),
  customerName: z.string(),
  name: z.string(),
  category: assetCategory,
  manufacturer: z.string().nullable(),
  model: z.string().nullable(),
  serialNumber: z.string().nullable(),
  installedAt: z.string().nullable(),
  notes: z.string().nullable(),
  qrToken: z.string(),
  archivedAt: z.date().nullable(),
  createdAt: z.date(),
});
export type AssetView = z.infer<typeof assetView>;

/** Another active asset of the same organization with the same serial number (shown as a warning only). */
export type SerialDuplicate = { id: string; name: string; locationName: string };
export type AssetDetail = AssetView & { serialDuplicates: SerialDuplicate[] };
