import { NextResponse } from "next/server";
import { resetUserPassword } from "@/modules/users";
import { apiRoute } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

type Context = { params: Promise<{ id: string }> };

export const POST = apiRoute<Context>(async (_request, { params }) => {
  const ctx = await requireAuthApi();
  const { id } = await params;
  const reset = await resetUserPassword(ctx, id);
  // A temporary password: never cached.
  return NextResponse.json(
    { ...reset.user, temporaryPassword: reset.temporaryPassword },
    { headers: { "Cache-Control": "no-store" } },
  );
});
