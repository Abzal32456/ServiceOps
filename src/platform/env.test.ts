import { describe, expect, it } from "vitest";
import { clientIpHeader, getDemoLogin, getLandingContacts, isProxyTrusted, isSignupEnabled, parseEnv } from "./env";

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

describe("DEMO_MODE", () => {
  const PASSWORD = "public-demo-pass-1";
  const base = { APP_URL: "https://app.example.com" };

  it("is off by default and nothing is returned for the login page", () => {
    expect(parseEnv(base).DEMO_MODE).toBe(false);
    expect(getDemoLogin({})).toBeNull();
    expect(getDemoLogin({ DEMO_PASSWORD: PASSWORD })).toBeNull(); // a password alone does not turn it on
    expect(getDemoLogin({ DEMO_MODE: "false", DEMO_PASSWORD: PASSWORD })).toBeNull();
  });

  it("needs the explicit value true and a long enough password; a typo means off", () => {
    expect(getDemoLogin({ DEMO_MODE: "true", DEMO_PASSWORD: PASSWORD })).toEqual({ password: PASSWORD });
    expect(getDemoLogin({ DEMO_MODE: "TRUE", DEMO_PASSWORD: PASSWORD })).toEqual({ password: PASSWORD });
    expect(getDemoLogin({ DEMO_MODE: "yes", DEMO_PASSWORD: PASSWORD })).toBeNull();
    expect(getDemoLogin({ DEMO_MODE: "true", DEMO_PASSWORD: "short" })).toBeNull();
    expect(getDemoLogin({ DEMO_MODE: "true" })).toBeNull();
  });

  it("refuses to start with DEMO_MODE=true and no usable password", () => {
    expect(() => parseEnv({ ...base, DEMO_MODE: "true" })).toThrow(/DEMO_PASSWORD/);
    expect(() => parseEnv({ ...base, DEMO_MODE: "true", DEMO_PASSWORD: "short" })).toThrow(/DEMO_PASSWORD/);
    expect(() => parseEnv({ ...base, DEMO_MODE: "maybe", DEMO_PASSWORD: PASSWORD })).toThrow(/DEMO_MODE/);
    expect(parseEnv({ ...base, DEMO_MODE: "true", DEMO_PASSWORD: PASSWORD }).DEMO_MODE).toBe(true);
  });
});

describe("getLandingContacts", () => {
  it("shows nothing when the variables are missing or empty", () => {
    expect(getLandingContacts({})).toEqual({ whatsapp: null, whatsappLabel: null, telegram: null, email: null });
    expect(getLandingContacts({ LANDING_WHATSAPP: "  ", LANDING_TELEGRAM: "", LANDING_EMAIL: " " })).toEqual({
      whatsapp: null,
      whatsappLabel: null,
      telegram: null,
      email: null,
    });
  });

  it("turns a phone into digits for wa.me, a username into a bare name and keeps a valid email", () => {
    expect(
      getLandingContacts({
        LANDING_WHATSAPP: "+7 700 000-00-00",
        LANDING_TELEGRAM: "@example_user",
        LANDING_EMAIL: "hello@example.test",
      }),
    ).toEqual({
      whatsapp: "77000000000",
      whatsappLabel: "+7 700 000-00-00",
      telegram: "example_user",
      email: "hello@example.test",
    });
  });

  it("ignores a malformed value on its own, without affecting the others", () => {
    const result = getLandingContacts({
      LANDING_WHATSAPP: "call me",
      LANDING_TELEGRAM: "no spaces allowed",
      LANDING_EMAIL: "not-an-email",
    });
    expect(result).toEqual({ whatsapp: null, whatsappLabel: null, telegram: null, email: null });
    expect(getLandingContacts({ LANDING_WHATSAPP: "+7 700 000 00", LANDING_EMAIL: "a@b.test" })).toMatchObject({
      whatsapp: null,
      email: "a@b.test",
    });
    // Something that could break out of an attribute is never a valid value.
    expect(getLandingContacts({ LANDING_EMAIL: 'a"b@example.test' }).email).toBeNull();
    expect(getLandingContacts({ LANDING_TELEGRAM: 'user"><script>' }).telegram).toBeNull();
  });
});
