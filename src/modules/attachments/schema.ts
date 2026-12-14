import { z } from "zod";

/** Limits. The client shrinks photos to about 1600 px (a few hundred KB); these only bound what a client may send. */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const MAX_PHOTOS_PER_WORK_ORDER = 20;
export const MAX_CAPTION_LENGTH = 200;
const MAX_FILE_NAME_LENGTH = 100;

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type PhotoType = (typeof PHOTO_TYPES)[number];

const startsWith = (bytes: Uint8Array, signature: number[], offset = 0) =>
  bytes.length >= offset + signature.length && signature.every((byte, index) => bytes[offset + index] === byte);

/**
 * The type of an image decided from its first bytes (magic numbers): JPEG, PNG or WebP, or null for anything
 * else. The extension and the Content-Type the client sent are never consulted, so a text file called `a.jpg` is
 * null and a PNG called `a.txt` is a PNG.
 */
export function detectPhotoType(bytes: Uint8Array): PhotoType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  // "RIFF" <4 bytes of size> "WEBP"
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8))
    return "image/webp";
  return null;
}

// Control characters, the invisible formatting ones (right-to-left overrides, zero-width marks) and line separators.
const INVISIBLE = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;

/** Free text of a caption: invisible characters removed, whitespace collapsed; empty becomes null. */
function cleanText(raw: string): string | null {
  const text = raw.normalize("NFC").replace(INVISIBLE, " ").replace(/\s+/g, " ").trim();
  return text === "" ? null : text;
}

/**
 * A file name as it may be displayed: only the last path component (both kinds of separator), no invisible
 * characters, no `<>"`, no leading dots, at most 100 characters; null if nothing is left. It is display text only:
 * it never becomes part of a storage key or a path.
 */
export function cleanFileName(raw: string): string | null {
  const last = raw.split(/[\\/]/).pop() ?? "";
  const text = cleanText(last.replace(/[<>"]/g, ""));
  const withoutDots = text?.replace(/^\.+/, "").trim() ?? "";
  return withoutDots === "" ? null : Array.from(withoutDots).slice(0, MAX_FILE_NAME_LENGTH).join("");
}

/** What accompanies the file: both parts are optional and cleaned here, so the service only sees clean values. */
export const photoMetaInput = z.object({
  originalName: z
    .string()
    .max(1000, "too_long")
    .nullish()
    .transform((value) => (value ? cleanFileName(value) : null)),
  caption: z
    .string()
    .max(1000, "too_long")
    .nullish()
    .transform((value) => (value ? cleanText(value) : null))
    .pipe(z.string().max(MAX_CAPTION_LENGTH, "too_long").nullable()),
});

/** A photo as the app lists it. */
export type PhotoView = {
  id: string;
  caption: string | null;
  contentType: PhotoType;
  sizeBytes: number;
  createdAt: Date;
};
