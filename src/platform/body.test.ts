import { describe, expect, it } from "vitest";
import { readBodyLimited } from "./body";
import { AppError } from "./errors";

const post = (body: BodyInit | null, headers: Record<string, string> = {}) =>
  new Request("http://localhost/x", { method: "POST", body, headers, duplex: "half" } as RequestInit);

describe("readBodyLimited", () => {
  it("returns the body when it is within the limit, exactly at it included", async () => {
    expect([...(await readBodyLimited(post(Uint8Array.from([1, 2, 3])), 3))]).toEqual([1, 2, 3]);
    expect(await readBodyLimited(post(null), 10)).toHaveLength(0);
  });

  it("refuses a body over the limit with 413", async () => {
    const error = await readBodyLimited(post(new Uint8Array(11)), 10).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status: 413, code: "file_too_large" });
  });

  it("refuses a declared length over the limit before reading, and cuts off a streamed body that lies about it", async () => {
    const declared = post(new Uint8Array(5), { "content-length": "999999999" });
    await expect(readBodyLimited(declared, 10)).rejects.toMatchObject({ status: 413 });
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(4));
      },
    });
    await expect(readBodyLimited(post(stream), 10)).rejects.toMatchObject({ status: 413 });
  });
});
