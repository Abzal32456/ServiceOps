import { z } from "zod";
import { MAX_PHOTOS_PER_WORK_ORDER } from "@/modules/attachments";

export const CHECKLIST_ITEM_TYPES = ["check", "number", "text"] as const;
export type ChecklistItemType = (typeof CHECKLIST_ITEM_TYPES)[number];

/** Limits shared by templates and answers. */
export const MAX_CHECKLIST_ITEMS = 50;
export const MAX_LABEL_LENGTH = 200;
export const MAX_UNIT_LENGTH = 20;
export const MAX_TEXT_ANSWER_LENGTH = 2000;
/** Numbers beyond this are typing mistakes, not measurements; they also keep the JSON exact. */
export const MAX_NUMBER_ANSWER = 1_000_000_000;

/** Stable key of an item inside one template: lowercase letters, digits and underscores, starts with a letter. */
const itemId = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "invalid_item_id");

export const checklistItem = z
  .object({
    id: itemId,
    label: z.string().trim().min(1, "required").max(MAX_LABEL_LENGTH, "too_long"),
    type: z.enum(CHECKLIST_ITEM_TYPES),
    required: z.boolean(),
    /** Only for numbers ("bar", "°C"). */
    unit: z.string().trim().min(1, "required").max(MAX_UNIT_LENGTH, "too_long").optional(),
  })
  .superRefine((item, context) => {
    if (item.unit !== undefined && item.type !== "number") {
      context.addIssue({ code: "custom", path: ["unit"], message: "unit_only_for_number" });
    }
  });
export type ChecklistItem = z.infer<typeof checklistItem>;

/** The items of a template (and of a snapshot): 1 to 50, ids unique within the list. */
export const checklistItems = z
  .array(checklistItem)
  .min(1, "required")
  .max(MAX_CHECKLIST_ITEMS, "too_many_items")
  .superRefine((items, context) => {
    const seen = new Set<string>();
    items.forEach((item, index) => {
      if (seen.has(item.id)) context.addIssue({ code: "custom", path: [index, "id"], message: "duplicate_item_id" });
      seen.add(item.id);
    });
  });

/** A template as the seed describes it. */
export const checklistTemplateInput = z.object({
  name: z.string().trim().min(3, "too_short").max(200, "too_long"),
  items: checklistItems,
  /** Photos the technician must upload before the work order can be completed (0: none required). */
  minPhotos: z
    .number()
    .int("invalid_number")
    .min(0, "invalid_number")
    .max(MAX_PHOTOS_PER_WORK_ORDER, "invalid_number")
    .default(0),
});
export type ChecklistTemplateInput = z.input<typeof checklistTemplateInput>;

/** The value of one answered item: a boolean for `check`, a number for `number`, a string for `text`. */
export type ChecklistAnswerValue = boolean | number | string;
export type ChecklistAnswers = Record<string, ChecklistAnswerValue>;

/** What is stored in `checklist_result.answers`; read back through this schema, never trusted as is. */
export const storedAnswers = z.record(z.string(), z.union([z.boolean(), z.number(), z.string()]));

/**
 * One autosave: {itemId: value}, merged into the stored answers by item id. `null` (or an empty text) clears
 * an answer. Whether an id exists and whether the value fits its type is checked against the work order's own
 * snapshot by the service, not here (the schema does not know the items).
 */
export const checklistAnswersInput = z
  .record(z.string().max(60), z.union([z.boolean(), z.number(), z.string(), z.null()]))
  .refine((patch) => Object.keys(patch).length > 0, "required")
  .refine((patch) => Object.keys(patch).length <= MAX_CHECKLIST_ITEMS, "too_many_items");

/** Statuses in which the checklist of a work order may still be attached or replaced: before work starts. */
export const canChangeChecklist = (status: string): boolean => status === "new" || status === "assigned";

/** The template to attach or to replace the attached one with. */
export const checklistAttachInput = z.object({ templateId: z.uuid("invalid_id") });

export type ChecklistTemplateView = { id: string; name: string; itemCount: number };

/** The checklist of a work order as the app shows it: the frozen items and the answers so far. */
export type ChecklistView = {
  templateId: string | null;
  templateName: string;
  items: ChecklistItem[];
  /** Photos required before completion (copied from the template, frozen with the items). */
  minPhotos: number;
  answers: ChecklistAnswers;
  /** Set when the work order was completed; the checklist is read-only from then on. */
  submittedAt: Date | null;
  updatedAt: Date;
};

/** What the customer report shows of a checklist: labels and answers, no ids. */
export type ChecklistReportSection = {
  templateName: string;
  items: {
    label: string;
    type: ChecklistItemType;
    required: boolean;
    unit: string | null;
    answer: ChecklistAnswerValue | null;
  }[];
};
