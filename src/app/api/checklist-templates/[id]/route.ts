import { NextResponse } from "next/server";
import { updateTemplate } from "@/modules/checklists";
import { apiRoute, readJson } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

type Context = { params: Promise<{ id: string }> };

export const PUT = apiRoute<Context>(async (request, { params }) => {
  const ctx = await requireAuthApi();
  const { id } = await params;
  return NextResponse.json(await updateTemplate(ctx, id, await readJson(request)));
});
