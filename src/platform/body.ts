import { AppError } from "./errors";

/**
 * Reads a request body into memory, but never more than `maxBytes`: a declared Content-Length above the limit is
 * refused before reading, and a body that turns out larger than the limit (no or a false length, chunked) is cut
 * off while it streams. 413 `file_too_large` in both cases.
 */
export async function readBodyLimited(request: Request, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new AppError(413, "file_too_large");
  if (!request.body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = request.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel();
      throw new AppError(413, "file_too_large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
