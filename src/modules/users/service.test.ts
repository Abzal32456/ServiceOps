import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { ForbiddenError, NotFoundError } from "@/platform/errors";
import { contextFor, seedDemoWorld } from "../../../tests/helpers";
import { getUser, listUsers } from "./service";

let world: Awaited<ReturnType<typeof seedDemoWorld>>;

beforeEach(async () => {
  world = await seedDemoWorld();
});

const emailsOf = (spec: { users: { email: string }[] }) => spec.users.map((u) => u.email).sort();

describe("listUsers: tenant isolation", () => {
  it("shows an admin only the users of their own organization", async () => {
    const adminA = await contextFor(world.email(world.orgA, "admin"));
    const adminB = await contextFor(world.email(world.orgB, "admin"));

    const seenByA = await listUsers(adminA);
    const seenByB = await listUsers(adminB);

    expect(seenByA.map((u) => u.email).sort()).toEqual(emailsOf(world.orgA));
    expect(seenByB.map((u) => u.email).sort()).toEqual(emailsOf(world.orgB));
    // Nothing from org B is visible from org A, and vice versa.
    for (const email of emailsOf(world.orgB)) {
      expect(seenByA.map((u) => u.email)).not.toContain(email);
    }
    for (const email of emailsOf(world.orgA)) {
      expect(seenByB.map((u) => u.email)).not.toContain(email);
    }
  });

  it("never exposes the password hash", async () => {
    const adminA = await contextFor(world.email(world.orgA, "admin"));
    for (const user of await listUsers(adminA)) {
      expect(Object.keys(user).sort()).toEqual(["createdAt", "email", "id", "isActive", "name", "role"]);
    }
  });

  it("includes users that exist only after the caller's organization grows, but still not the other's", async () => {
    const adminA = await contextFor(world.email(world.orgA, "admin"));
    const orgA = await db.user.findUniqueOrThrow({ where: { email: world.email(world.orgA, "admin") } });
    await db.user.create({
      data: {
        organizationId: orgA.organizationId,
        email: "extra@sever-klimat.test",
        name: "Extra",
        role: "technician",
        passwordHash: "x",
      },
    });
    const seen = (await listUsers(adminA)).map((u) => u.email);
    expect(seen).toContain("extra@sever-klimat.test");
    expect(seen).toHaveLength(4);
  });
});

describe("getUser: tenant isolation", () => {
  it("returns a user of the caller's organization", async () => {
    const adminA = await contextFor(world.email(world.orgA, "admin"));
    const technicianA = await db.user.findUniqueOrThrow({ where: { email: world.email(world.orgA, "technician") } });
    const user = await getUser(adminA, technicianA.id);
    expect(user.email).toBe(technicianA.email);
    expect(user.role).toBe("technician");
  });

  it("answers 404 for a user of another organization, same as for a missing id", async () => {
    const adminA = await contextFor(world.email(world.orgA, "admin"));
    const userB = await db.user.findUniqueOrThrow({ where: { email: world.email(world.orgB, "technician") } });

    await expect(getUser(adminA, userB.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getUser(adminA, "019a0000-0000-7000-8000-000000000000")).rejects.toBeInstanceOf(NotFoundError);
    await expect(getUser(adminA, "not-a-uuid")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("users: permissions", () => {
  it("forbids dispatchers and technicians from listing or reading users", async () => {
    const technicianA = await db.user.findUniqueOrThrow({ where: { email: world.email(world.orgA, "technician") } });
    for (const role of ["dispatcher", "technician"] as const) {
      const ctx = await contextFor(world.email(world.orgA, role));
      await expect(listUsers(ctx)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(getUser(ctx, technicianA.id)).rejects.toBeInstanceOf(ForbiddenError);
    }
  });
});
