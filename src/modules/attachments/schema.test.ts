import { describe, expect, it } from "vitest";
import { cleanFileName, detectPhotoType, photoMetaInput } from "./schema";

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

describe("cleanFileName", () => {
  it("keeps only the last path component", () => {
    expect(cleanFileName("IMG_0001.jpg")).toBe("IMG_0001.jpg");
    expect(cleanFileName("../../../etc/passwd")).toBe("passwd");
    expect(cleanFileName("..\\..\\Windows\\win.ini")).toBe("win.ini");
    expect(cleanFileName("C:\\Users\\x\\photo 1.jpg")).toBe("photo 1.jpg");
    expect(cleanFileName("a/b/")).toBeNull();
  });

  it("removes control, invisible and markup characters and leading dots", () => {
    expect(cleanFileName("evil\u202Egnp.exe")).toBe("evil gnp.exe"); // right-to-left override
    expect(cleanFileName("a\u0000b\nc.jpg")).toBe("a b c.jpg");
    expect(cleanFileName('<img src=x onerror="alert(1)">.jpg')).toBe("img src=x onerror=alert(1).jpg");
    expect(cleanFileName("...hidden")).toBe("hidden");
    expect(cleanFileName("..")).toBeNull();
    expect(cleanFileName("   ")).toBeNull();
  });

  it("is at most 100 characters long", () => {
    expect(Array.from(cleanFileName("я".repeat(500))!)).toHaveLength(100);
  });
});

describe("photoMetaInput", () => {
  it("cleans the name and the caption and turns blanks into null", () => {
    expect(photoMetaInput.parse({ originalName: "../x.jpg", caption: "  Шильдик \u202E\n компрессора " })).toEqual({
      originalName: "x.jpg",
      caption: "Шильдик компрессора",
    });
    expect(photoMetaInput.parse({})).toEqual({ originalName: null, caption: null });
    expect(photoMetaInput.parse({ originalName: null, caption: "   " })).toEqual({ originalName: null, caption: null });
  });

  it("limits the caption to 200 characters", () => {
    expect(photoMetaInput.safeParse({ caption: "я".repeat(200) }).success).toBe(true);
    expect(photoMetaInput.safeParse({ caption: "я".repeat(201) }).success).toBe(false);
  });
});
