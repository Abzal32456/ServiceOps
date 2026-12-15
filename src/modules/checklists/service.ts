import type { Prisma } from "@/generated/prisma/client";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { ConflictError, NotFoundError, ValidationError, type FieldErrors } from "@/platform/errors";
import { parseWith } from "@/platform/parse";
import { assertCan, can } from "@/platform/rbac";
import { parseId } from "@/platform/zod";
import { record, type AuditSnapshot } from "@/modules/audit";
import {
  MAX_NUMBER_ANSWER,
  canChangeChecklist,
  MAX_TEXT_ANSWER_LENGTH,
  checklistAnswersInput,
  checklistAttachInput,
  checklistItems,
  storedAnswers,
  type ChecklistAnswers,
  type ChecklistItem,
  type ChecklistReportSection,
  type ChecklistTemplateView,
  type ChecklistView,
} from "./schema";

type ResultRow = Prisma.ChecklistResultGetPayload<object>;

// JSON columns are read back through the schemas below: a row that no longer fits (edited by hand) is a
// server error, not something to render.
const parseItems = (value: unknown): ChecklistItem[] => checklistItems.parse(value);
const parseAnswers = (value: unknown): ChecklistAnswers => storedAnswers.parse(value);
/** Prisma's JSON input type rejects `undefined` members, which our (already validated) objects may omit. */
const toJson = (value: unknown) => value as Prisma.InputJsonValue;

function toView(row: ResultRow): ChecklistView {
  return {
    templateId: row.templateId,
    templateName: row.templateName,
    items: parseItems(row.itemsSnapshot),
    minPhotos: row.minPhotos,
    answers: parseAnswers(row.answers),
    submittedAt: row.submittedAt,
    updatedAt: row.updatedAt,
  };
}

/** What the audit log records about a checklist: which template, how many items and answers, when submitted. */
function auditShape(row: ResultRow): AuditSnapshot {
  return {
    checklistTemplateId: row.templateId,
    checklistTemplateName: row.templateName,
    checklistItemCount: parseItems(row.itemsSnapshot).length,
    checklistMinPhotos: row.minPhotos,
    checklistAnswered: Object.keys(parseAnswers(row.answers)).length,
    checklistSubmittedAt: row.submittedAt ? row.submittedAt.toISOString() : null,
  };
}

/**
 * Locks the work order row for the rest of the transaction (the same lock the other writers of that work order
 * take), so a replacement, an autosave and the completion are serialized. Another organization's id, and a
 * missing one, give nothing.
 */
async function lockWorkOrder(tx: Prisma.TransactionClient, ctx: AuthContext, workOrderId: string) {
  const rows = await tx.$queryRaw<{ status: string; assigneeId: string | null }[]>`
    SELECT status::text AS status, assignee_id AS "assigneeId" FROM work_order
    WHERE id = ${workOrderId}::uuid AND organization_id = ${ctx.organizationId}::uuid FOR UPDATE`;
  return rows[0] ?? null;
}

/** The active templates a dispatcher can choose from when creating a work order. */
export async function listChecklistTemplates(ctx: AuthContext): Promise<ChecklistTemplateView[]> {
  assertCan(ctx, "work_order:write");
  const rows = await db.checklistTemplate.findMany({
    where: { organizationId: ctx.organizationId, archivedAt: null },
    orderBy: { name: "asc" },
  });
  return rows.map((row) => ({ id: row.id, name: row.name, itemCount: parseItems(row.items).length }));
}

/**
 * Attaches the template to the work order, or replaces the one attached, inside the caller's transaction: the
 * work order gets its own copy of the items and the name (later changes to the template never reach it) and
 * empty answers. Allowed only before work starts (new, assigned): 409 `checklist_locked` otherwise. The template
 * must exist in the caller's organization (a foreign id is reported like a missing one) and not be archived.
 * Choosing the template already attached changes nothing. No permission check here: the callers do their own.
 * `field` names the input field in a validation error (it differs between the create form and the replace form).
 */
export async function attachChecklist(
  tx: Prisma.TransactionClient,
  ctx: AuthContext,
  workOrderId: string,
  templateId: string,
  field = "templateId",
): Promise<ChecklistView> {
  const id = parseId(workOrderId);
  const order = await lockWorkOrder(tx, ctx, id);
  if (!order) throw new NotFoundError();
  if (!canChangeChecklist(order.status)) throw new ConflictError("checklist_locked");

  const template = await tx.checklistTemplate.findFirst({
    where: { id: templateId, organizationId: ctx.organizationId },
  });
  if (!template) throw new ValidationError({ [field]: ["template_not_found"] });
  if (template.archivedAt) throw new ConflictError("template_archived");

  const existing = await tx.checklistResult.findFirst({
    where: { workOrderId: id, organizationId: ctx.organizationId },
  });
  if (existing && existing.templateId === template.id) return toView(existing);

  const data = {
    templateId: template.id,
    templateName: template.name,
    itemsSnapshot: toJson(parseItems(template.items)),
    minPhotos: template.minPhotos,
    answers: {},
    submittedAt: null,
  };
  const saved = existing
    ? await tx.checklistResult.update({ where: { id: existing.id }, data })
    : await tx.checklistResult.create({ data: { ...data, organizationId: ctx.organizationId, workOrderId: id } });
  await record(tx, ctx, {
    entityType: "work_order",
    entityId: id,
    action: "checklist_attach",
    before: existing ? auditShape(existing) : null,
    after: auditShape(saved),
  });
  return toView(saved);
}

/** Dispatcher or admin: attach a checklist to a work order that has not started yet, or replace it. */
export async function setWorkOrderChecklist(ctx: AuthContext, workOrderId: string, rawInput: unknown) {
  assertCan(ctx, "work_order:write");
  const { templateId } = parseWith(checklistAttachInput, rawInput);
  return db.$transaction((tx) => attachChecklist(tx, ctx, workOrderId, templateId));
}

/**
 * The checklist of a work order, or null when it has none. Admin and dispatcher read any work order of their
 * organization, a technician only one assigned to them; anything else is the same NotFoundError as a missing id.
 */
export async function getChecklist(ctx: AuthContext, workOrderId: string): Promise<ChecklistView | null> {
  const id = parseId(workOrderId);
  let visible: Prisma.WorkOrderWhereInput;
  if (can(ctx, "work_order:read")) {
    visible = { organizationId: ctx.organizationId };
  } else {
    assertCan(ctx, "work_order:read_assigned");
    visible = { organizationId: ctx.organizationId, assigneeId: ctx.userId };
  }
  const order = await db.workOrder.findFirst({ where: { ...visible, id }, select: { id: true } });
  if (!order) throw new NotFoundError();
  const row = await db.checklistResult.findFirst({ where: { workOrderId: id, organizationId: ctx.organizationId } });
  return row ? toView(row) : null;
}

/** Checks one patch against the frozen items and applies it to a copy of the answers. */
function applyPatch(
  items: ChecklistItem[],
  answers: ChecklistAnswers,
  patch: Record<string, boolean | number | string | null>,
): ChecklistAnswers {
  const byId = new Map(items.map((item) => [item.id, item]));
  const next: ChecklistAnswers = { ...answers };
  const errors: FieldErrors = {};
  for (const [key, value] of Object.entries(patch)) {
    const item = byId.get(key);
    if (!item) {
      errors[key] = ["unknown_item"];
    } else if (value === null) {
      delete next[key];
    } else if (item.type === "check") {
      if (typeof value === "boolean") next[key] = value;
      else errors[key] = ["invalid_answer"];
    } else if (item.type === "number") {
      if (typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= MAX_NUMBER_ANSWER)
        next[key] = value;
      else errors[key] = ["invalid_answer"];
    } else if (typeof value !== "string") {
      errors[key] = ["invalid_answer"];
    } else if (value.trim().length > MAX_TEXT_ANSWER_LENGTH) {
      errors[key] = ["too_long"];
    } else if (value.trim() === "") {
      delete next[key]; // an emptied text field is "no answer", not an empty answer
    } else {
      next[key] = value.trim();
    }
  }
  if (Object.keys(errors).length > 0) throw new ValidationError(errors);
  return next;
}

/**
 * Autosave of the checklist by the assigned technician: `{itemId: value}`, merged into the stored answers by item
 * id (last write wins; `null` clears an answer). Only while the work order is in progress: before start and after
 * completion it is 409 `invalid_status_transition`. Another technician, an unassigned work order, another
 * organization, a missing id and a work order without a checklist are the same 404. An unknown item id or a value
 * of the wrong type rejects the whole patch (400) and changes nothing. Not audited (it runs every few seconds);
 * `updatedAt` is refreshed. Runs under the work order row lock, so it cannot interleave with the completion.
 */
export async function saveChecklistAnswers(
  ctx: AuthContext,
  workOrderId: string,
  rawInput: unknown,
): Promise<ChecklistView> {
  assertCan(ctx, "work_order:execute");
  const patch = parseWith(checklistAnswersInput, rawInput);
  const id = parseId(workOrderId);
  return db.$transaction(async (tx) => {
    const order = await lockWorkOrder(tx, ctx, id);
    if (!order || order.assigneeId !== ctx.userId) throw new NotFoundError();
    if (order.status !== "in_progress") throw new ConflictError("invalid_status_transition");
    const row = await tx.checklistResult.findFirst({ where: { workOrderId: id, organizationId: ctx.organizationId } });
    if (!row) throw new NotFoundError();
    const answers = applyPatch(parseItems(row.itemsSnapshot), parseAnswers(row.answers), patch);
    const saved = await tx.checklistResult.update({ where: { id: row.id }, data: { answers } });
    return toView(saved);
  });
}

/**
 * Called by the completion of a work order, inside its transaction and after it took the work order row: every
 * required item must be answered (409 `checklist_incomplete`, `fields.missing` lists the ids of the unanswered
 * ones, and the whole completion rolls back) and at least `minPhotos` photos must be uploaded (`photoCount`, counted
 * by the caller under the same lock): 409 `photos_missing`, or `checklist_incomplete` when items are missing too,
 * with `fields.needed` and `fields.uploaded` holding the two numbers. Then `submittedAt` is set. Returns the audit shapes for the
 * completion record, or null when the work order has no checklist.
 */
export async function submitChecklist(
  tx: Prisma.TransactionClient,
  ctx: AuthContext,
  workOrderId: string,
  photoCount: number,
): Promise<{ before: AuditSnapshot; after: AuditSnapshot } | null> {
  const row = await tx.checklistResult.findFirst({ where: { workOrderId, organizationId: ctx.organizationId } });
  if (!row) return null;
  const answers = parseAnswers(row.answers);
  const missing = parseItems(row.itemsSnapshot)
    .filter((item) => item.required && !Object.hasOwn(answers, item.id))
    .map((item) => item.id);
  const photosShort = photoCount < row.minPhotos;
  if (missing.length > 0 || photosShort) {
    const fields: FieldErrors = {};
    if (missing.length > 0) fields["missing"] = missing;
    if (photosShort) Object.assign(fields, { needed: [String(row.minPhotos)], uploaded: [String(photoCount)] });
    throw new ConflictError(missing.length > 0 ? "checklist_incomplete" : "photos_missing", fields);
  }
  const saved = await tx.checklistResult.update({ where: { id: row.id }, data: { submittedAt: new Date() } });
  return { before: auditShape(row), after: auditShape(saved) };
}

/**
 * What the customer report shows of the checklist, taken inside the report's transaction: labels, types, units
 * and the answers (no ids). Null when the work order has no checklist.
 */
export async function reportChecklist(
  tx: Prisma.TransactionClient,
  ctx: AuthContext,
  workOrderId: string,
): Promise<ChecklistReportSection | null> {
  const row = await tx.checklistResult.findFirst({ where: { workOrderId, organizationId: ctx.organizationId } });
  if (!row) return null;
  const answers = parseAnswers(row.answers);
  return {
    templateName: row.templateName,
    items: parseItems(row.itemsSnapshot).map((item) => ({
      label: item.label,
      type: item.type,
      required: item.required,
      unit: item.unit ?? null,
      answer: Object.hasOwn(answers, item.id) ? (answers[item.id] ?? null) : null,
    })),
  };
}
