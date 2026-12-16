import { NextResponse } from "next/server";
import { createUser } from "@/modules/users";
import { apiRoute, readJson } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

// The response carries a temporary password: it must never be cached anywhere.
const NO_STORE = { "Cache-Control": "no-store" };

export const POST = apiRoute(async (request) => {
  const ctx = await requireAuthApi();
  const created = await createUser(ctx, await readJson(request));
  return NextResponse.json(
    { ...created.user, temporaryPassword: created.temporaryPassword },
    { status: 201, headers: NO_STORE },
  );
});
