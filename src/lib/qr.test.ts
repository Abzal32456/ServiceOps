import { describe, expect, it } from "vitest";
import { qrDataUrl } from "./qr";

describe("qrDataUrl", () => {
  it("renders a PNG data URL, and different text gives a different image", async () => {
    const a = await qrDataUrl("https://app.test/a/AAAAAAAAAAAAAAAAAAAAAA");
    const b = await qrDataUrl("https://app.test/a/BBBBBBBBBBBBBBBBBBBBBB");
    expect(a).toMatch(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/);
    expect(a).not.toBe(b);
  });
});
