import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { login } from "@/modules/auth";

const run = promisify(execFile);

/** Runs a TypeScript ops script the way `pnpm <script>` does, with an explicit environment, and returns its outcome. */
async function script(file: string, env: Record<string, string>, args: string[] = []) {
  const clean: Record<string, string> = {};
  for (const key of [
    "PATH",
    "SystemRoot",
    "TEMP",
    "TMP",
    "APPDATA",
    "LOCALAPPDATA",
    "USERPROFILE",
    "HOME",
    "DATABASE_URL",
  ]) {
    const value = process.env[key];
    if (value !== undefined) clean[key] = value;
  }
  try {
    const { stdout, stderr } = await run(process.execPath, ["node_modules/tsx/dist/cli.mjs", file, ...args], {
      env: { ...clean, ...env } as NodeJS.ProcessEnv,
      timeout: 60_000,
    });
    return { code: 0, out: stdout + stderr };
  } catch (error) {
    const e = error as { code?: number; stdout?: string; stderr?: string };
    return { code: e.code ?? 1, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}

describe("db:seed and db:seed:demo", () => {
  it("db:seed still refuses in production and writes nothing", async () => {
    const result = await script("prisma/seed.ts", { NODE_ENV: "production" });
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/Refusing to seed demo data/);
    expect(await db.organization.count()).toBe(0);
  }, 90_000);

  it("db:seed:demo refuses without the confirmation flag", async () => {
    const result = await script("prisma/seed-demo.ts", { SEED_PASSWORD: "a-long-demo-password" });
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/without --i-understand-this-creates-demo-accounts/);
    expect(await db.organization.count()).toBe(0);
  }, 90_000);

  it("db:seed:demo refuses without SEED_PASSWORD (it never generates or prints passwords)", async () => {
    const result = await script("prisma/seed-demo.ts", {}, ["--i-understand-this-creates-demo-accounts"]);
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/SEED_PASSWORD is required/);
    expect(await db.organization.count()).toBe(0);
  }, 90_000);

  it("db:seed:demo works in production with the flag and a password, and does not print the password", async () => {
    const password = "a-long-demo-password";
    // The demo world writes photos: into a throw-away directory, never into the developer's data/uploads.
    const storage = await mkdtemp(path.join(os.tmpdir(), "serviceops-seed-"));
    try {
      const result = await script(
        "prisma/seed-demo.ts",
        { NODE_ENV: "production", SEED_PASSWORD: password, APP_URL: "https://demo.example.test", STORAGE_DIR: storage },
        ["--i-understand-this-creates-demo-accounts"],
      );
      expect(result.code, result.out).toBe(0);
      expect(result.out).not.toContain(password);
      expect(result.out).toMatch(/20 work orders/);
      expect(await db.organization.count()).toBe(2);
      expect(await db.workOrder.count()).toBe(22);
      await expect(login({ email: "admin@sever-klimat.test", password })).resolves.toBeDefined();
    } finally {
      await rm(storage, { recursive: true, force: true });
    }
  }, 120_000);

  it("db:seed:demo refuses without APP_URL before creating anything (the demo world holds report links)", async () => {
    // An empty value, not an absent one: the script loads a .env file if there is one, but never overrides a variable that is set.
    const result = await script("prisma/seed-demo.ts", { SEED_PASSWORD: "a-long-demo-password", APP_URL: "" }, [
      "--i-understand-this-creates-demo-accounts",
    ]);
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/APP_URL is required/);
    expect(await db.organization.count()).toBe(0);
  }, 90_000);
});

describe("bootstrap:admin", () => {
  const env = { BOOTSTRAP_ORGANIZATION: "Север Климат", BOOTSTRAP_ADMIN_EMAIL: "boss@example.test" };

  it("creates the first admin with a generated password that is printed once, and then refuses a second run", async () => {
    const first = await script("prisma/bootstrap-admin.ts", { ...env, NODE_ENV: "production" });
    expect(first.code, first.out).toBe(0);
    const password = /only now[^:]*: (\S+)/.exec(first.out)?.[1];
    expect(password).toBeDefined();
    await expect(login({ email: "boss@example.test", password: password! })).resolves.toBeDefined();

    const second = await script("prisma/bootstrap-admin.ts", { ...env, NODE_ENV: "production" });
    expect(second.code).toBe(1);
    expect(second.out).toMatch(/already_bootstrapped/);
    expect(await db.user.count()).toBe(1);
  }, 120_000);

  it("takes the password from the environment and does not print it", async () => {
    const password = "chosen-by-the-operator";
    const result = await script("prisma/bootstrap-admin.ts", { ...env, BOOTSTRAP_ADMIN_PASSWORD: password });
    expect(result.code, result.out).toBe(0);
    expect(result.out).not.toContain(password);
    await expect(login({ email: "boss@example.test", password })).resolves.toBeDefined();
  }, 90_000);

  it("needs an organization name and an email", async () => {
    const result = await script("prisma/bootstrap-admin.ts", {});
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/BOOTSTRAP_ORGANIZATION and BOOTSTRAP_ADMIN_EMAIL are required/);
  }, 90_000);
});

describe("admin:reset-password", () => {
  const boot = { BOOTSTRAP_ORGANIZATION: "Север Климат", BOOTSTRAP_ADMIN_EMAIL: "boss@example.test" };

  it("prints a new temporary password once, signs the user out and forces a change; refuses a wrong organization", async () => {
    const created = await script("prisma/bootstrap-admin.ts", {
      ...boot,
      BOOTSTRAP_ADMIN_PASSWORD: "the-old-password-1",
    });
    expect(created.code, created.out).toBe(0);
    await login({ email: "boss@example.test", password: "the-old-password-1" });

    const wrong = await script("prisma/admin-reset-password.ts", {
      RESET_EMAIL: "boss@example.test",
      RESET_ORGANIZATION: "Другая компания",
    });
    expect(wrong.code).toBe(1);
    expect(wrong.out).toMatch(/Not reset: user_not_found/);

    const result = await script("prisma/admin-reset-password.ts", {
      RESET_EMAIL: "boss@example.test",
      RESET_ORGANIZATION: "Север Климат",
    });
    expect(result.code, result.out).toBe(0);
    const password = result.out.trim().split(/\r?\n/).at(-1)!.trim();
    expect(password).toHaveLength(14);
    expect(result.out.split(password)).toHaveLength(2); // printed exactly once
    await expect(login({ email: "boss@example.test", password: "the-old-password-1" })).rejects.toMatchObject({
      status: 401,
    });
    const next = await login({ email: "boss@example.test", password });
    expect(next.auth.mustChangePassword).toBe(true);
    expect(await db.auditLog.count({ where: { action: "password_reset", actorUserId: null } })).toBe(1);
  }, 120_000);

  it("needs both parameters and refuses where DEMO_MODE is on", async () => {
    const missing = await script("prisma/admin-reset-password.ts", {});
    expect(missing.code).toBe(1);
    expect(missing.out).toMatch(/Not reset: validation_failed|Not reset: invalid/i);
    await script("prisma/bootstrap-admin.ts", { ...boot, BOOTSTRAP_ADMIN_PASSWORD: "the-old-password-1" });
    const demo = await script("prisma/admin-reset-password.ts", {
      RESET_EMAIL: "boss@example.test",
      RESET_ORGANIZATION: "Север Климат",
      DEMO_MODE: "true",
      DEMO_PASSWORD: "a-public-demo-password",
    });
    expect(demo.code).toBe(1);
    expect(demo.out).toMatch(/Not reset: demo_restricted/);
    await expect(login({ email: "boss@example.test", password: "the-old-password-1" })).resolves.toBeDefined();
  }, 120_000);
});

describe("leads:list and leads:delete", () => {
  it("lists the requests, deletes exactly one by id, and needs the id", async () => {
    const a = await db.lead.create({
      data: {
        name: "Первый Заявитель",
        company: "Компания А",
        phone: "+7 700 000 00 01",
        technicians: "1-5",
        comment: "строка\nвторая",
        src: "wa1",
      },
    });
    const old = await db.lead.create({
      data: {
        name: "Старый Заявитель",
        company: "Компания Б",
        phone: "+7 700 000 00 02",
        technicians: "6-20",
        createdAt: new Date(Date.now() - 400 * 24 * 60 * 60 * 1000),
      },
    });

    const listed = await script("prisma/leads-list.ts", {});
    expect(listed.code, listed.out).toBe(0);
    expect(listed.out).toMatch(/Requests: 2/);
    expect(listed.out).toContain("Первый Заявитель");
    expect(listed.out).toContain("строка вторая");
    expect(listed.out).toContain("src: wa1");
    const lines = listed.out.split(/\r?\n/);
    expect(lines.find((l) => l.includes(old.id))).toMatch(/older than 12 months/);
    expect(lines.find((l) => l.includes(a.id))).not.toMatch(/older than/);

    const missing = await script("prisma/leads-delete.ts", {});
    expect(missing.code).toBe(1);
    expect(missing.out).toMatch(/id of the request is required/);
    expect(await db.lead.count()).toBe(2);

    const unknown = await script("prisma/leads-delete.ts", {}, ["019a0000-0000-7000-8000-000000000000"]);
    expect(unknown.code).toBe(1);
    expect(unknown.out).toMatch(/Not deleted: not_found/);
    expect(await db.lead.count()).toBe(2);

    const deleted = await script("prisma/leads-delete.ts", {}, [old.id]);
    expect(deleted.code, deleted.out).toBe(0);
    expect((await db.lead.findMany()).map((l) => l.id)).toEqual([a.id]);
  }, 120_000);
});

describe("funnel", () => {
  it("prints visits, requests and conversion per day and label, and changes nothing", async () => {
    await db.landingVisit.createMany({
      data: [
        { day: new Date("2027-01-10"), src: "wa1", count: 40 },
        { day: new Date("2027-01-10"), src: "", count: 10 },
      ],
    });
    await db.lead.create({
      data: {
        name: "Заявитель",
        company: "Компания",
        phone: "+7 700 000 00 03",
        technicians: "1-5",
        src: "wa1",
        createdAt: new Date("2027-01-10T08:00:00Z"),
      },
    });
    const before = [await db.lead.count(), await db.landingVisit.count()];

    const result = await script("prisma/funnel.ts", {});
    expect(result.code, result.out).toBe(0);
    expect(result.out).toMatch(/2027-01-10\s+wa1\s+40\s+1\s+2\.5%/);
    expect(result.out).toMatch(/2027-01-10\s+\(none\)\s+10\s+0\s+0\.0%/);
    expect(result.out).toMatch(/total\s+50\s+1\s+2\.0%/);
    expect([await db.lead.count(), await db.landingVisit.count()]).toEqual(before);
  }, 120_000);
});

describe("org:export", () => {
  const boot = { BOOTSTRAP_ORGANIZATION: "Север Климат", BOOTSTRAP_ADMIN_EMAIL: "boss@example.test" };

  it("needs both parameters, an exact organization name and an empty directory; there is no mode without a filter", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "serviceops-orgexport-"));
    try {
      await script("prisma/bootstrap-admin.ts", { ...boot, BOOTSTRAP_ADMIN_PASSWORD: "the-old-password-1" });
      const out = path.join(dir, "out");
      const noOrg = await script("prisma/org-export.ts", { OUT_DIR: out });
      expect(noOrg.code).toBe(1);
      expect(noOrg.out).toMatch(/Not exported: validation_failed/);
      const noDir = await script("prisma/org-export.ts", { ORGANIZATION: "Север Климат" });
      expect(noDir.code).toBe(1);
      expect(noDir.out).toMatch(/Not exported: validation_failed/);
      const typo = await script("prisma/org-export.ts", { ORGANIZATION: "Север", OUT_DIR: out });
      expect(typo.code).toBe(1);
      expect(typo.out).toMatch(/Not exported: organization_not_found/);
      expect(await readdir(dir)).toEqual([]);

      const storage = path.join(dir, "uploads");
      const ok = await script("prisma/org-export.ts", {
        ORGANIZATION: "Север Климат",
        OUT_DIR: out,
        STORAGE_DIR: storage,
      });
      expect(ok.code, ok.out).toBe(0);
      expect(ok.out).toMatch(/Exported "Север Климат"/);
      expect(ok.out).toMatch(/users: 1/);
      const files = await readdir(out);
      expect(files).toEqual(
        expect.arrayContaining(["customers.csv", "users.csv", "audit_log.csv", "manifest.json", "photos"]),
      );
      const users = await readFile(path.join(out, "users.csv"), "utf8");
      expect(users).toContain("boss@example.test");
      expect(users).not.toMatch(/\$argon|\$2[aby]\$|scrypt/i);

      const again = await script("prisma/org-export.ts", {
        ORGANIZATION: "Север Климат",
        OUT_DIR: out,
        STORAGE_DIR: storage,
      });
      expect(again.code).toBe(1);
      expect(again.out).toMatch(/Not exported: out_dir_not_empty/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 180_000);
});
