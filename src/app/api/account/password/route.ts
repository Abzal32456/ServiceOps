import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { changeOwnPassword } from "@/modules/users";
import { SESSION_COOKIE } from "@/platform/cookie-options";
import { apiRoute, readJson } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

// The one route open to a user who still has a temporary password.
export const POST = apiRoute(async (request) => {
  const ctx = await requireAuthApi({ allowPasswordChange: true });
  const token = (await cookies()).get(SESSION_COOKIE)?.value ?? null;
  await changeOwnPassword(ctx, await readJson(request), token);
  return NextResponse.json({ ok: true });
});
