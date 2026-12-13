import { NextResponse } from "next/server";
import { updateCustomer } from "@/modules/customers";
import { apiRoute, readJson } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

type Context = { params: Promise<{ id: string }> };

export const PUT = apiRoute<Context>(async (request, { params }) => {
  const ctx = await requireAuthApi();
  const { id } = await params;
  return NextResponse.json(await updateCustomer(ctx, id, await readJson(request)));
});
