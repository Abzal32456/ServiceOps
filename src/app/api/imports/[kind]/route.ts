import { NextResponse } from "next/server";
import { MAX_IMPORT_BYTES, importCsv } from "@/modules/imports";
import { readBodyLimited } from "@/platform/body";
import { AppError } from "@/platform/errors";
import { apiRoute } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

type Context = { params: Promise<{ kind: string }> };

/**
 * A CSV file as the raw request body; `?mode=check` (default) says what importing it would do and writes nothing,
 * `?mode=commit` imports it. The service reads the bytes (encoding, delimiter, limits), this route only carries them.
 */
export const POST = apiRoute<Context>(async (request, { params }) => {
  const ctx = await requireAuthApi();
  const { kind } = await params;
  const mode = new URL(request.url).searchParams.get("mode") ?? "check";
  let bytes: Uint8Array;
  try {
    // One byte more than the limit, so that the service is the one to refuse a file that is too large (same answer everywhere).
    bytes = await readBodyLimited(request, MAX_IMPORT_BYTES + 1);
  } catch (error) {
    if (error instanceof AppError && error.code === "file_too_large") throw new AppError(413, "import_file_too_large");
    throw error;
  }
  return NextResponse.json(await importCsv(ctx, kind, mode, bytes));
});
