import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { DEMO_PHOTO_KINDS, renderDemoPhoto } from "./demo-photos";

describe("renderDemoPhoto", () => {
  it.each(DEMO_PHOTO_KINDS)(
    "draws a valid 640 x 480 PNG of kind %s that is small enough to keep in the repository's volume",
    (kind) => {
      const png = renderDemoPhoto(kind, 3);
      expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
      expect(view.getUint32(16)).toBe(640);
      expect(view.getUint32(20)).toBe(480);
      expect(png.byteLength).toBeLessThan(200_000);
      // The image data really inflates to 480 rows of 1 + 640 * 3 bytes.
      const idatAt = Buffer.from(png).indexOf("IDAT");
      const length = view.getUint32(idatAt - 4);
      const raw = inflateSync(Buffer.from(png.subarray(idatAt + 4, idatAt + 4 + length)));
      expect(raw.length).toBe(480 * (640 * 3 + 1));
    },
  );

  it("is deterministic per seed and different between seeds and kinds", () => {
    expect(Buffer.from(renderDemoPhoto("unit", 1)).equals(Buffer.from(renderDemoPhoto("unit", 1)))).toBe(true);
    expect(Buffer.from(renderDemoPhoto("unit", 1)).equals(Buffer.from(renderDemoPhoto("unit", 2)))).toBe(false);
    expect(Buffer.from(renderDemoPhoto("unit", 1)).equals(Buffer.from(renderDemoPhoto("gauge", 1)))).toBe(false);
  });
});
