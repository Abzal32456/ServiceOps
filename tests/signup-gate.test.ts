import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/auth/signup/route";

const post = (headers: Record<string, string> = {}) =>
  POST(
    new Request("https://app.test/api/auth/signup", {
      method: "POST",
      headers: { host: "app.test", "content-type": "application/json", ...headers },
      body: JSON.stringify({
        organizationName: "Acme",
        name: "Admin",
        email: "a@acme.test",
        password: "long enough pw",
      }),
    }),
    {},
  );

afterEach(() => vi.unstubAllEnvs());

describe("POST /api/auth/signup is gated by SIGNUP_ENABLED", () => {
  it("answers 404 when sign-up is off, whatever the Origin and however good the body", async () => {
    for (const env of [
      { NODE_ENV: "production", SIGNUP_ENABLED: "" },
      { SIGNUP_ENABLED: "false" },
      { SIGNUP_ENABLED: "yes" },
    ]) {
      vi.unstubAllEnvs();
      for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
      const variants: Record<string, string>[] = [{ origin: "https://app.test" }, { origin: "https://evil.test" }, {}];
      for (const headers of variants) {
        const response = await post(headers);
        expect(response.status, JSON.stringify(env)).toBe(404);
        expect(await response.json()).toEqual({ error: { code: "not_found" } });
      }
    }
  });

  it("reaches the normal handler when it is on (a foreign Origin is then refused by the CSRF check)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SIGNUP_ENABLED", "true");
    const response = await post({ origin: "https://evil.test" });
    expect(response.status).toBe(403);
  });

  it("is on by default outside production", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("SIGNUP_ENABLED", "");
    expect((await post({ origin: "https://evil.test" })).status).toBe(403);
  });
});
