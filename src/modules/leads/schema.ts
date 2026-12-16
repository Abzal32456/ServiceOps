import { z } from "zod";
import { optionalText, requiredText, text } from "@/platform/zod";
import { parseSrc } from "./visits";

/** The ranges the form offers for "how many technicians": a hypothesis about how companies size themselves. */
export const TECHNICIAN_RANGES = ["1-5", "6-20", "21-50", "50+"] as const;

/** At most this many requests per client address per hour (429 `too_many_attempts` with Retry-After beyond it). */
export const LEAD_MAX_PER_HOUR = 3;
export const LEAD_WINDOW_SECONDS = 60 * 60;
/** The table never holds more than this many rows: a flood cannot fill the database (429 `leads_full`, nothing is written). */
export const MAX_LEADS = 500;
/** How long a request is kept by default; an assumption, shown on /privacy (verify with the owner, not with customers). */
export const LEAD_RETENTION_MONTHS = 12;

// Loose on purpose: digits, spaces, dashes, dots, parentheses and a leading plus; at least 7 digits. Real formats are a
// hypothesis (verify via interviews).
const leadPhone = requiredText(6, 30)
  .regex(/^\+?[\d\s().-]+$/, "invalid_phone")
  .refine((value) => value.replace(/\D/g, "").length >= 7, "invalid_phone");

/**
 * What the public form sends. `consent` must be literally true (the checkbox with the text next to it); `website` is
 * the honeypot, a field no person sees: a bot that fills it gets the same answer as everybody and nothing is stored.
 */
export const leadCreateInput = z.object({
  name: requiredText(2, 100),
  company: requiredText(2, 150),
  phone: leadPhone,
  technicians: z.enum(TECHNICIAN_RANGES, { error: "required" }),
  comment: optionalText(1000),
  consent: z.literal(true, { error: "consent_required" }),
  website: text().max(200).optional(),
  // The label of the link the visitor came through; a missing or malformed one is simply dropped, it never rejects the request.
  src: z
    .unknown()
    .optional()
    .transform((value) => parseSrc(value)),
});
export type LeadCreateInput = z.input<typeof leadCreateInput>;

/** The operator's view of a request (ops commands only). */
export type LeadRow = {
  id: string;
  name: string;
  company: string;
  phone: string;
  technicians: string;
  comment: string | null;
  src: string | null;
  createdAt: Date;
};
