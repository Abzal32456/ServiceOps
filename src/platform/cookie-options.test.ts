import { describe, expect, it } from "vitest";
import { SESSION_COOKIE, sessionCookieOptions } from "./cookie-options";

describe("sessionCookieOptions", () => {
  it("is Secure, HttpOnly and SameSite=Lax in production", () => {
    expect(sessionCookieOptions("production")).toMatchObject({
      secure: true,
      httpOnly: true,
      sameSite: "lax",
      path: "/",
    });
  });

  it("is not Secure in development and tests (plain http://localhost), but still HttpOnly", () => {
    for (const env of ["development", "test", undefined]) {
      expect(sessionCookieOptions(env)).toMatchObject({ secure: false, httpOnly: true, sameSite: "lax" });
    }
  });

  it("keeps the cookie name stable", () => {
    expect(SESSION_COOKIE).toBe("serviceops_session");
  });
});
