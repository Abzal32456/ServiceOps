import { describe, expect, it } from "vitest";
import { ForbiddenError } from "./errors";
import { assertCan, can } from "./rbac";

describe("rbac", () => {
  it("lets admin manage users but not dispatcher or technician", () => {
    expect(can({ role: "admin" }, "user:manage")).toBe(true);
    expect(can({ role: "dispatcher" }, "user:manage")).toBe(false);
    expect(can({ role: "technician" }, "user:manage")).toBe(false);
  });

  it("assertCan throws ForbiddenError when the permission is missing", () => {
    expect(() => assertCan({ role: "technician" }, "user:manage")).toThrow(ForbiddenError);
    expect(() => assertCan({ role: "admin" }, "user:manage")).not.toThrow();
  });
});
