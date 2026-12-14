import { NextResponse } from "next/server";
import { revokeReport } from "@/modules/reports";
import { apiRoute } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

type Context = { params: Promise<{ id: string }> };

/** Revokes the active report link of the work order `id`. */
export const POST = apiRoute<Context>(async (_request, { params }) => {
  const ctx = await requireAuthApi();
  const { id } = await params;
  return NextResponse.json(await revokeReport(ctx, id));
});
