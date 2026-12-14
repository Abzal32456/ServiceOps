import { NextResponse } from "next/server";
import { MAX_PHOTO_BYTES, uploadPhoto } from "@/modules/attachments";
import { readBodyLimited } from "@/platform/body";
import { ValidationError } from "@/platform/errors";
import { apiRoute } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

type Context = { params: Promise<{ id: string }> };

// A multipart body adds a few hundred bytes of framing around the file.
const BODY_LIMIT = MAX_PHOTO_BYTES + 64 * 1024;

/** Upload one photo: multipart form with `file` (required) and `caption` (optional). */
export const POST = apiRoute<Context>(async (request, { params }) => {
  const ctx = await requireAuthApi();
  const { id } = await params;
  const body = await readBodyLimited(request, BODY_LIMIT);
  let form: FormData;
  try {
    form = await new Response(Buffer.from(body), {
      headers: { "content-type": request.headers.get("content-type") ?? "" },
    }).formData();
  } catch {
    throw new ValidationError({ _body: ["invalid_form"] });
  }
  const file = form.get("file");
  if (!(file instanceof File)) throw new ValidationError({ file: ["required"] });
  const caption = form.get("caption");
  const photo = await uploadPhoto(ctx, id, {
    bytes: new Uint8Array(await file.arrayBuffer()),
    originalName: file.name,
    caption: typeof caption === "string" ? caption : null,
  });
  return NextResponse.json(photo, { status: 201 });
});
