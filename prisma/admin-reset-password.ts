// The recovery path for a user who cannot sign in (above all the only admin who lost their password): sets a new TEMPORARY
// password for one existing, active user, prints it ONCE, signs the user out everywhere and makes them choose their own
// password at the next sign-in. Run inside the deployment, like bootstrap-admin:
//   RESET_EMAIL=anna@example.com RESET_ORGANIZATION='My Company' pnpm admin:reset-password
//   (in the image: env RESET_EMAIL=... RESET_ORGANIZATION=... ops-script prisma/admin-reset-password.ts)
//   RESET_EMAIL          the user's e-mail (required)
//   RESET_ORGANIZATION   the exact name of the user's organization (required: a typo must not reach another account)
// Refuses for a demo organization and when DEMO_MODE is on, for an unknown or inactive user and for an ambiguous match.
// The password is shown only here: it is not logged, not audited and stored only as a hash.

export {};

try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on the real environment.
}

const { db } = await import("@/platform/db");
const { AppError } = await import("@/platform/errors");
const { resetPasswordByOperator } = await import("@/modules/users");

try {
  const result = await resetPasswordByOperator({
    email: process.env["RESET_EMAIL"] ?? "",
    organization: process.env["RESET_ORGANIZATION"] ?? "",
  });
  console.log(
    `New temporary password for ${result.user.email} (shown only now, change is forced at the next sign-in):`,
  );
  console.log(result.temporaryPassword);
} catch (error) {
  if (error instanceof AppError) {
    console.error(`Not reset: ${error.code}${error.fields ? ` ${JSON.stringify(error.fields)}` : ""}`);
  } else {
    console.error("Reset failed:", error);
  }
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
