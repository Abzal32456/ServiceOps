import { z } from "zod";

// Extended together with the feature that writes the new kind of record.
export const AUDIT_ENTITY_TYPES = [
  "asset",
  "work_order",
  "user",
  "checklist_template",
  "customer",
  "location",
  "import",
] as const;
export const AUDIT_ACTIONS = [
  "create",
  "update",
  "archive",
  "restore",
  "cancel",
  "assign",
  "reassign",
  "start",
  "complete",
  "report_generate",
  "report_revoke",
  "report_regenerate",
  "checklist_attach",
  "photo_upload",
  "photo_delete",
  "deactivate",
  "reactivate",
  "role_change",
  "password_reset",
  "password_change",
  "import",
  "import_create",
] as const;

export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number];
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** A plain JSON-compatible snapshot of an entity's audited fields. */
export type AuditSnapshot = { [key: string]: AuditSnapshotValue };
export type AuditSnapshotValue = string | number | boolean | null | AuditSnapshotValue[] | AuditSnapshot;

export const auditEntry = z.object({
  entityType: z.enum(AUDIT_ENTITY_TYPES),
  entityId: z.uuid(),
  action: z.enum(AUDIT_ACTIONS),
});

export type AuditEntryInput = {
  entityType: AuditEntityType;
  entityId: string;
  action: AuditAction;
  /** State before the change; null when the entity did not exist (create). */
  before: AuditSnapshot | null;
  /** State after the change. */
  after: AuditSnapshot | null;
};
