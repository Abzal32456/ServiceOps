import { loadEnvFile } from "node:process";

/** Loads .env (if present) and returns the test database URL, refusing anything that is not a *_test database. */
export function getTestDatabaseUrl(): string {
  try {
    loadEnvFile();
  } catch {
    // No .env file: rely on the real environment (CI).
  }
  const url = process.env["TEST_DATABASE_URL"];
  if (!url) throw new Error("TEST_DATABASE_URL is not set (see .env.example)");
  const dbName = new URL(url).pathname.replace(/^\//, "");
  if (!dbName.endsWith("_test")) {
    throw new Error(`Refusing to run tests against "${dbName}": database name must end with _test`);
  }
  return url;
}
