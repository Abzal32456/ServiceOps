import { db } from "@/platform/db";
import { seedDemoData, type PasswordSource } from "./demo-data";

/** Seeds the demo organizations and prints what happened. Shared by `db:seed` (development) and `db:seed:demo`. */
export async function runSeedCli(passwords: PasswordSource): Promise<void> {
  try {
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
}
