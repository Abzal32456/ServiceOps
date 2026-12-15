import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/auth/login/route";
import { createOrg } from "./helpers";

const post = (email: string, headers: Record<string, string> = {}) =>
  POST(
    new Request("https://app.test/api/auth/login", {
      method: "POST",
      headers: { host: "app.test", origin: "https://app.test", "content-type": "application/json", ...headers },
      body: JSON.stringify({ email, password: "wrong-password-1" }),
    }),
    undefined,
  );
const statuses = async (n: number, email: string, headers: (i: number) => Record<string, string>) => {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push((await post(email, headers(i))).status);
  return out;
};

afterEach(() => vi.unstubAllEnvs());

describe("POST /api/auth/login throttling over HTTP", () => {
  it("answers 429 with a Retry-After header and the same body for known and unknown emails", async () => {
    const org = await createOrg("Http");
    const known = await statuses(6, org.email, () => ({}));
    const unknown = await statuses(6, "ghost@example.test", () => ({}));
    expect(known).toEqual([401, 401, 401, 401, 401, 429]);
    expect(unknown).toEqual(known);
    const a = await post(org.email);
    const b = await post("ghost@example.test");
    expect(a.status).toBe(429);
    expect(Number(a.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(Number(a.headers.get("retry-after"))).toBeLessThanOrEqual(900);
    expect(await a.json()).toEqual(await b.json());
  });

  it("ignores X-Forwarded-For unless TRUST_PROXY=true: rotating the header does not buy new attempts", async () => {
    const org = await createOrg("Spoof");
    const result = await statuses(7, org.email, (i) => ({ "x-forwarded-for": `198.51.100.${i}` }));
    expect(result).toEqual([401, 401, 401, 401, 401, 429, 429]);
  });

  it("with TRUST_PROXY=true the address the proxy appended (the last entry) separates clients, a forged first entry does not", async () => {
    vi.stubEnv("TRUST_PROXY", "true");
    const org = await createOrg("Trusted");
    // One real client (last entry fixed) that forges a different first entry each time: still blocked after five.
    const forged = await statuses(7, org.email, (i) => ({ "x-forwarded-for": `10.0.0.${i}, 203.0.113.50` }));
    expect(forged).toEqual([401, 401, 401, 401, 401, 429, 429]);
    // Another real client is not affected.
    expect((await post(org.email, { "x-forwarded-for": "203.0.113.51" })).status).toBe(401);
  });

  it("with CLIENT_IP_HEADER=fly-client-ip (Fly.io) the address in that header is the key and X-Forwarded-For is ignored", async () => {
    vi.stubEnv("TRUST_PROXY", "true");
    vi.stubEnv("CLIENT_IP_HEADER", "fly-client-ip");
    const org = await createOrg("Fly");
    // Fly puts its own address at the end of X-Forwarded-For for every client: it must not separate or merge anyone.
    const fromOne = await statuses(7, org.email, (i) => ({
      "fly-client-ip": "203.0.113.60",
      "x-forwarded-for": `10.0.0.${i}, 66.241.124.5`,
    }));
    expect(fromOne).toEqual([401, 401, 401, 401, 401, 429, 429]);
    // Another client of the same user name (other Fly-Client-IP, same X-Forwarded-For tail) is not blocked ...
    expect((await post(org.email, { "fly-client-ip": "203.0.113.61", "x-forwarded-for": "66.241.124.5" })).status).toBe(
      401,
    );
    // ... and the first client is still blocked for any other e-mail only if it uses that e-mail: a different one is fine.
    expect((await post("someone-else@example.test", { "fly-client-ip": "203.0.113.60" })).status).toBe(401);
  });
});
