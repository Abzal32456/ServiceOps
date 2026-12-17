import { createHash } from "node:crypto";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { db } from "@/platform/db";
import { ConflictError, NotFoundError } from "@/platform/errors";
import { parseWith } from "@/platform/parse";
import { StorageKeyNotFoundError, getStorage, type Storage } from "@/platform/storage";
import { toCsv, type CsvValue } from "@/platform/csv";
import { formatWorkOrderNumber } from "@/platform/work-order-number";

// The operator's export of ONE organization's data (docs/operations.md): CSV files that Russian Excel opens as they are, the photos and
// a manifest with checksums. Nothing here takes an AuthContext: it is a command run inside the deployment, so the organization is named
// exactly (a typo must not reach another one) and EVERY query below is filtered by that organization's id.
//
// Never exported: passwords and hashes, session tokens, QR tokens of assets and the tokens of report links.

export const EXPORT_FORMAT = "serviceops-export";
export const EXPORT_VERSION = 1;

const exportInput = z.object({
  organization: z.string().trim().min(1, "required"),
  outDir: z.string().trim().min(1, "required"),
});

export type ExportFile = { path: string; bytes: number; sha256: string; rows?: number };
export type ExportManifest = {
  format: typeof EXPORT_FORMAT;
  version: number;
  exportedAt: string;
  organization: { id: string; name: string };
  counts: Record<string, number>;
  files: ExportFile[];
  /** Photos that the database lists but the storage did not have: the export is complete only when this is empty. */
  missingPhotos: string[];
  notIncluded: string[];
};

const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const iso = (date: Date | null) => date;
const day = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null);
const PHOTO_EXTENSION = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as Record<string, string>;

/** JSON for a cell of the audit log: the redaction of secrets already happened when the record was written. */
const json = (value: unknown) => (value === null || value === undefined ? null : JSON.stringify(value));

export async function exportOrganization(rawInput: unknown, storage: Storage = getStorage()): Promise<ExportManifest> {
  const input = parseWith(exportInput, rawInput);
  const matches = await db.organization.findMany({
    where: { name: input.organization },
    select: { id: true, name: true },
    take: 2,
  });
  if (matches.length === 0) throw new NotFoundError("organization_not_found");
  if (matches.length > 1) throw new ConflictError("ambiguous_organization");
  const organization = matches[0]!;
  const organizationId = organization.id;

  // Never write into a directory that already holds something: an old export or somebody's files would be mixed up with this one.
  const outDir = path.resolve(input.outDir);
  const existing = await readdir(outDir).catch(() => null);
  if (existing && existing.length > 0) throw new ConflictError("out_dir_not_empty");
  await mkdir(path.join(outDir, "photos"), { recursive: true });

  // One consistent picture of the data, even while the application keeps running.
  const data = await db.$transaction(
    async (tx) => ({
      customers: await tx.customer.findMany({
        where: { organizationId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      locations: await tx.location.findMany({
        where: { organizationId },
        include: { customer: { select: { name: true } } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      assets: await tx.asset.findMany({
        where: { organizationId },
        include: { location: { select: { name: true, customer: { select: { name: true } } } } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      workOrders: await tx.workOrder.findMany({
        where: { organizationId },
        include: {
          location: { select: { name: true, customer: { select: { name: true } } } },
          asset: { select: { name: true, serialNumber: true } },
          assignee: { select: { name: true } },
        },
        orderBy: [{ number: "asc" }],
      }),
      checklists: await tx.checklistResult.findMany({
        where: { organizationId },
        include: { workOrder: { select: { number: true } } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      users: await tx.user.findMany({
        where: { organizationId },
        // Explicit columns: the hash can never end up in a file by a careless `include`.
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          isActive: true,
          createdAt: true,
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      audit: await tx.auditLog.findMany({
        where: { organizationId },
        include: { actor: { select: { name: true } } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      photos: await tx.attachment.findMany({
        where: { organizationId },
        include: { workOrder: { select: { number: true } } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
    }),
    { isolationLevel: "RepeatableRead", timeout: 120_000, maxWait: 30_000 },
  );

  const files: ExportFile[] = [];
  const counts: Record<string, number> = {};
  async function writeCsv(name: string, header: string[], rows: CsvValue[][]) {
    const text = toCsv(header, rows);
    await writeFile(path.join(outDir, name), text, "utf8");
    files.push({ path: name, bytes: Buffer.byteLength(text, "utf8"), sha256: sha256(text), rows: rows.length });
    counts[name.replace(/\.csv$/, "")] = rows.length;
  }

  await writeCsv(
    "customers.csv",
    ["id", "name", "contact_name", "phone", "email", "notes", "archived_at", "created_at"],
    data.customers.map((c) => [c.id, c.name, c.contactName, c.phone, c.email, c.notes, iso(c.archivedAt), c.createdAt]),
  );
  await writeCsv(
    "locations.csv",
    [
      "id",
      "customer_id",
      "customer",
      "name",
      "address",
      "contact_name",
      "phone",
      "access_notes",
      "archived_at",
      "created_at",
    ],
    data.locations.map((l) => [
      l.id,
      l.customerId,
      l.customer.name,
      l.name,
      l.address,
      l.contactName,
      l.phone,
      l.accessNotes,
      iso(l.archivedAt),
      l.createdAt,
    ]),
  );
  await writeCsv(
    "assets.csv",
    [
      "id",
      "location_id",
      "customer",
      "location",
      "name",
      "category",
      "manufacturer",
      "model",
      "serial_number",
      "installed_at",
      "notes",
      "archived_at",
      "created_at",
    ],
    data.assets.map((a) => [
      a.id,
      a.locationId,
      a.location.customer.name,
      a.location.name,
      a.name,
      a.category,
      a.manufacturer,
      a.model,
      a.serialNumber,
      day(a.installedAt),
      a.notes,
      iso(a.archivedAt),
      a.createdAt,
    ]),
  );
  await writeCsv(
    "work_orders.csv",
    [
      "id",
      "number",
      "title",
      "description",
      "priority",
      "status",
      "customer",
      "location",
      "asset",
      "asset_serial_number",
      "assignee",
      "created_at",
      "started_at",
      "completed_at",
      "cancelled_at",
      "cancel_reason",
      "completion_summary",
    ],
    data.workOrders.map((w) => [
      w.id,
      formatWorkOrderNumber(w.number),
      w.title,
      w.description,
      w.priority,
      w.status,
      w.location.customer.name,
      w.location.name,
      w.asset?.name ?? null,
      w.asset?.serialNumber ?? null,
      w.assignee?.name ?? null,
      w.createdAt,
      iso(w.startedAt),
      iso(w.completedAt),
      iso(w.cancelledAt),
      w.cancelReason,
      w.completionSummary,
    ]),
  );

  // One row per checklist item: the frozen items of the work order and the answer to each (raw: true/false, a number, or text).
  const checklistRows: CsvValue[][] = [];
  for (const result of data.checklists) {
    const items = z
      .array(
        z.object({
          id: z.string(),
          label: z.string(),
          type: z.string(),
          required: z.boolean().optional(),
          unit: z.string().nullish(),
        }),
      )
      .catch([])
      .parse(result.itemsSnapshot);
    const answers = z
      .record(z.string(), z.union([z.boolean(), z.number(), z.string()]))
      .catch({})
      .parse(result.answers);
    for (const item of items) {
      checklistRows.push([
        formatWorkOrderNumber(result.workOrder.number),
        result.workOrderId,
        result.templateName,
        item.id,
        item.label,
        item.type,
        item.unit ?? null,
        item.required ?? null,
        answers[item.id] ?? null,
        iso(result.submittedAt),
      ]);
    }
  }
  await writeCsv(
    "checklist_results.csv",
    [
      "work_order",
      "work_order_id",
      "template",
      "item_id",
      "item",
      "type",
      "unit",
      "required",
      "answer",
      "submitted_at",
    ],
    checklistRows,
  );
  await writeCsv(
    "users.csv",
    ["id", "email", "name", "role", "is_active", "created_at"],
    data.users.map((u) => [u.id, u.email, u.name, u.role, u.isActive, u.createdAt]),
  );
  await writeCsv(
    "audit_log.csv",
    ["id", "created_at", "actor_user_id", "actor", "entity_type", "entity_id", "action", "before", "after"],
    data.audit.map((r) => [
      r.id,
      r.createdAt,
      r.actorUserId,
      r.actor?.name ?? null,
      r.entityType,
      r.entityId,
      r.action,
      json(r.before),
      json(r.after),
    ]),
  );

  // The photos: files named by id, listed in photos.csv with the work order they belong to.
  const missingPhotos: string[] = [];
  const photoRows: CsvValue[][] = [];
  for (const photo of data.photos) {
    const file = `photos/${photo.id}.${PHOTO_EXTENSION[photo.contentType] ?? "bin"}`;
    try {
      const bytes = await storage.get(photo.storageKey);
      await writeFile(path.join(outDir, file), bytes);
      files.push({ path: file, bytes: bytes.length, sha256: sha256(bytes) });
    } catch (error) {
      if (!(error instanceof StorageKeyNotFoundError)) throw error;
      missingPhotos.push(file);
    }
    photoRows.push([
      photo.id,
      photo.workOrderId,
      formatWorkOrderNumber(photo.workOrder.number),
      file,
      photo.contentType,
      photo.sizeBytes,
      photo.caption,
      photo.uploadedById,
      photo.createdAt,
    ]);
  }
  await writeCsv(
    "photos.csv",
    [
      "id",
      "work_order_id",
      "work_order",
      "file",
      "content_type",
      "size_bytes",
      "caption",
      "uploaded_by_id",
      "created_at",
    ],
    photoRows,
  );
  counts["photo_files"] = data.photos.length - missingPhotos.length;

  const manifest: ExportManifest = {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    organization,
    counts,
    files,
    missingPhotos,
    notIncluded: [
      "passwords and hashes",
      "session tokens",
      "QR tokens of assets",
      "report links and their tokens",
      "customer reports (rebuilt from the work orders)",
    ],
  };
  await writeFile(path.join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return manifest;
}
