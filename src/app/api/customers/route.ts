import { NextResponse } from "next/server";
import { createCustomer } from "@/modules/customers";
import { apiRoute, readJson } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

// Reads are done by Server Components calling the services directly; only mutations need HTTP.
export const POST = apiRoute(async (request) => {
  const ctx = await requireAuthApi();
  const customer = await createCustomer(ctx, await readJson(request));
  return NextResponse.json(customer, { status: 201 });
});
