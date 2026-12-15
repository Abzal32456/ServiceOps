import { describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { ConflictError, UnauthorizedError, ValidationError } from "@/platform/errors";
import { createOrg } from "../../../tests/helpers";
import { bootstrapAdmin, login } from "./service";

const input = {
  organizationName: "Север Климат",
  name: "Айгерим",
  email: "Boss@Example.test",
  password: "a-long-enough-password",
};

describe("bootstrapAdmin", () => {
  it("creates the organization and an admin who can log in, without creating a session", async () => {
    const created = await bootstrapAdmin(input);
    expect(created.email).toBe("boss@example.test"); // normalized like sign-up
    const user = await db.user.findUniqueOrThrow({ where: { id: created.userId } });
    expect(user).toMatchObject({ role: "admin", organizationId: created.organizationId, isActive: true });
    expect(await db.session.count()).toBe(0);
    const result = await login({ email: "boss@example.test", password: input.password });
    expect(result.auth).toMatchObject({ role: "admin", organizationId: created.organizationId });
  });

  it("validates like sign-up: a short password or a bad email is refused and nothing is written", async () => {
    await expect(bootstrapAdmin({ ...input, password: "short" })).rejects.toBeInstanceOf(ValidationError);
    await expect(bootstrapAdmin({ ...input, email: "not-an-email" })).rejects.toBeInstanceOf(ValidationError);
    expect(await db.organization.count()).toBe(0);
  });

  it("refuses when any user exists (the first admin only), unless additional accounts are allowed explicitly", async () => {
    await createOrg("Existing");
    const error = await bootstrapAdmin(input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).toMatchObject({ code: "already_bootstrapped" });
    expect(await db.organization.count()).toBe(1);
    await expect(bootstrapAdmin(input, { allowAdditional: true })).resolves.toBeDefined();
    expect(await db.organization.count()).toBe(2);
  });

  it("reports an email that is already taken and rolls the organization back", async () => {
    await bootstrapAdmin(input);
    const error = await bootstrapAdmin({ ...input, organizationName: "Другая" }, { allowAdditional: true }).catch(
      (e: unknown) => e,
    );
    expect(error).toMatchObject({ code: "email_taken" });
    expect(await db.organization.count()).toBe(1);
  });

  it("does not let the wrong password in", async () => {
    await bootstrapAdmin(input);
    await expect(login({ email: "boss@example.test", password: "another-password-1" })).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });
});
