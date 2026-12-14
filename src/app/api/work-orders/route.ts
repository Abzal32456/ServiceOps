import { NextResponse } from "next/server";
import { createWorkOrder } from "@/modules/work-orders";
import { apiRoute, readJson } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

export const POST = apiRoute(async (request) => {
  const ctx = await requireAuthApi();
  return NextResponse.json(await createWorkOrder(ctx, await readJson(request)), { status: 201 });
});
