import { NextResponse } from "next/server";
import { apiRoute } from "@/platform/http";
import { destroyCurrentSession } from "@/platform/session-cookie";

export const POST = apiRoute(async () => {
  await destroyCurrentSession();
  return NextResponse.json({ ok: true });
});
