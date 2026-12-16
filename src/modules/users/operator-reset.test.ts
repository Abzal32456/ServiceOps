import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/platform/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { login } from "@/modules/auth";
import { createOrg, seedDemoWorld } from "../../../tests/helpers";
import { createUser, deactivateUser, resetPasswordByOperator } from "./service";

afterEach(() => vi.unstubAllEnvs());

let alpha: Awaited<ReturnType<typeof createOrg>>;
let beta: Awaited<ReturnType<typeof createOrg>>;
let alphaName: string;
let betaName: string;

beforeEach(async () => {
  alpha = await createOrg("Alpha");
  beta = await createOrg("Beta");
  const names = await db.organization.findMany({ select: { id: true, name: true } });
  alphaName = names.find((o) => o.id === alpha.auth.organizationId)!.name;
  betaName = names.find((o) => o.id === beta.auth.organizationId)!.name;
});

const audit = (entityId: string) => db.auditLog.findMany({ where: { entityId }, orderBy: { createdAt: "asc" } });

describe("resetPasswordByOperator", () => {
  it("sets a temporary password for an existing active user, forces its change and signs the user out everywhere", async () => {
    await login({ email: alpha.email, password: alpha.password });
    await login({ email: alpha.email, password: alpha.password });
    expect(await db.session.count({ where: { userId: alpha.user.id } })).toBeGreaterThan(1);

    const { user, temporaryPassword } = await resetPasswordByOperator({ email: alpha.email, organization: alphaName });

    expect(user).toMatchObject({ id: alpha.user.id, email: alpha.email, isActive: true, mustChangePassword: true });
    expect(temporaryPassword).toHaveLength(14);
    expect(await db.session.count({ where: { userId: alpha.user.id } })).toBe(0);
    await expect(login({ email: alpha.email, password: alpha.password })).rejects.toMatchObject({ status: 401 });
    const next = await login({ email: alpha.email, password: temporaryPassword });
    expect(next.auth.mustChangePassword).toBe(true);
  });

  it("writes an audit record with no actor and no password, in the organization of the user", async () => {
    const { temporaryPassword } = await resetPasswordByOperator({ email: alpha.email, organization: alphaName });
    const entries = (await audit(alpha.user.id)).filter((e) => e.action === "password_reset");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      organizationId: alpha.auth.organizationId,
      actorUserId: null,
      entityType: "user",
      before: { mustChange: false },
      after: { mustChange: true, via: "operator_command" },
    });
    const everything = JSON.stringify(await db.auditLog.findMany());
    expect(everything).not.toContain(temporaryPassword);
    expect(everything).not.toMatch(/scrypt|\$argon|hash/i);
  });

  it("takes the e-mail case-insensitively and the exact organization name; another organization's name finds nobody", async () => {
    await expect(
      resetPasswordByOperator({ email: alpha.email.toUpperCase(), organization: alphaName }),
    ).resolves.toBeDefined();
    await expect(resetPasswordByOperator({ email: alpha.email, organization: betaName })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(
      resetPasswordByOperator({ email: alpha.email, organization: alphaName.toUpperCase() }),
    ).rejects.toMatchObject({ status: 404, code: "user_not_found" });
    // Nobody else was touched.
    expect((await db.user.findUniqueOrThrow({ where: { id: beta.user.id } })).mustChangePassword).toBe(false);
  });

  it("refuses an unknown e-mail, and missing or malformed parameters, without changing anything", async () => {
    await expect(
      resetPasswordByOperator({ email: "nobody@alpha.test", organization: alphaName }),
    ).rejects.toMatchObject({
      code: "user_not_found",
    });
    for (const input of [
      {},
      { email: alpha.email },
      { organization: alphaName },
      { email: "not an email", organization: alphaName },
      { email: alpha.email, organization: "  " },
    ]) {
      await expect(resetPasswordByOperator(input)).rejects.toBeInstanceOf(ValidationError);
    }
    expect(await db.auditLog.count({ where: { action: "password_reset" } })).toBe(0);
    await expect(login({ email: alpha.email, password: alpha.password })).resolves.toBeDefined();
  });

  it("refuses an inactive user", async () => {
    const other = await createUser(alpha.auth, { email: "gone@alpha.test", name: "Ушёл", role: "dispatcher" });
    await deactivateUser(alpha.auth, other.user.id);
    const error = await resetPasswordByOperator({ email: "gone@alpha.test", organization: alphaName }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).toMatchObject({ status: 409, code: "user_inactive" });
    expect(await db.auditLog.count({ where: { action: "password_reset" } })).toBe(0);
  });

  it("works on the only admin of an organization (that is what it is for) and leaves other organizations alone", async () => {
    const { temporaryPassword } = await resetPasswordByOperator({ email: alpha.email, organization: alphaName });
    expect(temporaryPassword).toBeTruthy();
    await expect(login({ email: beta.email, password: beta.password })).resolves.toBeDefined();
    expect(
      await db.auditLog.count({ where: { organizationId: beta.auth.organizationId, action: "password_reset" } }),
    ).toBe(0);
  });

  it("refuses for a demo organization and wherever DEMO_MODE is on, changing nothing", async () => {
    const world = await seedDemoWorld();
    const demoEmail = world.email(world.orgA, "admin");
    const demoOrg = await db.organization.findFirstOrThrow({ where: { users: { some: { email: demoEmail } } } });
    const before = (await db.user.findUniqueOrThrow({ where: { email: demoEmail } })).passwordHash;
    await expect(resetPasswordByOperator({ email: demoEmail, organization: demoOrg.name })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect((await db.user.findUniqueOrThrow({ where: { email: demoEmail } })).passwordHash).toBe(before);

    vi.stubEnv("DEMO_MODE", "true");
    await expect(resetPasswordByOperator({ email: alpha.email, organization: alphaName })).rejects.toMatchObject({
      status: 403,
      code: "demo_restricted",
    });
    expect(await db.auditLog.count({ where: { action: "password_reset" } })).toBe(0);
  });
});
