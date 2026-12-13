import { db } from "@/platform/db";
import { signUp } from "@/modules/auth";

export async function resetDatabase(): Promise<void> {
  await db.$executeRawUnsafe(
    'TRUNCATE TABLE "session", "user", "organization" RESTART IDENTITY CASCADE',
  );
}

let counter = 0;

/** Creates an organization with an admin via the real sign-up service. */
export async function createOrg(label = "Org") {
  counter += 1;
  const email = `admin${counter}@${label.toLowerCase()}.test`;
  const password = "correct horse battery";
  const result = await signUp({
    organizationName: `${label} ${counter}`,
    name: `${label} Admin`,
    email,
    password,
  });
  return { ...result, email, password };
}
