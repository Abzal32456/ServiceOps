import { ConflictError } from "@/platform/errors";

export const WORK_ORDER_STATUSES = ["new", "assigned", "in_progress", "completed", "cancelled"] as const;
export type WorkOrderStatusValue = (typeof WORK_ORDER_STATUSES)[number];

/**
 * The complete state machine of a work order. Slice 5 only performs new -> cancelled; the other edges are
 * described now so that assignment, start and completion (slices 6, 7) add behaviour, not rules.
 *
 *   new -> assigned -> in_progress -> completed
 *   any non-terminal status -> cancelled
 *   completed and cancelled are terminal: no way out.
 */
export const TRANSITIONS: Readonly<Record<WorkOrderStatusValue, readonly WorkOrderStatusValue[]>> = {
  new: ["assigned", "cancelled"],
  assigned: ["in_progress", "cancelled"],
  in_progress: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
};

export const TERMINAL_STATUSES = WORK_ORDER_STATUSES.filter((status) => TRANSITIONS[status].length === 0);
/** Statuses that count as "open": they block archiving the location or asset. */
export const OPEN_STATUSES = WORK_ORDER_STATUSES.filter((status) => TRANSITIONS[status].length > 0);

export function canTransition(from: WorkOrderStatusValue, to: WorkOrderStatusValue): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Throws 409 `invalid_status_transition` when the machine does not allow `from -> to`. */
export function assertTransition(from: WorkOrderStatusValue, to: WorkOrderStatusValue): void {
  if (!canTransition(from, to)) throw new ConflictError("invalid_status_transition");
}

/**
 * Assignment is not a status of its own: the first assignment is the transition new -> assigned, and
 * reassignment keeps the status `assigned` and only changes the technician. Reassigning a work order that is
 * already in progress is deliberately not allowed (hypothesis, see PROGRESS; unreachable until slice 7 anyway).
 */
export const ASSIGNABLE_STATUSES = ["new", "assigned"] as const;

export function canAssign(status: WorkOrderStatusValue): boolean {
  return (ASSIGNABLE_STATUSES as readonly WorkOrderStatusValue[]).includes(status);
}

/** Throws 409 `invalid_status_transition` unless a technician can be given (or changed) in `status`. */
export function assertCanAssign(status: WorkOrderStatusValue): void {
  if (status === "new") return assertTransition("new", "assigned");
  if (status !== "assigned") throw new ConflictError("invalid_status_transition");
}
