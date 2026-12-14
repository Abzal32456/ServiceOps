import { NextResponse } from "next/server";
import { completeWorkOrder } from "@/modules/work-orders";
import { apiRoute, readJson } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

type Context = { params: Promise<{ id: string }> };

export const POST = apiRoute<Context>(async (request, { params }) => {
  const ctx = await requireAuthApi();
  const { id } = await params;
  return NextResponse.json(await completeWorkOrder(ctx, id, await readJson(request)));
});
