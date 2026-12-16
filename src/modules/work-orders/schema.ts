import { z } from "zod";
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "@/platform/pagination";
import { optionalText, requiredText } from "@/platform/zod";
import { WORK_ORDER_STATUSES } from "./status";

export const WORK_ORDER_PRIORITIES = ["low", "normal", "high", "emergency"] as const;
export const workOrderPriority = z.enum(WORK_ORDER_PRIORITIES, { error: "invalid_priority" });
export type WorkOrderPriorityValue = z.infer<typeof workOrderPriority>;

/** Forms send "" for an empty select; that means "no asset". */
const optionalId = () =>
  z
    .string()
    .trim()
    .nullish()
    .transform((value) => value || null)
    .pipe(z.uuid("invalid_id").nullable());

export const workOrderCreateInput = z.object({
  locationId: z.uuid("invalid_id"),
  assetId: optionalId(),
  /** Optional checklist template; its items are copied into the work order's own checklist. */
  checklistTemplateId: optionalId(),
  title: requiredText(3, 200),
  description: optionalText(5000),
  // A missing priority is "normal"; an unknown one is rejected (not silently defaulted).
  priority: z
    .string()
    .nullish()
    .transform((value) => value || "normal")
    .pipe(workOrderPriority),
});
export type WorkOrderCreateInput = z.input<typeof workOrderCreateInput>;

/** Cancelling needs a reason: it is the only trace of why the work did not happen. */
export const workOrderCancelInput = z.object({
  reason: requiredText(3, 1000),
});

/** Completing needs the technician's account of the work: it becomes the text of the customer report. */
export const workOrderCompleteInput = z.object({
  summary: requiredText(5, 5000),
});

/** The technician to assign. Existence, role and activity are checked by the service, not here. */
export const workOrderAssignInput = z.object({
  assigneeId: z.uuid("invalid_id"),
});

/** "My work orders": only paging; a technician has no filters. */
export const myWorkOrdersQuery = z.object({
  page: z.coerce.number().int().min(1).catch(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).catch(DEFAULT_PAGE_SIZE),
});
export type MyWorkOrdersQuery = z.input<typeof myWorkOrdersQuery>;

const filterId = () => z.uuid("invalid_id").optional();

/**
 * Filters for the list. Search, status and priority come from the address bar, so junk falls back to
 * "no filter" and page defaults, like the other lists. Ids are strict: a malformed id is a validation error.
 */
export const workOrderListQuery = z.object({
  q: z
    .string()
    .trim()
    .max(100)
    .optional()
    .catch(undefined)
    .transform((value) => value || undefined),
  status: z.enum(WORK_ORDER_STATUSES).optional().catch(undefined),
  priority: z.enum(WORK_ORDER_PRIORITIES).optional().catch(undefined),
  customerId: filterId(),
  locationId: filterId(),
  assetId: filterId(),
  /** "inactive": open work orders whose assignee is switched off or is no longer a technician. */
  assignee: z.enum(["inactive"]).optional().catch(undefined),
  page: z.coerce.number().int().min(1).catch(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).catch(DEFAULT_PAGE_SIZE),
});
export type WorkOrderListQuery = z.input<typeof workOrderListQuery>;

export type WorkOrderView = {
  id: string;
  /** Formatted, e.g. "WO-0001". */
  number: string;
  title: string;
  description: string | null;
  priority: WorkOrderPriorityValue;
  status: (typeof WORK_ORDER_STATUSES)[number];
  customerId: string;
  customerName: string;
  locationId: string;
  locationName: string;
  locationAddress: string;
  assetId: string | null;
  assetName: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  /** The assignee is switched off, or no longer a technician: the work order needs a new one. */
  assigneeUnavailable: boolean;
  /** Hidden (null) for a technician: they only learn that the work order was cancelled, not why. */
  cancelReason: string | null;
  cancelledAt: Date | null;
  startedAt: Date | null;
  completedAt: Date | null;
  completionSummary: string | null;
  createdAt: Date;
};
