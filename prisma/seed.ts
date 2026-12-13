// Demo seed: two organizations, each with an admin, a dispatcher and a technician.
// Passwords: SEED_PASSWORD from .env if set, otherwise random and printed once below.
// Run with: pnpm db:seed

// Marks this file as a module so top-level await is allowed.
export {};

try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on the real environment.
}

if (process.env["NODE_ENV"] === "production") {
  console.error("Refusing to seed demo data when NODE_ENV=production.");
  process.exit(1);
}

// Imported after the env is loaded: the DB client reads DATABASE_URL when it is first imported.
const { db } = await import("@/platform/db");
const { createPasswordSource, seedDemoData } = await import("@/seed/demo-data");

try {
  const passwords = createPasswordSource(process.env["SEED_PASSWORD"]);
  const report = await seedDemoData(db, passwords);

  console.table(
    report.map((row) => ({
      organization: row.organization,
      role: row.role,
      email: row.email,
      status: row.status,
      ...(passwords.generated ? { password: row.password ?? "(unchanged)" } : {}),
    })),
  );
  const created = report.some((row) => row.status === "created");
  if (passwords.generated && created) {
    console.log("Passwords were generated and are shown only now; they are not stored anywhere in plain text.");
  } else if (passwords.generated) {
    console.log("Nothing to create: all users already exist and keep their current passwords.");
  } else {
    console.log("New users got the password from SEED_PASSWORD (not printed). Existing users were left unchanged.");
  }
} catch (error) {
  console.error("Seed failed:", error);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
