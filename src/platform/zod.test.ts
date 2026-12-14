import { describe, expect, it } from "vitest";
import { requiredText } from "./zod";

const codes = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
  result.error?.issues.map((issue) => issue.message);

describe("empty required values report 'required'; short non-empty values keep 'too_short'", () => {
  const schema = requiredText(3, 10);

  it("empty and whitespace-only text is required", () => {
    expect(codes(schema.safeParse(""))).toEqual(["required"]);
    expect(codes(schema.safeParse("   "))).toEqual(["required"]);
    expect(codes(schema.safeParse(undefined))).toEqual(["required"]);
  });

  it("short non-empty text is still too_short, long text too_long, valid text passes", () => {
    expect(codes(schema.safeParse("ab"))).toEqual(["too_short"]);
    expect(codes(schema.safeParse(" a "))).toEqual(["too_short"]);
    expect(codes(schema.safeParse("x".repeat(11)))).toEqual(["too_long"]);
    expect(schema.parse("  abc  ")).toBe("abc");
  });
});
