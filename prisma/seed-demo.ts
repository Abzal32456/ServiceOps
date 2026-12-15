// Demo data for a DEPLOYED demo (also allowed in production, which `db:seed` is not).
// Two safeguards, because demo accounts with known emails must never appear in a real company's database by accident:
//   1. the flag --i-understand-this-creates-demo-accounts is required;
//   2. SEED_PASSWORD (at least 12 characters) is required: nothing is generated, nothing is printed.
// Run with: pnpm db:seed:demo --i-understand-this-creates-demo-accounts

export {};

try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on the real environment.
}

const CONFIRM_FLAG = "--i-understand-this-creates-demo-accounts";

if (!process.argv.includes(CONFIRM_FLAG)) {
  console.error(`Refusing to create demo accounts without ${CONFIRM_FLAG}.`);
  process.exit(1);
}
const shared = process.env["SEED_PASSWORD"];
if (!shared) {
  console.error(
    "SEED_PASSWORD is required (at least 12 characters); demo passwords are never generated or printed here.",
  );
  process.exit(1);
}
// The demo world includes customer reports, whose links are built from APP_URL: fail now, not halfway through.
if (!process.env["APP_URL"]) {
  console.error("APP_URL is required (the public https:// address of the app): the demo world contains report links.");
  process.exit(1);
}

const { createPasswordSource } = await import("@/seed/demo-data");
const { runSeedCli } = await import("@/seed/cli");
await runSeedCli(createPasswordSource(shared));
