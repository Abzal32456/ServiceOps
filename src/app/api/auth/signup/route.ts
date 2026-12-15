import { NextResponse } from "next/server";
import { signUp } from "@/modules/auth";
import { isSignupEnabled } from "@/platform/env";
import { apiRoute, readJson } from "@/platform/http";
import { setSessionCookie } from "@/platform/session-cookie";

const handle = apiRoute(async (request) => {
  const result = await signUp(await readJson(request));
  await setSessionCookie(result.session.token);
  return NextResponse.json({ user: result.user }, { status: 201 });
});

/**
 * Self-service sign-up exists only when SIGNUP_ENABLED allows it (off by default in production). When it is off the
 * route answers 404 before anything else, even before the Origin check, so it looks like a path that does not exist.
 */
export async function POST(request: Request, context: unknown): Promise<Response> {
  if (!isSignupEnabled()) return NextResponse.json({ error: { code: "not_found" } }, { status: 404 });
  return handle(request, context);
}
