import { NextResponse } from "next/server";
import { deletePhoto, getPhotoFile } from "@/modules/attachments";
import { apiRoute } from "@/platform/http";
import { photoResponse } from "@/platform/photo-response";
import { requireAuthApi } from "@/platform/session-cookie";

type Context = { params: Promise<{ id: string; photoId: string }> };

/** The photo itself, for people who may see this work order (admin/dispatcher: any of the organization; technician: their own). */
export const GET = apiRoute<Context>(async (_request, { params }) => {
  const ctx = await requireAuthApi();
  const { id, photoId } = await params;
  return photoResponse(await getPhotoFile(ctx, id, photoId));
});

/** The assigned technician removes a photo while the work is in progress. */
export const DELETE = apiRoute<Context>(async (_request, { params }) => {
  const ctx = await requireAuthApi();
  const { id, photoId } = await params;
  await deletePhoto(ctx, id, photoId);
  return NextResponse.json({ id: photoId });
});
