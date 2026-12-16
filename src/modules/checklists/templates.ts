import { randomBytes } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { ConflictError, NotFoundError } from "@/platform/errors";
import { parseWith } from "@/platform/parse";
import { assertCan } from "@/platform/rbac";
import { parseId } from "@/platform/zod";
import { record, type AuditSnapshot } from "@/modules/audit";
import {
  checklistItems,
  checklistTemplateEditInput,
  templateListQuery,
  type ChecklistItem,
  type ChecklistTemplateDetail,
  type ChecklistTemplateRow,
} from "./schema";

type TemplateRow = Prisma.ChecklistTemplateGetPayload<object>;

const toJson = (value: unknown) => value as Prisma.InputJsonValue;

function toDetail(row: TemplateRow): ChecklistTemplateDetail {
  // A stored list that no longer fits the schema (edited by hand) is a server error, not something to render.
  return {
    id: row.id,
    name: row.name,
    items: checklistItems.parse(row.items),
    minPhotos: row.minPhotos,
    archivedAt: row.archivedAt,
  };
}

/** What the audit log keeps of a template: its name, settings and the full item list (that is what changes). */
function auditShape(row: TemplateRow): AuditSnapshot {
  return {
    name: row.name,
    minPhotos: row.minPhotos,
    archived: row.archivedAt !== null,
    items: JSON.parse(JSON.stringify(checklistItems.parse(row.items))) as AuditSnapshot[],
  };
}

const newItemId = () => `i${randomBytes(4).toString("hex")}`;

/**
 * The input of the editor, validated, with an id for every new item and the whole list checked again against the schema
 * every reader of `items` uses (unique ids, at most 50 items, a unit only on numbers).
 */
function parseEdit(rawInput: unknown): { name: string; minPhotos: number; items: ChecklistItem[] } {
  const input = parseWith(checklistTemplateEditInput, rawInput);
  const items = parseWith(
    checklistItems,
    input.items.map(({ id, unit, ...item }) => ({
      ...item,
      id: id ?? newItemId(),
      ...(unit === undefined ? {} : { unit }),
    })),
  );
  return { name: input.name, minPhotos: input.minPhotos, items };
}

function mapNameTaken(error: unknown): unknown {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    return new ConflictError("template_name_taken", { name: ["template_name_taken"] });
  }
  return error;
}

/** Locks the template row for the rest of the transaction; another organization's id (or a missing one) gives nothing. */
async function lockTemplate(tx: Prisma.TransactionClient, ctx: AuthContext, rawId: string): Promise<TemplateRow> {
  const id = parseId(rawId);
  await tx.$queryRaw`SELECT id FROM checklist_template WHERE id = ${id}::uuid AND organization_id = ${ctx.organizationId}::uuid FOR UPDATE`;
  const row = await tx.checklistTemplate.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!row) throw new NotFoundError();
  return row;
}

/** Admin and dispatcher: the templates of their organization, the active ones (default) or the archived ones. */
export async function listTemplates(ctx: AuthContext, rawQuery: unknown = {}): Promise<ChecklistTemplateRow[]> {
  assertCan(ctx, "checklist_template:manage");
  const { status } = parseWith(templateListQuery, rawQuery);
  const rows = await db.checklistTemplate.findMany({
    where: { organizationId: ctx.organizationId, archivedAt: status === "archived" ? { not: null } : null },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    itemCount: checklistItems.parse(row.items).length,
    minPhotos: row.minPhotos,
    archivedAt: row.archivedAt,
  }));
}

/** One template of the caller's organization with all its items; a foreign or missing id is the same 404. */
export async function getTemplate(ctx: AuthContext, rawId: string): Promise<ChecklistTemplateDetail> {
  assertCan(ctx, "checklist_template:manage");
  const row = await db.checklistTemplate.findFirst({
    where: { id: parseId(rawId), organizationId: ctx.organizationId },
  });
  if (!row) throw new NotFoundError();
  return toDetail(row);
}

/**
 * Admin and dispatcher: a new template (1-50 items; check, number with an optional unit, or text; each required or
 * not; the order is the order of the list; `minPhotos` photos before completion). The name is unique within the
 * organization, archived templates included (409 `template_name_taken`).
 */
export async function createTemplate(ctx: AuthContext, rawInput: unknown): Promise<ChecklistTemplateDetail> {
  assertCan(ctx, "checklist_template:manage");
  const input = parseEdit(rawInput);
  try {
    return await db.$transaction(async (tx) => {
      const created = await tx.checklistTemplate.create({
        data: {
          organizationId: ctx.organizationId,
          name: input.name,
          items: toJson(input.items),
          minPhotos: input.minPhotos,
        },
      });
      await record(tx, ctx, {
        entityType: "checklist_template",
        entityId: created.id,
        action: "create",
        before: null,
        after: auditShape(created),
      });
      return toDetail(created);
    });
  } catch (error) {
    throw mapNameTaken(error);
  }
}

/**
 * Replaces the name, items and minimum of a template that is not archived (409 `template_archived`: restore it
 * first). Work orders that already carry a checklist are not touched: each has its own frozen copy.
 */
export async function updateTemplate(
  ctx: AuthContext,
  rawId: string,
  rawInput: unknown,
): Promise<ChecklistTemplateDetail> {
  assertCan(ctx, "checklist_template:manage");
  const input = parseEdit(rawInput);
  try {
    return await db.$transaction(async (tx) => {
      const existing = await lockTemplate(tx, ctx, rawId);
      if (existing.archivedAt) throw new ConflictError("template_archived");
      const saved = await tx.checklistTemplate.update({
        where: { id: existing.id },
        data: { name: input.name, items: toJson(input.items), minPhotos: input.minPhotos },
      });
      await record(tx, ctx, {
        entityType: "checklist_template",
        entityId: existing.id,
        action: "update",
        before: auditShape(existing),
        after: auditShape(saved),
      });
      return toDetail(saved);
    });
  } catch (error) {
    throw mapNameTaken(error);
  }
}

async function setArchived(ctx: AuthContext, rawId: string, archive: boolean): Promise<ChecklistTemplateDetail> {
  assertCan(ctx, "checklist_template:manage");
  return db.$transaction(async (tx) => {
    const existing = await lockTemplate(tx, ctx, rawId);
    if ((existing.archivedAt !== null) === archive) return toDetail(existing);
    const saved = await tx.checklistTemplate.update({
      where: { id: existing.id },
      data: { archivedAt: archive ? new Date() : null },
    });
    await record(tx, ctx, {
      entityType: "checklist_template",
      entityId: existing.id,
      action: archive ? "archive" : "restore",
      before: auditShape(existing),
      after: auditShape(saved),
    });
    return toDetail(saved);
  });
}

/** Archived templates cannot be chosen for new work orders; existing work orders keep their copy. Idempotent. */
export const archiveTemplate = (ctx: AuthContext, rawId: string) => setArchived(ctx, rawId, true);

/** Makes an archived template selectable again. Idempotent. */
export const restoreTemplate = (ctx: AuthContext, rawId: string) => setArchived(ctx, rawId, false);
