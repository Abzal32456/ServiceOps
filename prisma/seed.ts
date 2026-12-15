// Demo seed for DEVELOPMENT: two organizations, each with an admin, two technicians and a dispatcher.
// Passwords: SEED_PASSWORD from .env if set, otherwise random and printed once.
// Run with: pnpm db:seed (refuses when NODE_ENV=production; for a deployed demo use pnpm db:seed:demo).

// Marks this file as a module so top-level await is allowed.
export {};

try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on the real environment.
}

if (process.env["NODE_ENV"] === "production") {
  console.error("Refusing to seed demo data when NODE_ENV=production. For a demo deployment use db:seed:demo.");
  process.exit(1);
}

// Imported after the env is loaded: the DB client reads DATABASE_URL when it is first imported.
const { createPasswordSource } = await import("@/seed/demo-data");
const { runSeedCli } = await import("@/seed/cli");
await runSeedCli(createPasswordSource(process.env["SEED_PASSWORD"]));
