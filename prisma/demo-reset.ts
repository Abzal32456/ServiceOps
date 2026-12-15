// Resets the DEMO organizations of a deployed demo: deletes their data (rows and photos) and creates them again.
// Safeguards, because this deletes data:
//   1. the flag --i-understand-this-deletes-demo-data is required;
//   2. SEED_PASSWORD (at least 12 characters) is required, because the demo users are created again;
//   3. only organizations that are pure demo data are touched (see src/seed/demo-reset.ts); anything else makes it refuse.
// `db:seed` (development only) is untouched and still refuses in production.
// Run with: pnpm demo:reset --i-understand-this-deletes-demo-data

export {};

try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on the real environment.
}

const CONFIRM_FLAG = "--i-understand-this-deletes-demo-data";

if (!process.argv.includes(CONFIRM_FLAG)) {
  console.error(`Refusing to delete demo data without ${CONFIRM_FLAG}.`);
  process.exit(1);
}
const shared = process.env["SEED_PASSWORD"];
if (!shared || shared.length < 12) {
  console.error("SEED_PASSWORD is required (at least 12 characters): the demo users are created again with it.");
  process.exit(1);
}
// The demo world includes customer reports, whose links are built from APP_URL: fail now, not halfway through.
if (!process.env["APP_URL"]) {
  console.error("APP_URL is required (the public https:// address of the app): the demo world contains report links.");
  process.exit(1);
}

const { db } = await import("@/platform/db");
const { resetDemoWorld } = await import("@/seed/demo-reset");
try {
  const { reset, world } = await resetDemoWorld(db, shared);
  for (const row of reset) {
    const total = Object.values(row.deleted).reduce((sum, n) => sum + n, 0);
    console.log(`Deleted "${row.organization}": ${total} rows, ${row.files} photo files.`);
  }
  if (reset.length === 0) console.log("No demo organizations existed.");
  console.log("Demo organizations created again (password from SEED_PASSWORD, not printed).");
  for (const row of world) {
    console.log(
      `Demo world of "${row.organization}": ${row.customers} customers, ${row.locations} locations, ${row.assets} assets, ${row.workOrders} work orders, ${row.photos} photos.`,
    );
  }
} catch (error) {
  console.error("Demo reset failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
