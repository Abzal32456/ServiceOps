import { NextResponse } from "next/server";
import { saveChecklistAnswers } from "@/modules/checklists";
import { apiRoute, readJson } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

type Context = { params: Promise<{ id: string }> };

/** Autosave: `{itemId: value}`, merged into the stored answers. */
export const PATCH = apiRoute<Context>(async (request, { params }) => {
  const ctx = await requireAuthApi();
  const { id } = await params;
  return NextResponse.json(await saveChecklistAnswers(ctx, id, await readJson(request)));
});
