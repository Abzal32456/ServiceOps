import { Prisma } from "@/generated/prisma/client";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { ConflictError, UnauthorizedError } from "@/platform/errors";
import { parseWith } from "@/platform/parse";
import { hashPassword, verifyPassword } from "./password";
import { clearLoginAttempts, loginKey, reserveLoginAttempt } from "./rate-limit";
import { z } from "zod";
import { loginInput, signUpInput } from "./schema";
import { createSession, type CreatedSession } from "./session";

export type AuthResult = {
  auth: AuthContext;
  user: { id: string; name: string; email: string; role: AuthContext["role"] };
  session: CreatedSession;
};

/**
 * Creates an organization and its first admin in one transaction.
 * Takes unknown input and validates it here, so every caller (route, test, job) gets the same guarantees.
 */
export async function signUp(rawInput: unknown): Promise<AuthResult> {
  const input = parseWith(signUpInput, rawInput);
  const passwordHash = await hashPassword(input.password);

  try {
    return await db.$transaction(async (tx) => {
      const { organization, user } = await insertOrganizationWithAdmin(tx, input, passwordHash);
      const session = await createSession(user.id, organization.id, tx);
      return {
        auth: { userId: user.id, organizationId: organization.id, role: user.role },
        user: { id: user.id, name: user.name, email: user.email, role: user.role },
        session,
      };
    });
  } catch (error) {
    throw mapEmailTaken(error);
  }
}

async function insertOrganizationWithAdmin(
  tx: Prisma.TransactionClient,
  input: z.output<typeof signUpInput>,
  passwordHash: string,
) {
  const organization = await tx.organization.create({ data: { name: input.organizationName } });
  const user = await tx.user.create({
    data: { organizationId: organization.id, email: input.email, name: input.name, passwordHash, role: "admin" },
  });
  return { organization, user };
}

function mapEmailTaken(error: unknown): unknown {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    return new ConflictError("email_taken", { email: ["email_taken"] });
  }
  return error;
}

/**
 * Creates an organization and its admin without signing anyone in: the operator's way to get the first account when
 * self-service sign-up is off (`pnpm bootstrap:admin`). Same validation and the same transaction as `signUp`; no session
 * is created. Refuses (409 `already_bootstrapped`) when any user exists, unless `allowAdditional` is set.
 */
export async function bootstrapAdmin(
  rawInput: unknown,
  options: { allowAdditional?: boolean } = {},
): Promise<{ organizationId: string; userId: string; email: string }> {
  const input = parseWith(signUpInput, rawInput);
  const passwordHash = await hashPassword(input.password);
  try {
    return await db.$transaction(async (tx) => {
      if (!options.allowAdditional && (await tx.user.count()) > 0) throw new ConflictError("already_bootstrapped");
      const { organization, user } = await insertOrganizationWithAdmin(tx, input, passwordHash);
      return { organizationId: organization.id, userId: user.id, email: user.email };
    });
  } catch (error) {
    throw mapEmailTaken(error);
  }
}

// Verified against when the email is unknown, so response time does not reveal
// which emails are registered.
const dummyHash = hashPassword("not-a-real-password");

/**
 * Same error for unknown email, wrong password and inactive user. Attempts are throttled per (email, client address):
 * at most LOGIN_MAX_ATTEMPTS per window, then 429 with Retry-After, whether or not the account exists; a successful
 * login resets the count. `clientIp` comes from the route (see platform/client-ip.ts) and is null when not trusted.
 */
export async function login(rawInput: unknown, meta: { clientIp?: string | null } = {}): Promise<AuthResult> {
  const input = parseWith(loginInput, rawInput);
  const key = loginKey(input.email, meta.clientIp ?? null);
  await reserveLoginAttempt(key);
  const user = await db.user.findUnique({ where: { email: input.email } });

  const passwordOk = await verifyPassword(input.password, user?.passwordHash ?? (await dummyHash));
  if (!user || !user.isActive || !passwordOk) {
    throw new UnauthorizedError("invalid_credentials");
  }
  await clearLoginAttempts(key);

  const session = await createSession(user.id, user.organizationId);
  return {
    auth: {
      userId: user.id,
      organizationId: user.organizationId,
      role: user.role,
      ...(user.mustChangePassword ? { mustChangePassword: true } : {}),
    },
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
    session,
  };
}
