import { db } from "@/platform/db";
import { signUp } from "@/modules/auth";
import type { AuthContext } from "@/platform/auth-context";
import { createPasswordSource, DEMO_ORGANIZATIONS, seedDemoData } from "@/seed/demo-data";

export async function resetDatabase(): Promise<void> {
  await db.$executeRawUnsafe(
    'TRUNCATE TABLE "audit_log", "work_order", "asset", "location", "customer", "session", "user", "organization" RESTART IDENTITY CASCADE',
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

/**
 * Real Postgres failures for atomicity tests. `audit-insert` makes every insert into audit_log fail;
 * `commit` makes the transaction fail at COMMIT after all statements succeeded (deferred constraint trigger
 * on `table`). Always pair with `dropFailureTriggers()` in afterEach.
 */
export async function installFailureTrigger(kind: "audit-insert" | "commit", table = "asset"): Promise<void> {
  await db.$executeRawUnsafe(
    "CREATE OR REPLACE FUNCTION test_fail() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'forced failure'; END $$ LANGUAGE plpgsql",
  );
  if (kind === "audit-insert") {
    await db.$executeRawUnsafe(
      "CREATE TRIGGER test_fail_audit BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION test_fail()",
    );
  } else {
    await db.$executeRawUnsafe(
      `CREATE CONSTRAINT TRIGGER test_fail_commit AFTER INSERT OR UPDATE ON "${table}" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION test_fail()`,
    );
  }
}

export async function dropFailureTriggers(): Promise<void> {
  await db.$executeRawUnsafe("DROP TRIGGER IF EXISTS test_fail_audit ON audit_log");
  for (const table of ["asset", "work_order"]) {
    await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS test_fail_commit ON "${table}"`);
  }
  await db.$executeRawUnsafe("DROP FUNCTION IF EXISTS test_fail()");
}
