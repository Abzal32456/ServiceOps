import { NextResponse } from "next/server";
import { login } from "@/modules/auth";
import { clientIp } from "@/platform/client-ip";
import { clientIpHeader, isProxyTrusted } from "@/platform/env";
import { apiRoute, readJson } from "@/platform/http";
import { setSessionCookie } from "@/platform/session-cookie";

export const POST = apiRoute(async (request) => {
  const result = await login(await readJson(request), {
    clientIp: clientIp(request.headers, isProxyTrusted(), clientIpHeader()),
  });
  await setSessionCookie(result.session.token);
  return NextResponse.json({ user: result.user });
});
