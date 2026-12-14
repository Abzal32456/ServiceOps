import type { PhotoFile } from "@/modules/attachments";

/**
 * The response for the bytes of a photo. The Content-Type is the one the server decided from the file's bytes, and
 * `nosniff` stops a browser from second-guessing it; `private, no-store` keeps photos of customers out of shared
 * and browser caches; the CSP sandbox turns the file into an inert image even if someone opens it directly.
 */
export function photoResponse(file: PhotoFile): Response {
  return new Response(Buffer.from(file.bytes), {
    status: 200,
    headers: {
      "content-type": file.contentType,
      "content-length": String(file.bytes.length),
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
      "content-security-policy": "default-src 'none'; sandbox",
      "content-disposition": "inline",
    },
  });
}

/** The one 404 of the public photo route: identical for every reason (revoked, unknown, malformed, not in the snapshot). */
export function photoNotFoundResponse(): Response {
  return new Response("Not found", {
    status: 404,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    },
  });
}
