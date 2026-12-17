import { db } from "@/platform/db";
import { signUp } from "@/modules/auth";
import type { AuthContext } from "@/platform/auth-context";
import { createPasswordSource, DEMO_ORGANIZATIONS, seedDemoData } from "@/seed/demo-data";

export async function resetDatabase(): Promise<void> {
  await db.$executeRawUnsafe(
    'TRUNCATE TABLE "audit_log", "login_attempt", "lead", "landing_visit", "report", "attachment", "checklist_result", "checklist_template", "work_order", "asset", "location", "customer", "session", "user", "organization" RESTART IDENTITY CASCADE',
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
  // A placeholder hash: these users never log in, and real scrypt would dominate the run time of the suite.
  const report = await seedDemoData(
    db,
    createPasswordSource(undefined),
    DEMO_ORGANIZATIONS,
    async () => "not-a-real-hash",
  );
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
export async function installFailureTrigger(
  kind: "audit-insert" | "commit",
  table = "asset",
  /** For `audit-insert`: fail only the audit records of this action (default: every one). */
  onlyAction?: string,
): Promise<void> {
  await db.$executeRawUnsafe(
    "CREATE OR REPLACE FUNCTION test_fail() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'forced failure'; END $$ LANGUAGE plpgsql",
  );
  if (kind === "audit-insert") {
    await db.$executeRawUnsafe(
      `CREATE TRIGGER test_fail_audit BEFORE INSERT ON audit_log FOR EACH ROW ${
        onlyAction ? `WHEN (NEW.action = '${onlyAction.replace(/[^a-z_]/g, "")}')` : ""
      } EXECUTE FUNCTION test_fail()`,
    );
  } else {
    await db.$executeRawUnsafe(
      `CREATE CONSTRAINT TRIGGER test_fail_commit AFTER INSERT OR UPDATE ON "${table}" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION test_fail()`,
    );
  }
}

export async function dropFailureTriggers(): Promise<void> {
  await db.$executeRawUnsafe("DROP TRIGGER IF EXISTS test_fail_audit ON audit_log");
  for (const table of ["asset", "work_order", "report", "checklist_result", "attachment", "customer", "location"]) {
    await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS test_fail_commit ON "${table}"`);
  }
  await db.$executeRawUnsafe("DROP FUNCTION IF EXISTS test_fail()");
}

/**
 * Forces two operations to reach their UPDATE at the same moment on a real Postgres: a transaction holds the
 * row lock while both operations read the same state and queue on the lock; releasing it lets them run one after
 * the other, so the second one's WHERE clause is evaluated against the committed result of the first.
 */
export async function collide<A, B>(id: string, first: () => Promise<A>, second: () => Promise<B>) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let locked!: () => void;
  const lockTaken = new Promise<void>((resolve) => (locked = resolve));
  const holder = db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM work_order WHERE id = ${id}::uuid FOR UPDATE`;
      locked();
      await held;
    },
    { timeout: 30_000 },
  );
  await lockTaken;
  const results = Promise.allSettled([first(), second()]);
  // Wait until both operations are blocked on the lock (their reads do not block).
  for (let i = 0; i < 100; i++) {
    const [row] = await db.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting FROM pg_stat_activity
      WHERE wait_event_type = 'Lock' AND datname = current_database()`;
    if ((row?.waiting ?? 0) >= 2) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  release();
  await holder;
  return results;
}
