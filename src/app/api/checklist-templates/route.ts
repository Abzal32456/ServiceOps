import { NextResponse } from "next/server";
import { createTemplate } from "@/modules/checklists";
import { apiRoute, readJson } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

export const POST = apiRoute(async (request) => {
  const ctx = await requireAuthApi();
  return NextResponse.json(await createTemplate(ctx, await readJson(request)), { status: 201 });
});
