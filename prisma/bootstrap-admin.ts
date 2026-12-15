// Creates the first organization and its admin when self-service sign-up is off (SIGNUP_ENABLED=false, the production default).
//   BOOTSTRAP_ORGANIZATION   name of the organization (required)
//   BOOTSTRAP_ADMIN_EMAIL    the admin's email (required)
//   BOOTSTRAP_ADMIN_NAME     the admin's name (default "Administrator")
//   BOOTSTRAP_ADMIN_PASSWORD optional; if absent a random one is generated and printed ONCE
// Refuses when any user already exists, unless --additional is given.
// Run with: pnpm bootstrap:admin   (in the image: node ops/bootstrap-admin.mjs)

export {};

try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on the real environment.
}

const { randomBytes } = await import("node:crypto");
const { db } = await import("@/platform/db");
const { bootstrapAdmin } = await import("@/modules/auth");
const { AppError } = await import("@/platform/errors");

const organizationName = process.env["BOOTSTRAP_ORGANIZATION"];
const email = process.env["BOOTSTRAP_ADMIN_EMAIL"];
if (!organizationName || !email) {
  console.error("BOOTSTRAP_ORGANIZATION and BOOTSTRAP_ADMIN_EMAIL are required.");
  process.exit(1);
}
const given = process.env["BOOTSTRAP_ADMIN_PASSWORD"];
const password = given || randomBytes(15).toString("base64url");

try {
  const created = await bootstrapAdmin(
    { organizationName, name: process.env["BOOTSTRAP_ADMIN_NAME"] || "Administrator", email, password },
    { allowAdditional: process.argv.includes("--additional") },
  );
  console.log(`Created organization ${created.organizationId} with admin ${created.email}.`);
  if (given) console.log("The password is the one from BOOTSTRAP_ADMIN_PASSWORD (not printed).");
  else console.log(`Generated password (shown only now, not stored anywhere in plain text): ${password}`);
} catch (error) {
  if (error instanceof AppError) {
    console.error(`Not created: ${error.code}${error.fields ? ` ${JSON.stringify(error.fields)}` : ""}`);
  } else {
    console.error("Bootstrap failed:", error);
  }
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
