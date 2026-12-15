import { describe, expect, it } from "vitest";
import { detectPhotoType, photoMetaInput } from "./schema";

const bytes = (...values: number[]) => Uint8Array.from(values);
const ascii = (text: string) => Uint8Array.from(Buffer.from(text, "latin1"));

describe("detectPhotoType", () => {
  it("recognizes JPEG, PNG and WebP by their first bytes", () => {
    expect(detectPhotoType(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 16))).toBe("image/jpeg");
    expect(detectPhotoType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0))).toBe("image/png");
    expect(detectPhotoType(Buffer.concat([ascii("RIFF"), bytes(1, 2, 3, 4), ascii("WEBPVP8 ")]))).toBe("image/webp");
  });

  it("refuses everything else, whatever it is called", () => {
    expect(detectPhotoType(ascii("hello, I am a text file called photo.jpg"))).toBeNull();
    expect(
      detectPhotoType(ascii("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>")),
    ).toBeNull();
    expect(detectPhotoType(ascii("<html><script>alert(1)</script></html>"))).toBeNull();
    expect(detectPhotoType(ascii("GIF89a\u0001\u0000"))).toBeNull();
    expect(detectPhotoType(ascii("%PDF-1.7"))).toBeNull();
    // RIFF but not WebP (a WAVE file), and a truncated header
    expect(detectPhotoType(Buffer.concat([ascii("RIFF"), bytes(1, 2, 3, 4), ascii("WAVEfmt ")]))).toBeNull();
    expect(detectPhotoType(ascii("RIFF"))).toBeNull();
    expect(detectPhotoType(bytes(0xff, 0xd8))).toBeNull();
    expect(detectPhotoType(new Uint8Array())).toBeNull();
  });
});

describe("photoMetaInput", () => {
  it("cleans the caption and turns blanks into null", () => {
    expect(photoMetaInput.parse({ caption: "  Шильдик \u202E\n компрессора " })).toEqual({
      caption: "Шильдик компрессора",
    });
    expect(photoMetaInput.parse({})).toEqual({ caption: null });
    expect(photoMetaInput.parse({ caption: "   " })).toEqual({ caption: null });
  });

  it("does not accept a file name at all: it is dropped, never kept", () => {
    expect(photoMetaInput.parse({ originalName: "../../etc/passwd", caption: null })).toEqual({ caption: null });
  });

  it("limits the caption to 200 characters", () => {
    expect(photoMetaInput.safeParse({ caption: "я".repeat(200) }).success).toBe(true);
    expect(photoMetaInput.safeParse({ caption: "я".repeat(201) }).success).toBe(false);
  });
});
