import { describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { TooManyRequestsError, UnauthorizedError } from "@/platform/errors";
import { createOrg } from "../../../tests/helpers";
import { LOGIN_MAX_ATTEMPTS, LOGIN_WINDOW_SECONDS, loginKey } from "./rate-limit";
import { login } from "./service";

const outcome = (promise: Promise<unknown>) =>
  promise.then(
    () => "ok",
    (error: unknown) =>
      error instanceof TooManyRequestsError ? "429" : error instanceof UnauthorizedError ? "401" : String(error),
  );
const wrong = (email: string, ip: string | null = null) =>
  outcome(login({ email, password: "wrong-password-1" }, { clientIp: ip }));
const attempts = async (n: number, email: string, ip: string | null = null) => {
  const results: string[] = [];
  for (let i = 0; i < n; i++) results.push(await wrong(email, ip));
  return results;
};

describe("login throttling", () => {
  it("allows five wrong attempts, then answers 429 with Retry-After, even for the right password", async () => {
    const org = await createOrg("Throttle");
    expect(await attempts(LOGIN_MAX_ATTEMPTS, org.email)).toEqual(Array(LOGIN_MAX_ATTEMPTS).fill("401"));
    const error = await login({ email: org.email, password: org.password }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TooManyRequestsError);
    expect(error).toMatchObject({ status: 429, code: "too_many_attempts" });
    const seconds = (error as TooManyRequestsError).retryAfterSeconds;
    expect(seconds).toBeGreaterThan(LOGIN_WINDOW_SECONDS - 60);
    expect(seconds).toBeLessThanOrEqual(LOGIN_WINDOW_SECONDS);
  });

  it("behaves the same for an email that is not registered as for one that is", async () => {
    const org = await createOrg("Same");
    const known = await attempts(LOGIN_MAX_ATTEMPTS + 2, org.email);
    const unknown = await attempts(LOGIN_MAX_ATTEMPTS + 2, "nobody-here@example.test");
    expect(unknown).toEqual(known);
    expect(known).toEqual([...Array(LOGIN_MAX_ATTEMPTS).fill("401"), "429", "429"]);
    const [a, b] = await Promise.all([
      login({ email: org.email, password: "x-wrong-password" }).catch((e: unknown) => e as TooManyRequestsError),
      login({ email: "nobody-here@example.test", password: "x-wrong-password" }).catch(
        (e: unknown) => e as TooManyRequestsError,
      ),
    ]);
    expect(a).toBeInstanceOf(TooManyRequestsError);
    expect(b).toBeInstanceOf(TooManyRequestsError);
    expect(
      Math.abs((a as TooManyRequestsError).retryAfterSeconds - (b as TooManyRequestsError).retryAfterSeconds),
    ).toBeLessThanOrEqual(2);
  });

  it("a successful login resets the count", async () => {
    const org = await createOrg("Reset");
    expect(await attempts(LOGIN_MAX_ATTEMPTS - 1, org.email)).toEqual(Array(LOGIN_MAX_ATTEMPTS - 1).fill("401"));
    expect(await outcome(login({ email: org.email, password: org.password }))).toBe("ok");
    expect(await db.loginAttempt.count()).toBe(0);
    expect(await attempts(LOGIN_MAX_ATTEMPTS, org.email)).toEqual(Array(LOGIN_MAX_ATTEMPTS).fill("401"));
  });

  it("counts per email and per address: others are not affected", async () => {
    const org = await createOrg("Keys");
    await attempts(LOGIN_MAX_ATTEMPTS + 1, org.email, "203.0.113.1");
    expect(await wrong(org.email, "203.0.113.1")).toBe("429");
    expect(await wrong(org.email, "203.0.113.2")).toBe("401"); // same email, another address
    expect(await wrong("someone-else@example.test", "203.0.113.1")).toBe("401"); // same address, another email
    expect(await outcome(login({ email: org.email, password: org.password }, { clientIp: "203.0.113.2" }))).toBe("ok");
  });

  it("starts a new window when the old one has ended, and does not extend a window by blocked attempts", async () => {
    const org = await createOrg("Window");
    await attempts(LOGIN_MAX_ATTEMPTS + 1, org.email);
    const key = loginKey(org.email, null);
    const before = await db.loginAttempt.findUniqueOrThrow({ where: { key } });
    await wrong(org.email);
    expect((await db.loginAttempt.findUniqueOrThrow({ where: { key } })).windowStartedAt).toEqual(
      before.windowStartedAt,
    );

    await db.loginAttempt.update({
      where: { key },
      data: { windowStartedAt: new Date(Date.now() - (LOGIN_WINDOW_SECONDS + 5) * 1000) },
    });
    expect(await wrong(org.email)).toBe("401");
    expect((await db.loginAttempt.findUniqueOrThrow({ where: { key } })).attempts).toBe(1);
  });

  it("bounds a burst of parallel guesses: only the allowed number reach the password check", async () => {
    const org = await createOrg("Burst");
    const results = await Promise.all(Array.from({ length: 25 }, () => wrong(org.email)));
    expect(results.filter((r) => r === "401")).toHaveLength(LOGIN_MAX_ATTEMPTS);
    expect(results.filter((r) => r === "429")).toHaveLength(25 - LOGIN_MAX_ATTEMPTS);
  });

  it("counts inactive accounts and invalid-but-well-formed attempts alike, and stores no email or address", async () => {
    const org = await createOrg("Inactive");
    await db.user.updateMany({ where: { email: org.email }, data: { isActive: false } });
    expect(await attempts(LOGIN_MAX_ATTEMPTS + 1, org.email, "198.51.100.9")).toEqual([
      ...Array(LOGIN_MAX_ATTEMPTS).fill("401"),
      "429",
    ]);
    const rows = await db.loginAttempt.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.key).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain(org.email);
    expect(JSON.stringify(rows)).not.toContain("198.51.100.9");
  });

  it("removes windows older than a day when an attempt passes by", async () => {
    const org = await createOrg("Purge");
    await db.loginAttempt.create({
      data: { key: "stale", attempts: 3, windowStartedAt: new Date(Date.now() - 2 * 24 * 3600 * 1000) },
    });
    await wrong(org.email);
    expect(await db.loginAttempt.findUnique({ where: { key: "stale" } })).toBeNull();
  });

  it("does not count a malformed request (it never reaches the password check)", async () => {
    await expect(login({ email: "not-an-email", password: "x" })).rejects.toMatchObject({ status: 400 });
    expect(await db.loginAttempt.count()).toBe(0);
  });
});
