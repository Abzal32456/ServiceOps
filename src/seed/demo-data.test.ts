import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { login } from "@/modules/auth";
import { createPasswordSource, DEMO_ORGANIZATIONS, seedDemoData } from "./demo-data";

describe("createPasswordSource", () => {
  it("generates a distinct 16-character password per user and keeps it stable within a run", () => {
    const source = createPasswordSource(undefined);
    const a = source.passwordFor("a@x.test");
    const b = source.passwordFor("b@x.test");
    expect(source.generated).toBe(true);
    expect(a).toHaveLength(16);
    expect(a).not.toBe(b);
    expect(source.passwordFor("a@x.test")).toBe(a);
  });

  it("generates different passwords on every run", () => {
    expect(createPasswordSource(undefined).passwordFor("a@x.test")).not.toBe(
      createPasswordSource(undefined).passwordFor("a@x.test"),
    );
  });

  it("uses the shared password from the environment for every user", () => {
    const shared = randomBytes(12).toString("base64url");
    const source = createPasswordSource(shared);
    expect(source.generated).toBe(false);
    expect(source.passwordFor("a@x.test")).toBe(shared);
    expect(source.passwordFor("b@x.test")).toBe(shared);
  });

  it("treats an empty SEED_PASSWORD as unset and rejects a too-short one", () => {
    expect(createPasswordSource("").generated).toBe(true);
    expect(() => createPasswordSource("short")).toThrow(/at least 12/);
  });
});

describe("seedDemoData", () => {
  it("creates two organizations, each with an admin, a dispatcher and two technicians", async () => {
    const report = await seedDemoData(db, createPasswordSource(undefined));

    expect(report).toHaveLength(8);
    expect(report.every((row) => row.status === "created")).toBe(true);
    expect(await db.organization.count()).toBe(2);

    for (const spec of DEMO_ORGANIZATIONS) {
      const users = await db.user.findMany({
        where: { organization: { name: spec.name } },
        orderBy: { role: "asc" },
      });
      expect(users.map((u) => u.role)).toEqual(["admin", "dispatcher", "technician", "technician"]);
      expect(new Set(users.map((u) => u.organizationId)).size).toBe(1);
    }
  });

  it("generated passwords let every seeded user log in, and only hashes are stored", async () => {
    const report = await seedDemoData(db, createPasswordSource(undefined));
    for (const row of report) {
      expect(row.password).toBeTruthy();
      const result = await login({ email: row.email, password: row.password! });
      expect(result.auth.role).toBe(row.role);
      const stored = await db.user.findUniqueOrThrow({ where: { email: row.email } });
      expect(stored.passwordHash).not.toContain(row.password!);
    }
  });

  it("uses SEED_PASSWORD when given and does not report it", async () => {
    const shared = randomBytes(12).toString("base64url");
    const report = await seedDemoData(db, createPasswordSource(shared));
    expect(report.every((row) => row.password === undefined)).toBe(true);
    const result = await login({ email: DEMO_ORGANIZATIONS[0]!.users[0]!.email, password: shared });
    expect(result.auth.role).toBe("admin");
  });

  it("is idempotent: a second run creates nothing and leaves passwords untouched", async () => {
    const first = await seedDemoData(db, createPasswordSource(undefined));
    const hashesBefore = await db.user.findMany({ select: { email: true, passwordHash: true } });

    const second = await seedDemoData(db, createPasswordSource(undefined));

    expect(second.every((row) => row.status === "exists" && row.password === undefined)).toBe(true);
    expect(await db.organization.count()).toBe(2);
    expect(await db.user.count()).toBe(8);
    expect(await db.user.findMany({ select: { email: true, passwordHash: true } })).toEqual(hashesBefore);
    // The old generated password still works: the second run did not rotate it.
    const row = first[0]!;
    await expect(login({ email: row.email, password: row.password! })).resolves.toBeTruthy();
  });

  it("completes a partially seeded organization instead of duplicating it", async () => {
    const spec = DEMO_ORGANIZATIONS[0]!;
    await seedDemoData(db, createPasswordSource(undefined), [{ ...spec, users: [spec.users[0]!] }]);
    const report = await seedDemoData(db, createPasswordSource(undefined), [spec]);

    expect(report.map((r) => r.status)).toEqual(["exists", "created", "created", "created"]);
    expect(await db.organization.count()).toBe(1);
    expect(await db.user.count()).toBe(4);
  });

  it("adds the second technician to an already seeded organization without touching existing users", async () => {
    // A database seeded before the second technician existed: admin, dispatcher and one technician.
    const old = DEMO_ORGANIZATIONS.map((spec) => ({ ...spec, users: spec.users.slice(0, 3) }));
    await seedDemoData(db, createPasswordSource(undefined), old);
    const hashesBefore = await db.user.findMany({
      where: { email: { not: { contains: "technician2" } } },
      select: { email: true, passwordHash: true },
    });

    const report = await seedDemoData(db, createPasswordSource(undefined));

    expect(report.filter((r) => r.status === "created").map((r) => r.email)).toEqual([
      "technician2@sever-klimat.test",
      "technician2@altyn-holod.test",
    ]);
    expect(await db.organization.count()).toBe(2);
    expect(
      await db.user.findMany({
        where: { email: { not: { contains: "technician2" } } },
        select: { email: true, passwordHash: true },
      }),
    ).toEqual(hashesBefore);
    for (const spec of DEMO_ORGANIZATIONS) {
      const technicians = await db.user.findMany({ where: { organization: { name: spec.name }, role: "technician" } });
      expect(technicians).toHaveLength(2);
      expect(new Set(technicians.map((u) => u.organizationId)).size).toBe(1);
    }
  });

  it("creates the two checklist templates in every organization, once, and leaves an edited one alone", async () => {
    await seedDemoData(db, createPasswordSource(undefined));
    const names = ["Диагностика кондиционера", "Плановое ТО холодильной установки"];
    for (const spec of DEMO_ORGANIZATIONS) {
      const templates = await db.checklistTemplate.findMany({
        where: { organization: { name: spec.name } },
        orderBy: { name: "asc" },
      });
      expect(templates.map((t) => t.name)).toEqual(names);
      expect(templates.every((t) => t.archivedAt === null)).toBe(true);
      // Invented numbers (verify via interviews): the planned maintenance asks for two photos, diagnostics for one.
      expect(templates.map((t) => t.minPhotos)).toEqual([1, 2]);
    }
    expect(await db.checklistTemplate.count()).toBe(4);

    // A second run neither duplicates nor overwrites what was changed in the meantime.
    await db.checklistTemplate.updateMany({ where: { name: names[0]! }, data: { items: [] } });
    await seedDemoData(db, createPasswordSource(undefined));
    expect(await db.checklistTemplate.count()).toBe(4);
    expect(await db.checklistTemplate.count({ where: { name: names[0]!, items: { equals: [] } } })).toBe(2);
  });

  it("refuses a template that does not satisfy the schema (duplicate item ids)", async () => {
    const spec = DEMO_ORGANIZATIONS[0]!;
    const item = { id: "a", label: "Пункт", type: "check" as const, required: true };
    const broken = { ...spec, templates: [{ name: "Сломанный шаблон", items: [item, item] }] };
    await expect(seedDemoData(db, createPasswordSource(undefined), [broken])).rejects.toThrow();
    expect(await db.checklistTemplate.count()).toBe(0);
  });

  it("refuses to attach an existing email to a different organization", async () => {
    const [a, b] = DEMO_ORGANIZATIONS as [(typeof DEMO_ORGANIZATIONS)[number], (typeof DEMO_ORGANIZATIONS)[number]];
    await seedDemoData(db, createPasswordSource(undefined), [a]);
    const conflicting = { name: b.name, users: [b.users[0]!, a.users[1]!] };
    await expect(seedDemoData(db, createPasswordSource(undefined), [conflicting])).rejects.toThrow(
      /different organization/,
    );
  });
});
