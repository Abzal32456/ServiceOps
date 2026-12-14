import { z } from "zod";

/** 32 random bytes as base64url are exactly 43 characters. */
export const PUBLIC_TOKEN_BYTES = 32;
const PUBLIC_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** Anything that is not shaped like a token cannot exist, so it is answered like a missing one. */
export const publicToken = z.string().regex(PUBLIC_TOKEN_PATTERN);

/**
 * What a customer-facing report shows, frozen when the report version is created. It is the only thing the
 * public page can display: no ids, no contacts, no internal notes. Later edits of the customer, location or asset
 * do not change an existing version. `schemaVersion` lets the layout evolve without rewriting old reports.
 *
 * `priority` repeats the work order priorities on purpose (this module must not import the work-orders module,
 * which imports this one); a test keeps the two lists equal.
 */
export const reportSnapshot = z.object({
  schemaVersion: z.literal(1),
  organization: z.object({ name: z.string(), timezone: z.string() }),
  customer: z.object({ name: z.string() }),
  location: z.object({ name: z.string(), address: z.string() }),
  asset: z.object({ name: z.string(), serialNumber: z.string().nullable() }).nullable(),
  workOrder: z.object({
    number: z.string(),
    title: z.string(),
    priority: z.enum(["low", "normal", "high", "emergency"]),
  }),
  /** The technician's name only. */
  executor: z.object({ name: z.string() }),
  startedAt: z.string(),
  completedAt: z.string(),
  summary: z.string(),
  /**
   * The checklist with its answers, or null when the work order had none. Added after the first reports existed:
   * those have no such key, so it is optional (an additive change; `schemaVersion` stays 1).
   */
  /**
   * The photos of the work order (ids and captions), in upload order. The public page shows them through
   * /r/[token]/photos/[id], which serves only ids listed here. Optional for reports made before photos existed.
   */
  photos: z.array(z.object({ id: z.uuid(), caption: z.string().nullable() })).optional(),
  checklist: z
    .object({
      templateName: z.string(),
      items: z.array(
        z.object({
          label: z.string(),
          type: z.enum(["check", "number", "text"]),
          required: z.boolean(),
          unit: z.string().nullable(),
          answer: z.union([z.boolean(), z.number(), z.string()]).nullable(),
        }),
      ),
    })
    .nullable()
    .optional(),
});
export type ReportSnapshot = z.infer<typeof reportSnapshot>;

/** One version of the report of a work order, as admin and dispatcher see it. */
export type ReportVersionView = {
  id: string;
  version: number;
  createdAt: Date;
  revokedAt: Date | null;
  /** The public link; null once the version is revoked. */
  url: string | null;
};
