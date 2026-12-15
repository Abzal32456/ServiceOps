import { describe, expect, it } from "vitest";
import { clientIpHeader, isProxyTrusted, isSignupEnabled, parseEnv } from "./env";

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

describe("SIGNUP_ENABLED and TRUST_PROXY", () => {
  const base = { APP_URL: "https://app.example.com" };

  it("sign-up defaults to off in production and on elsewhere", () => {
    expect(parseEnv({ ...base, NODE_ENV: "production" }).SIGNUP_ENABLED).toBe(false);
    expect(parseEnv({ ...base, NODE_ENV: "development" }).SIGNUP_ENABLED).toBe(true);
    expect(parseEnv({ ...base, NODE_ENV: "test" }).SIGNUP_ENABLED).toBe(true);
    expect(parseEnv(base).SIGNUP_ENABLED).toBe(true);
  });

  it("an explicit value wins, in any case, and a blank one counts as unset", () => {
    expect(parseEnv({ ...base, NODE_ENV: "production", SIGNUP_ENABLED: "true" }).SIGNUP_ENABLED).toBe(true);
    expect(parseEnv({ ...base, NODE_ENV: "development", SIGNUP_ENABLED: " FALSE " }).SIGNUP_ENABLED).toBe(false);
    expect(parseEnv({ ...base, NODE_ENV: "production", SIGNUP_ENABLED: "" }).SIGNUP_ENABLED).toBe(false);
  });

  it("refuses to start with a value that is neither true nor false", () => {
    expect(() => parseEnv({ ...base, SIGNUP_ENABLED: "yes" })).toThrow(/SIGNUP_ENABLED: must be "true" or "false"/);
    expect(() => parseEnv({ ...base, TRUST_PROXY: "1" })).toThrow(/TRUST_PROXY/);
  });

  it("isSignupEnabled fails closed: a typo never opens registration", () => {
    expect(isSignupEnabled({ NODE_ENV: "production" })).toBe(false);
    expect(isSignupEnabled({ NODE_ENV: "production", SIGNUP_ENABLED: "true" })).toBe(true);
    expect(isSignupEnabled({ NODE_ENV: "development" })).toBe(true);
    expect(isSignupEnabled({ NODE_ENV: "development", SIGNUP_ENABLED: "false" })).toBe(false);
    expect(isSignupEnabled({ NODE_ENV: "development", SIGNUP_ENABLED: "yes" })).toBe(false);
  });

  it("the proxy is trusted only by an explicit true", () => {
    expect(isProxyTrusted({})).toBe(false);
    expect(isProxyTrusted({ TRUST_PROXY: "false" })).toBe(false);
    expect(isProxyTrusted({ TRUST_PROXY: "yes" })).toBe(false);
    expect(isProxyTrusted({ TRUST_PROXY: "TRUE" })).toBe(true);
    expect(parseEnv(base).TRUST_PROXY).toBe(false);
  });
});

describe("clientIpHeader", () => {
  it("defaults to x-forwarded-for and accepts a plain header name in any case", () => {
    expect(clientIpHeader({})).toBe("x-forwarded-for");
    expect(clientIpHeader({ CLIENT_IP_HEADER: " Fly-Client-IP " })).toBe("fly-client-ip");
  });

  it("ignores anything that is not a header name", () => {
    expect(clientIpHeader({ CLIENT_IP_HEADER: "x forwarded" })).toBe("x-forwarded-for");
    expect(clientIpHeader({ CLIENT_IP_HEADER: "a:b\r\nX: y" })).toBe("x-forwarded-for");
  });
});
