import { createHash } from "node:crypto";
import { db } from "@/platform/db";
import { NotFoundError, TooManyRequestsError } from "@/platform/errors";
import { parseWith } from "@/platform/parse";
import { parseId } from "@/platform/zod";
import { reserveAttempt } from "@/modules/auth";
import { LEAD_MAX_PER_HOUR, LEAD_WINDOW_SECONDS, MAX_LEADS, leadCreateInput, type LeadRow } from "./schema";

// A lead belongs to no organization: it is a request from somebody who is not a customer yet. The table is global and
// owned by the platform operator (ADR 0009); nothing in this module takes an AuthContext, and nothing of the application
// reads it. Only `createLead` is reachable from the web (the public form's route); listing and deleting are ops commands.

/** The counter key: a hash of the client address (never the address), namespaced so it cannot collide with login keys. */
export function leadKey(ip: string | null): string {
  return createHash("sha256")
    .update(`lead\n${ip ?? "-"}`)
    .digest("hex");
}

/** A lock id that serializes the "count, then insert" of the cap: any constant will do. */
const CAP_LOCK = 7_240_001;

/**
 * The public pilot request. Validates (Zod), drops a honeypot hit silently (same answer, nothing stored, nothing
 * counted), limits the client address to 3 requests per hour (429 with Retry-After) and the table to 500 rows (429
 * `leads_full`, nothing written). `clientIp` comes from the route (platform/client-ip.ts); when it cannot be known all
 * visitors share one counter, which errs on the safe side.
 */
export async function createLead(
  rawInput: unknown,
  meta: { clientIp?: string | null } = {},
): Promise<{ stored: boolean }> {
  const input = parseWith(leadCreateInput, rawInput);
  if (input.website) return { stored: false };
  await reserveAttempt(leadKey(meta.clientIp ?? null), { max: LEAD_MAX_PER_HOUR, windowSeconds: LEAD_WINDOW_SECONDS });
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CAP_LOCK}::bigint)`;
    if ((await tx.lead.count()) >= MAX_LEADS) throw new TooManyRequestsError(24 * 60 * 60, "leads_full");
    await tx.lead.create({
      data: {
        name: input.name,
        company: input.company,
        phone: input.phone,
        technicians: input.technicians,
        comment: input.comment,
        src: input.src,
      },
    });
  });
  return { stored: true };
}

/** Ops command: every request, newest first. */
export async function listLeads(): Promise<LeadRow[]> {
  return db.lead.findMany({ orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
}

/** Ops command: removes one request by id (the way a person's data is deleted on their request). 404 when there is none. */
export async function deleteLead(rawId: string): Promise<void> {
  const { count } = await db.lead.deleteMany({ where: { id: parseId(rawId) } });
  if (count === 0) throw new NotFoundError();
}
