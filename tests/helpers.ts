import { db } from "@/platform/db";
import { signUp } from "@/modules/auth";
import type { AuthContext } from "@/platform/auth-context";
import { createPasswordSource, DEMO_ORGANIZATIONS, seedDemoData } from "@/seed/demo-data";

export async function resetDatabase(): Promise<void> {
  await db.$executeRawUnsafe(
    'TRUNCATE TABLE "audit_log", "asset", "location", "customer", "session", "user", "organization" RESTART IDENTITY CASCADE',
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

/** The AuthContext a login of this user would produce (built from the database, like a real session). */
export async function contextFor(email: string): Promise<AuthContext> {
  const user = await db.user.findUniqueOrThrow({ where: { email } });
  return { userId: user.id, organizationId: user.organizationId, role: user.role };
}

/** Seeds the two demo organizations with generated passwords and returns lookups by email. */
export async function seedDemoWorld() {
  const report = await seedDemoData(db, createPasswordSource(undefined));
  const [orgA, orgB] = DEMO_ORGANIZATIONS;
  if (!orgA || !orgB) throw new Error("Demo data must define two organizations");
  const email = (spec: typeof orgA, role: AuthContext["role"]) => {
    const user = spec.users.find((u) => u.role === role);
    if (!user) throw new Error(`No ${role} in ${spec.name}`);
    return user.email;
  };
  return { report, orgA, orgB, email };
}
