import { NextResponse } from "next/server";
import { restoreCustomer } from "@/modules/customers";
import { apiRoute } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

type Context = { params: Promise<{ id: string }> };

export const POST = apiRoute<Context>(async (_request, { params }) => {
  const ctx = await requireAuthApi();
  const { id } = await params;
  return NextResponse.json(await restoreCustomer(ctx, id));
});
