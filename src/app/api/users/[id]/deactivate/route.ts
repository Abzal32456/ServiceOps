import { NextResponse } from "next/server";
import { deactivateUser } from "@/modules/users";
import { apiRoute } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

type Context = { params: Promise<{ id: string }> };

export const POST = apiRoute<Context>(async (_request, { params }) => {
  const ctx = await requireAuthApi();
  const { id } = await params;
  return NextResponse.json(await deactivateUser(ctx, id));
});
