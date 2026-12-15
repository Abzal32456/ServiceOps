import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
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
