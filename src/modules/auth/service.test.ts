import { describe, expect, it } from "vitest";
import { createOrg } from "../../../tests/helpers";
import { db } from "@/platform/db";
import { ConflictError, UnauthorizedError, ValidationError } from "@/platform/errors";
import { login, signUp } from "./service";
import { hashToken, resolveSession, deleteSession, SESSION_TTL_MS } from "./session";

const validInput = {
  organizationName: "Cold Chain Service",
  name: "Aigerim",
  email: "Aigerim@Example.com",
  password: "long-enough-password",
};

describe("signUp", () => {
  it("creates an organization and an admin user with a lowercase email", async () => {
    const result = await signUp(validInput);

    expect(result.user.role).toBe("admin");
    expect(result.user.email).toBe("aigerim@example.com");
    expect(result.auth.role).toBe("admin");

    const user = await db.user.findUniqueOrThrow({ where: { id: result.user.id } });
    expect(user.organizationId).toBe(result.auth.organizationId);
    expect(user.passwordHash).not.toContain(validInput.password);
    expect(await db.organization.count()).toBe(1);
  });

  it("rejects a duplicate email case-insensitively and leaves no orphan organization", async () => {
    await signUp(validInput);
    await expect(
      signUp({ ...validInput, organizationName: "Other", email: "AIGERIM@example.com" }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(await db.organization.count()).toBe(1);
  });

  it("returns per-field validation codes for bad input", async () => {
    const error = await signUp({ ...validInput, email: "nope", password: "short" }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).fields).toMatchObject({
      email: ["invalid_email"],
      password: ["password_too_short"],
    });
  });

  it("reports missing fields with the stable code \"required\"", async () => {
    const error = await signUp({}).catch((e: unknown) => e);
    expect((error as ValidationError).fields).toMatchObject({
      organizationName: ["required"],
      email: ["required"],
      password: ["required"],
    });
  });

  it("stores only the hash of the session token", async () => {
    const result = await signUp(validInput);
    const stored = await db.session.findMany();
    expect(stored).toHaveLength(1);
    expect(stored[0]?.id).toBe(hashToken(result.session.token));
    expect(stored[0]?.id).not.toBe(result.session.token);
  });
});

describe("login", () => {
  it("signs in with correct credentials, ignoring email case", async () => {
    const org = await createOrg("Acme");
    const result = await login({ email: org.email.toUpperCase(), password: org.password });
    expect(result.auth.userId).toBe(org.auth.userId);
    expect(result.auth.organizationId).toBe(org.auth.organizationId);
  });

  it("gives the same error for wrong password, unknown email and inactive user", async () => {
    const org = await createOrg("Acme");
    const wrongPassword = await login({ email: org.email, password: "wrong-password" }).catch(
      (e: unknown) => e,
    );
    const unknownEmail = await login({ email: "ghost@acme.test", password: "whatever-pass" }).catch(
      (e: unknown) => e,
    );
    await db.user.update({ where: { id: org.auth.userId }, data: { isActive: false } });
    const inactive = await login({ email: org.email, password: org.password }).catch(
      (e: unknown) => e,
    );

    for (const error of [wrongPassword, unknownEmail, inactive]) {
      expect(error).toBeInstanceOf(UnauthorizedError);
      expect((error as UnauthorizedError).code).toBe("invalid_credentials");
    }
  });
});

describe("sessions", () => {
  it("resolves a valid token to the user's organization and role", async () => {
    const org = await createOrg("Acme");
    const resolved = await resolveSession(org.session.token);
    expect(resolved?.auth).toEqual(org.auth);
  });

  it("returns null for missing, unknown and tampered tokens", async () => {
    const org = await createOrg("Acme");
    expect(await resolveSession(undefined)).toBeNull();
    expect(await resolveSession("")).toBeNull();
    expect(await resolveSession("not-a-token")).toBeNull();
    expect(await resolveSession(org.session.token + "x")).toBeNull();
  });

  it("rejects and deletes an expired session", async () => {
    const org = await createOrg("Acme");
    await db.session.update({
      where: { id: hashToken(org.session.token) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(await resolveSession(org.session.token)).toBeNull();
    expect(await db.session.count()).toBe(0);
  });

  it("stops resolving as soon as the user is deactivated", async () => {
    const org = await createOrg("Acme");
    await db.user.update({ where: { id: org.auth.userId }, data: { isActive: false } });
    expect(await resolveSession(org.session.token)).toBeNull();
  });

  it("uses the role currently stored in the database, not the one at login", async () => {
    const org = await createOrg("Acme");
    await db.user.update({ where: { id: org.auth.userId }, data: { role: "technician" } });
    const resolved = await resolveSession(org.session.token);
    expect(resolved?.auth.role).toBe("technician");
  });

  it("extends a session that is past half of its lifetime", async () => {
    const org = await createOrg("Acme");
    const nearEnd = new Date(Date.now() + SESSION_TTL_MS / 4);
    await db.session.update({
      where: { id: hashToken(org.session.token) },
      data: { expiresAt: nearEnd },
    });
    const resolved = await resolveSession(org.session.token);
    expect(resolved!.expiresAt.getTime()).toBeGreaterThan(Date.now() + SESSION_TTL_MS * 0.9);
  });

  it("does not extend a fresh session", async () => {
    const org = await createOrg("Acme");
    const before = await db.session.findUniqueOrThrow({ where: { id: hashToken(org.session.token) } });
    await resolveSession(org.session.token);
    const after = await db.session.findUniqueOrThrow({ where: { id: hashToken(org.session.token) } });
    expect(after.expiresAt.getTime()).toBe(before.expiresAt.getTime());
  });

  it("logout deletes only that session", async () => {
    const org = await createOrg("Acme");
    const second = await login({ email: org.email, password: org.password });
    await deleteSession(org.session.token);
    expect(await resolveSession(org.session.token)).toBeNull();
    expect(await resolveSession(second.session.token)).not.toBeNull();
  });
});

describe("tenant isolation", () => {
  it("binds each session to its own organization", async () => {
    const a = await createOrg("Alpha");
    const b = await createOrg("Beta");
    expect(a.auth.organizationId).not.toBe(b.auth.organizationId);

    const resolvedA = await resolveSession(a.session.token);
    const resolvedB = await resolveSession(b.session.token);
    expect(resolvedA?.auth.organizationId).toBe(a.auth.organizationId);
    expect(resolvedB?.auth.organizationId).toBe(b.auth.organizationId);
  });

  it("refuses a session whose user no longer belongs to the session's organization", async () => {
    const a = await createOrg("Alpha");
    const b = await createOrg("Beta");
    // Corrupt state on purpose: A's session now claims B's organization.
    await db.session.update({
      where: { id: hashToken(a.session.token) },
      data: { organizationId: b.auth.organizationId },
    });
    expect(await resolveSession(a.session.token)).toBeNull();
  });
});
