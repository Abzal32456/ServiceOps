/** The longest side of an uploaded photo, in pixels. A phone camera makes 4000+; a report needs far less. */
export const MAX_PHOTO_SIDE = 1600;
const JPEG_QUALITY = 0.85;

/** The size to draw a w x h picture at so that its longer side is at most `max` (never enlarges). */
export function fitWithin(width: number, height: number, max = MAX_PHOTO_SIDE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function decode(
  file: Blob,
): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === "function") {
    // Applies the camera's EXIF orientation to the pixels, so the result is upright without keeping any metadata.
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return { source: image, width: image.naturalWidth, height: image.naturalHeight, close: () => undefined };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Shrinks a photo to at most 1600 px on the long side and re-encodes it as JPEG, in the browser, before anything
 * is sent. The re-encoding is what removes the metadata: only the pixels are drawn on a canvas, and a canvas
 * exports pixels only, so EXIF (GPS position, device, time) and any other embedded data never reach the server.
 * Throws if the browser cannot decode the file.
 */
export async function compressToJpeg(file: Blob): Promise<Blob> {
  const decoded = await decode(file);
  try {
    const { width, height } = fitWithin(decoded.width, decoded.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no canvas");
    context.fillStyle = "#ffffff"; // transparent PNGs would turn black in a JPEG
    context.fillRect(0, 0, width, height);
    context.drawImage(decoded.source, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
    if (!blob) throw new Error("could not encode");
    return blob;
  } finally {
    decoded.close();
  }
}
