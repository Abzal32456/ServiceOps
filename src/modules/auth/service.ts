import { Prisma } from "@/generated/prisma/client";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { ConflictError, UnauthorizedError } from "@/platform/errors";
import { parseWith } from "@/platform/http";
import { hashPassword, verifyPassword } from "./password";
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
      const organization = await tx.organization.create({ data: { name: input.organizationName } });
      const user = await tx.user.create({
        data: {
          organizationId: organization.id,
          email: input.email,
          name: input.name,
          passwordHash,
          role: "admin",
        },
      });
      const session = await createSession(user.id, organization.id, tx);
      return {
        auth: { userId: user.id, organizationId: organization.id, role: user.role },
        user: { id: user.id, name: user.name, email: user.email, role: user.role },
        session,
      };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ConflictError("email_taken", { email: ["email_taken"] });
    }
    throw error;
  }
}

// Verified against when the email is unknown, so response time does not reveal
// which emails are registered.
const dummyHash = hashPassword("not-a-real-password");

/** Same error for unknown email, wrong password and inactive user. */
export async function login(rawInput: unknown): Promise<AuthResult> {
  const input = parseWith(loginInput, rawInput);
  const user = await db.user.findUnique({ where: { email: input.email } });

  const passwordOk = await verifyPassword(input.password, user?.passwordHash ?? (await dummyHash));
  if (!user || !user.isActive || !passwordOk) {
    throw new UnauthorizedError("invalid_credentials");
  }

  const session = await createSession(user.id, user.organizationId);
  return {
    auth: { userId: user.id, organizationId: user.organizationId, role: user.role },
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
    session,
  };
}
