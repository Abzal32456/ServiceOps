import { execSync } from "node:child_process";
import { getTestDatabaseUrl } from "./test-env";

/** Applies all migrations to the test database once before the suite. */
export default function setup(): void {
  const url = getTestDatabaseUrl();
  execSync("pnpm exec prisma migrate deploy", {
    stdio: "pipe",
    env: { ...process.env, DATABASE_URL: url },
  });
}
