import { NextResponse } from "next/server";
import { regenerateReport } from "@/modules/reports";
import { apiRoute } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

type Context = { params: Promise<{ id: string }> };

/** Issues a new report version (and link) for the work order `id`, revoking the previous one. */
export const POST = apiRoute<Context>(async (_request, { params }) => {
  const ctx = await requireAuthApi();
  const { id } = await params;
  return NextResponse.json(await regenerateReport(ctx, id));
});
