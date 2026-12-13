import { NextResponse } from "next/server";
import { createAsset } from "@/modules/assets";
import { apiRoute, readJson } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

export const POST = apiRoute(async (request) => {
  const ctx = await requireAuthApi();
  return NextResponse.json(await createAsset(ctx, await readJson(request)), { status: 201 });
});
