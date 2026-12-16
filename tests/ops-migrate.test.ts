import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// scripts/ops-migrate.sh against a stand-in for `prisma migrate deploy` that fails a chosen number of times first.
let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function run(failures: number, message: string, attempts = 5) {
  dir = mkdtempSync(join(tmpdir(), "ops-migrate-"));
  mkdirSync(join(dir, "node_modules", "prisma", "build"), { recursive: true });
  const counter = join(dir, "count");
  writeFileSync(counter, "0");
  writeFileSync(
    join(dir, "node_modules", "prisma", "build", "index.js"),
    `const fs = require("fs");
const n = Number(fs.readFileSync(${JSON.stringify(counter)}, "utf8")) + 1;
fs.writeFileSync(${JSON.stringify(counter)}, String(n));
if (n <= ${failures}) { console.error(${JSON.stringify(message)}); process.exit(1); }
console.log("migrated");`,
  );
  const result = spawnSync("sh", ["scripts/ops-migrate.sh"], {
    env: { ...process.env, OPS_DIR: dir, MIGRATE_ATTEMPTS: String(attempts), MIGRATE_FIRST_PAUSE: "0" },
    encoding: "utf8",
  });
  return {
    status: result.status,
    output: `${result.stdout}${result.stderr}`,
    calls: Number(readFileSync(counter, "utf8")),
  };
}

const UNREACHABLE = "Error: P1001: Can't reach database server at direct.example.flympg.net:5432";

describe("ops-migrate.sh", () => {
  it("runs once when the database is there", () => {
    expect(run(0, UNREACHABLE)).toMatchObject({ status: 0, calls: 1 });
  });

  it("retries while the database is unreachable and then succeeds", () => {
    const result = run(2, UNREACHABLE);
    expect(result).toMatchObject({ status: 0, calls: 3 });
    expect(result.output).toContain("retrying");
  });

  it("gives up after the configured number of attempts and fails the release", () => {
    const result = run(99, UNREACHABLE, 3);
    expect(result.status).not.toBe(0);
    expect(result.calls).toBe(3);
    expect(result.output).toContain("still unreachable after 3 attempts");
  });

  it("does not retry a migration that fails for another reason", () => {
    const result = run(99, "Error: P3009: migrate found failed migrations in the target database");
    expect(result.status).not.toBe(0);
    expect(result.calls).toBe(1);
  });
});
