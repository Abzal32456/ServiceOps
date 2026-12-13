import { Prisma } from "@/generated/prisma/client";
import type { AuthContext } from "@/platform/auth-context";
import { parseWith } from "@/platform/http";
import { auditEntry, type AuditEntryInput, type AuditSnapshot } from "./schema";

// Safety net on top of the callers' explicit field lists: whatever is passed, values under keys that
// look like credentials never reach the audit table.
const SECRET_KEY = /pass(word)?|hash|token|secret|cookie|authorization|api[-_]?key/i;

function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [key, SECRET_KEY.test(key) ? "[redacted]" : redact(inner)]),
    );
  }
  return value;
}

function toJson(snapshot: AuditSnapshot | null): Prisma.InputJsonValue | typeof Prisma.DbNull {
  if (snapshot === null) return Prisma.DbNull;
  // Round trip through JSON so Dates become ISO strings and undefined disappears.
  return redact(JSON.parse(JSON.stringify(snapshot))) as Prisma.InputJsonValue;
}

/**
 * Appends an audit record. `tx` must be the transaction that performs the change being described, so
 * either both are committed or neither is. This is the only function that writes `audit_log`; the table
 * is append-only in code (ESLint forbids update/delete on it) and there is deliberately no read API yet.
 */
export async function record(
  tx: Prisma.TransactionClient,
  ctx: AuthContext,
  entry: AuditEntryInput,
): Promise<void> {
  const { entityType, entityId, action } = parseWith(auditEntry, entry);
  await tx.auditLog.create({
    data: {
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      entityType,
      entityId,
      action,
      before: toJson(entry.before),
      after: toJson(entry.after),
    },
  });
}
