import { describe, expect, it } from "vitest";
import { WorkOrderStatus } from "@/generated/prisma/client";
import { ConflictError } from "@/platform/errors";
import {
  assertCanAssign,
  assertTransition,
  canAssign,
  canTransition,
  OPEN_STATUSES,
  TERMINAL_STATUSES,
  TRANSITIONS,
  WORK_ORDER_STATUSES,
  type WorkOrderStatusValue,
} from "./status";

// The expected machine, written out independently of the implementation: every (from, to) pair, once.
const ALLOWED: ReadonlyArray<readonly [WorkOrderStatusValue, WorkOrderStatusValue]> = [
  ["new", "assigned"],
  ["assigned", "in_progress"],
  ["in_progress", "completed"],
  ["new", "cancelled"],
  ["assigned", "cancelled"],
  ["in_progress", "cancelled"],
];
const allowed = (from: WorkOrderStatusValue, to: WorkOrderStatusValue) =>
  ALLOWED.some(([f, t]) => f === from && t === to);

describe("work order status machine", () => {
  it("knows exactly the statuses of the database enum", () => {
    expect([...WORK_ORDER_STATUSES].sort()).toEqual(Object.values(WorkOrderStatus).sort());
  });

  it("describes every status", () => {
    expect(Object.keys(TRANSITIONS).sort()).toEqual([...WORK_ORDER_STATUSES].sort());
  });

  describe("the whole table: every (from, to) pair", () => {
    for (const from of WORK_ORDER_STATUSES) {
      for (const to of WORK_ORDER_STATUSES) {
        const expected = allowed(from, to);
        it(`${from} -> ${to} is ${expected ? "allowed" : "refused"}`, () => {
          expect(canTransition(from, to)).toBe(expected);
          if (expected) {
            expect(() => assertTransition(from, to)).not.toThrow();
          } else {
            const error = (() => {
              try {
                assertTransition(from, to);
              } catch (e) {
                return e;
              }
            })();
            expect(error).toBeInstanceOf(ConflictError);
            expect(error).toMatchObject({ status: 409, code: "invalid_status_transition" });
          }
        });
      }
    }
  });

  it("has two terminal statuses with no way out, and three open ones", () => {
    expect([...TERMINAL_STATUSES].sort()).toEqual(["cancelled", "completed"]);
    expect([...OPEN_STATUSES].sort()).toEqual(["assigned", "in_progress", "new"]);
    for (const status of TERMINAL_STATUSES) expect(TRANSITIONS[status]).toEqual([]);
  });

  it("allows cancelling from every non-terminal status and from no terminal one", () => {
    for (const status of OPEN_STATUSES) expect(canTransition(status, "cancelled")).toBe(true);
    for (const status of TERMINAL_STATUSES) expect(canTransition(status, "cancelled")).toBe(false);
  });

  it("never allows staying in the same status or going backwards", () => {
    const order = ["new", "assigned", "in_progress", "completed"] as const;
    for (const status of WORK_ORDER_STATUSES) expect(canTransition(status, status)).toBe(false);
    for (const [i, from] of order.entries()) {
      for (const to of order.slice(0, i)) expect(canTransition(from, to)).toBe(false);
    }
  });
});

describe("assignment rules", () => {
  it("allows assigning in new (first assignment) and assigned (reassignment) only", () => {
    for (const status of WORK_ORDER_STATUSES) {
      const expected = status === "new" || status === "assigned";
      expect(canAssign(status), status).toBe(expected);
      if (expected) {
        expect(() => assertCanAssign(status)).not.toThrow();
      } else {
        expect(() => assertCanAssign(status), status).toThrow(ConflictError);
      }
    }
  });

  it("first assignment is a transition the machine allows; reassigning in progress is not allowed", () => {
    expect(canTransition("new", "assigned")).toBe(true);
    expect(canAssign("in_progress")).toBe(false);
  });
});
