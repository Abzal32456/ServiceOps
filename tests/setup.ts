import { beforeEach } from "vitest";
import { getTestDatabaseUrl } from "./test-env";

// Must run before any module imports @/platform/db.
process.env["DATABASE_URL"] = getTestDatabaseUrl();

beforeEach(async () => {
  const { resetDatabase } = await import("./helpers");
  await resetDatabase();
});
