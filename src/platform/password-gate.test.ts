import { describe, expect, it } from "vitest";
import { isAccountPath, mustChangePassword } from "./password-gate";

describe("mustChangePassword", () => {
  it("is true only when the flag is exactly true", () => {
    expect(mustChangePassword({ mustChangePassword: true })).toBe(true);
    expect(mustChangePassword({ mustChangePassword: false })).toBe(false);
    expect(mustChangePassword({})).toBe(false);
  });
});

describe("isAccountPath", () => {
  it("opens the account area, with or without a query, and nothing that merely starts with the same letters", () => {
    expect(isAccountPath("/account")).toBe(true);
    expect(isAccountPath("/account/")).toBe(true);
    expect(isAccountPath("/account?next=%2Fdashboard")).toBe(true);
    expect(isAccountPath("/account/password")).toBe(true);
    expect(isAccountPath("/accounting")).toBe(false);
    expect(isAccountPath("/account-evil")).toBe(false);
    expect(isAccountPath("/dashboard")).toBe(false);
    expect(isAccountPath("/")).toBe(false);
    expect(isAccountPath("/x/account")).toBe(false);
    expect(isAccountPath("")).toBe(false);
    expect(isAccountPath(null)).toBe(false);
    expect(isAccountPath(undefined)).toBe(false);
  });
});
