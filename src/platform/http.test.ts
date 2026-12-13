import { describe, expect, it } from "vitest";
import { ConflictError } from "./errors";
import { apiRoute, isSameOrigin } from "./http";

const headers = (init: Record<string, string>) => new Headers(init);

describe("isSameOrigin", () => {
  it("always allows safe methods", () => {
    expect(isSameOrigin(headers({}), "GET")).toBe(true);
  });

  it("allows a POST whose Origin matches Host", () => {
    expect(isSameOrigin(headers({ origin: "https://app.test", host: "app.test" }), "POST")).toBe(true);
  });

  it("prefers x-forwarded-host behind a proxy", () => {
    const h = headers({ origin: "https://app.test", host: "internal:3000", "x-forwarded-host": "app.test" });
    expect(isSameOrigin(h, "POST")).toBe(true);
  });

  it("rejects cross-site, missing and malformed Origin on mutations", () => {
    expect(isSameOrigin(headers({ origin: "https://evil.test", host: "app.test" }), "POST")).toBe(false);
    expect(isSameOrigin(headers({ host: "app.test" }), "POST")).toBe(false);
    expect(isSameOrigin(headers({ origin: "null", host: "app.test" }), "DELETE")).toBe(false);
  });
});

describe("apiRoute", () => {
  const post = (origin?: string) =>
    new Request("https://app.test/api/x", {
      method: "POST",
      headers: origin ? { origin, host: "app.test" } : { host: "app.test" },
    });

  it("returns 403 for a bad origin without calling the handler", async () => {
    let called = false;
    const route = apiRoute(async () => {
      called = true;
      return new Response("ok");
    });
    const res = await route(post("https://evil.test"), undefined);
    expect(res.status).toBe(403);
    expect(called).toBe(false);
  });

  it("maps AppError to its status and code", async () => {
    const route = apiRoute(async () => {
      throw new ConflictError("email_taken", { email: ["email_taken"] });
    });
    const res = await route(post("https://app.test"), undefined);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: { code: "email_taken", fields: { email: ["email_taken"] } } });
  });

  it("hides unexpected errors behind a generic 500", async () => {
    const route = apiRoute(async () => {
      throw new Error("db password is hunter2");
    });
    const res = await route(post("https://app.test"), undefined);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("hunter2");
  });
});
