import { NextResponse } from "next/server";
import { login } from "@/modules/auth";
import { apiRoute, readJson } from "@/platform/http";
import { setSessionCookie } from "@/platform/session-cookie";

export const POST = apiRoute(async (request) => {
  const result = await login(await readJson(request));
  await setSessionCookie(result.session.token);
  return NextResponse.json({ user: result.user });
});
