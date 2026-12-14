import { describe, expect, it } from "vitest";
import { loginInput, signUpInput } from "./schema";

describe("auth forms: an empty value is 'required', a short non-empty value keeps its own code", () => {
  it("names, email and password", () => {
    const empty = signUpInput.safeParse({ organizationName: "", name: " ", email: "", password: "" });
    expect(empty.error?.issues.map((i) => [i.path[0], i.message])).toEqual([
      ["organizationName", "required"],
      ["name", "required"],
      ["email", "required"],
      ["password", "required"],
    ]);
    const short = signUpInput.safeParse({ organizationName: "A", name: "B", email: "nope", password: "short" });
    expect(short.error?.issues.map((i) => [i.path[0], i.message])).toEqual([
      ["organizationName", "too_short"],
      ["name", "too_short"],
      ["email", "invalid_email"],
      ["password", "password_too_short"],
    ]);
    expect(loginInput.safeParse({ email: "", password: "" }).error?.issues.map((i) => i.message)).toEqual([
      "required",
      "required",
    ]);
  });
});
