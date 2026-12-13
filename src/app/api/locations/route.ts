import { NextResponse } from "next/server";
import { createLocation } from "@/modules/locations";
import { apiRoute, readJson } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

export const POST = apiRoute(async (request) => {
  const ctx = await requireAuthApi();
  const location = await createLocation(ctx, await readJson(request));
  return NextResponse.json(location, { status: 201 });
});
