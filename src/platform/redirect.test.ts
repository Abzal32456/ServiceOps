import { describe, expect, it } from "vitest";
import { safeNextPath } from "./redirect";

describe("safeNextPath", () => {
  it("accepts absolute paths inside the app, with a query string", () => {
    expect(safeNextPath("/a/AAAAAAAAAAAAAAAAAAAAAA")).toBe("/a/AAAAAAAAAAAAAAAAAAAAAA");
    expect(safeNextPath("/customers?q=%D1%85&page=2")).toBe("/customers?q=%D1%85&page=2");
    expect(safeNextPath("/assets/019a0000-0000-7000-8000-000000000000")).toBe(
      "/assets/019a0000-0000-7000-8000-000000000000",
    );
  });

  it("drops a fragment (it is not sent to the server anyway)", () => {
    expect(safeNextPath("/customers#top")).toBe("/customers");
  });

  it.each([
    "https://evil.test",
    "http://evil.test/path",
    "//evil.test",
    "///evil.test",
    "/\\evil.test",
    "\\\\evil.test",
    "/\t/evil.test",
    "/\n/evil.test",
    "/\r\n/evil.test",
    "\t//evil.test",
    " //evil.test",
    " /customers",
    "javascript:alert(1)",
    "data:text/html,hi",
    "mailto:a@b.test",
    "evil.test",
    "customers",
    "",
    "/.//evil.test",
    "/a/..//evil.test",
    "/%2e//evil.test",
    "/\u0000",
  ])("rejects %j", (value) => {
    expect(safeNextPath(value)).toBe("/dashboard");
  });

  it("keeps percent-encoded slashes and backslashes harmless (they stay inside the path)", () => {
    expect(safeNextPath("/%2F%2Fevil.test")).toBe("/%2F%2Fevil.test");
    expect(safeNextPath("/%5Cevil.test")).toBe("/%5Cevil.test");
  });

  it("never returns to the auth pages or to an API endpoint", () => {
    expect(safeNextPath("/login")).toBe("/dashboard");
    expect(safeNextPath("/login?next=/x")).toBe("/dashboard");
    expect(safeNextPath("/signup")).toBe("/dashboard");
    expect(safeNextPath("/api/auth/logout")).toBe("/dashboard");
  });

  it("falls back for missing, non-string and oversized values, and uses the first of repeated parameters", () => {
    expect(safeNextPath(undefined)).toBe("/dashboard");
    expect(safeNextPath(null)).toBe("/dashboard");
    expect(safeNextPath([])).toBe("/dashboard");
    expect(safeNextPath(["/customers", "//evil.test"])).toBe("/customers");
    expect(safeNextPath(["//evil.test", "/customers"])).toBe("/dashboard");
    expect(safeNextPath("/" + "a".repeat(2001))).toBe("/dashboard");
    expect(safeNextPath("/x", "/custom")).toBe("/x");
    expect(safeNextPath("//x", "/custom")).toBe("/custom");
  });

  it("never returns anything that could leave the application", () => {
    const hostile = [
      "/..//evil.test",
      "/./\\evil.test",
      "/%09/evil.test",
      "/ //evil.test",
      "/#//evil.test",
      "/?//evil.test",
    ];
    for (const value of hostile) {
      const result = safeNextPath(value);
      expect(
        result.startsWith("/") && !result.startsWith("//") && !result.includes("\\"),
        `${JSON.stringify(value)} -> ${result}`,
      ).toBe(true);
      expect(new URL(result, "http://app.test").origin).toBe("http://app.test");
    }
  });
});
