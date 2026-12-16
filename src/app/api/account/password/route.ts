import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { changeOwnPassword } from "@/modules/users";
import { clientIp } from "@/platform/client-ip";
import { SESSION_COOKIE } from "@/platform/cookie-options";
import { clientIpHeader, isProxyTrusted } from "@/platform/env";
import { apiRoute, readJson } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

// The one route open to a user who still has a temporary password.
export const POST = apiRoute(async (request) => {
  const ctx = await requireAuthApi({ allowPasswordChange: true });
  const token = (await cookies()).get(SESSION_COOKIE)?.value ?? null;
  await changeOwnPassword(ctx, await readJson(request), token, {
    clientIp: clientIp(request.headers, isProxyTrusted(), clientIpHeader()),
  });
  return NextResponse.json({ ok: true });
});
