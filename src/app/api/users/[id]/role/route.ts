import { NextResponse } from "next/server";
import { changeUserRole } from "@/modules/users";
import { apiRoute, readJson } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

type Context = { params: Promise<{ id: string }> };

export const POST = apiRoute<Context>(async (request, { params }) => {
  const ctx = await requireAuthApi();
  const { id } = await params;
  return NextResponse.json(await changeUserRole(ctx, id, await readJson(request)));
});
