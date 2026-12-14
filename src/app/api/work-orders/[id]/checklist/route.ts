import { NextResponse } from "next/server";
import { setWorkOrderChecklist } from "@/modules/checklists";
import { apiRoute, readJson } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

type Context = { params: Promise<{ id: string }> };

/** Attach or replace the checklist of a work order that has not started yet. */
export const PUT = apiRoute<Context>(async (request, { params }) => {
  const ctx = await requireAuthApi();
  const { id } = await params;
  return NextResponse.json(await setWorkOrderChecklist(ctx, id, await readJson(request)));
});
