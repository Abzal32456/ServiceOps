import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUser } from "@/modules/users";
import type { AuthContext } from "@/platform/auth-context";
import { createOrg } from "./helpers";
import { type DevServer, startDevServer } from "./dev-server";

// A real server: a user who signed in with a temporary password can reach nothing but the password change - not an API
// route, not another page - until they have chosen their own password. Then everything opens, and the old password is dead.
// One server for the whole file: a second `next dev` on the same build directory right after killing the first can fail
// to start in CI (the worker processes of the first one outlive it and keep the directory locked).
let server: DevServer;
beforeAll(async () => {
  server = await startDevServer(".next-test-forced", {});
}, 240_000);
afterAll(() => server?.stop());

/** An API route that needs a session; what the technician may do there is irrelevant, the error code is what we read. */
async function probe(base: string, cookie: string) {
  const response = await fetch(`${base}/api/customers`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base, cookie },
    body: "{}",
  });
  const body = (await response.json()) as { error?: { code?: string } };
  return { status: response.status, code: body.error?.code };
}

async function login(base: string, email: string, password: string) {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({ email, password }),
  });
  return { response, cookie: (response.headers.getSetCookie() ?? []).map((c) => c.split(";")[0]).join("; ") };
}

describe("forced password change", () => {
  it("closes everything but the change page until the temporary password is replaced", async () => {
    const org = await createOrg("Forced");
    const admin: AuthContext = { userId: org.user.id, organizationId: org.auth.organizationId, role: "admin" };
    const { temporaryPassword } = await createUser(admin, {
      email: "tech@forced.test",
      name: "Техник Временный",
      role: "technician",
    });
    const temporary = temporaryPassword;
    const base = server.base;

    const first = await login(base, "tech@forced.test", temporary);
    expect(first.response.status).toBe(200);

    // An API route that needs a session: 403 with its own code, not a 401 (the session is fine).
    expect(await probe(base, first.cookie)).toEqual({ status: 403, code: "password_change_required" });
    // A page: sent to the change page, never rendered.
    const page = await fetch(`${base}/customers`, { headers: { cookie: first.cookie }, redirect: "manual" });
    expect(page.status).toBeGreaterThanOrEqual(300);
    expect(page.status).toBeLessThan(400);
    expect(page.headers.get("location") ?? "").toContain("/account");
    // The change page itself opens.
    const account = await fetch(`${base}/account`, { headers: { cookie: first.cookie } });
    expect(account.status).toBe(200);

    // A wrong current password and an unchanged one are refused; the flag stays.
    const attempt = (currentPassword: string, newPassword: string) =>
      fetch(`${base}/api/account/password`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: base, cookie: first.cookie },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
    expect((await attempt("not the password", "brand new password 1")).status).toBe(400);
    expect((await attempt(temporary, temporary)).status).toBe(400);
    expect((await probe(base, first.cookie)).code).toBe("password_change_required");

    expect((await attempt(temporary, "brand new password 1")).status).toBe(200);

    // The same session is now a normal one ...
    expect((await probe(base, first.cookie)).code).toBe("forbidden"); // a technician may not create customers: the normal answer
    const open = await fetch(`${base}/customers`, { headers: { cookie: first.cookie }, redirect: "manual" });
    expect(open.status).toBe(200);
    // ... the temporary password is dead, the new one signs in without the flag.
    expect((await login(base, "tech@forced.test", temporary)).response.status).toBe(401);
    const second = await login(base, "tech@forced.test", "brand new password 1");
    expect(second.response.status).toBe(200);
    expect((await probe(base, second.cookie)).code).toBe("forbidden");
  }, 240_000);

  it("throttles guesses of the current password with a 429 and Retry-After", async () => {
    const org = await createOrg("Guess");
    const admin: AuthContext = { userId: org.user.id, organizationId: org.auth.organizationId, role: "admin" };
    const { temporaryPassword } = await createUser(admin, {
      email: "tech@guess.test",
      name: "Техник Угадай",
      role: "technician",
    });
    const base = server.base;
    const { cookie } = await login(base, "tech@guess.test", temporaryPassword);
    const attempt = (currentPassword: string) =>
      fetch(`${base}/api/account/password`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: base, cookie },
        body: JSON.stringify({ currentPassword, newPassword: "brand new password 1" }),
      });
    for (let i = 0; i < 5; i++) expect((await attempt("not the password")).status).toBe(400);
    const blocked = await attempt(temporaryPassword);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await blocked.json()).toMatchObject({ error: { code: "too_many_attempts" } });
  }, 240_000);
});
