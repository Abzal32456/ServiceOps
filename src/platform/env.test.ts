import { describe, expect, it } from "vitest";
import { parseEnv } from "./env";

const parse = (APP_URL: string | undefined, NODE_ENV?: string) => parseEnv({ APP_URL, NODE_ENV });

describe("parseEnv: APP_URL", () => {
  it("is required", () => {
    expect(() => parse(undefined)).toThrow(/APP_URL: is required/);
    expect(() => parse("")).toThrow(/APP_URL: is required/);
    expect(() => parse("   ")).toThrow(/APP_URL: is required/);
  });

  it("accepts an origin and normalizes it (trailing slash, case, default port)", () => {
    expect(parse("https://app.example.com").APP_URL).toBe("https://app.example.com");
    expect(parse(" https://App.Example.com/ ").APP_URL).toBe("https://app.example.com");
    expect(parse("http://localhost:3000").APP_URL).toBe("http://localhost:3000");
    expect(parse("https://app.example.com:443").APP_URL).toBe("https://app.example.com");
  });

  it.each([
    "app.example.com",
    "/relative",
    "ftp://app.example.com",
    "javascript:alert(1)",
    "https://app.example.com/base",
    "https://app.example.com/?x=1",
    "https://app.example.com/#top",
    "https://user:pass@app.example.com",
  ])("rejects %j", (value) => {
    expect(() => parse(value)).toThrow(/Invalid environment configuration/);
  });

  it("requires https in production except for localhost", () => {
    expect(() => parse("http://app.example.com", "production")).toThrow(/https/);
    expect(parse("https://app.example.com", "production").APP_URL).toBe("https://app.example.com");
    expect(parse("http://localhost:3000", "production").APP_URL).toBe("http://localhost:3000");
    expect(parse("http://app.example.com", "development").APP_URL).toBe("http://app.example.com");
  });
});
