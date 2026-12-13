import { NextResponse } from "next/server";
import { updateAsset } from "@/modules/assets";
import { apiRoute, readJson } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

type Context = { params: Promise<{ id: string }> };

export const PUT = apiRoute<Context>(async (request, { params }) => {
  const ctx = await requireAuthApi();
  const { id } = await params;
  return NextResponse.json(await updateAsset(ctx, id, await readJson(request)));
});
