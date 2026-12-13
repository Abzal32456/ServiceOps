import { describe, expect, it } from "vitest";

// Every route handler that can change state must refuse a request from another origin (CSRF defence,
// see apiRoute in src/platform/http.ts). The check runs before authentication, so no session is needed.
// A handler that is not wrapped in apiRoute would try to read the session cookie outside a request
// and fail this test instead of answering 403.
const MUTATING = ["POST", "PUT", "PATCH", "DELETE"] as const;
type Handler = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;

const loaders = import.meta.glob<Record<string, unknown>>("../src/app/api/**/route.ts");
const routes = await Promise.all(
  Object.entries(loaders).map(async ([file, load]) => ({
    path: file.replace("../src/app", "").replace("/route.ts", ""),
    exports: await load(),
  })),
);
const handlers = routes.flatMap(({ path, exports }) =>
  MUTATING.filter((method) => typeof exports[method] === "function").map((method) => ({
    label: `${method} ${path}`,
    handler: exports[method] as Handler,
    method,
  })),
);

const context = { params: Promise.resolve({ id: "019a0000-0000-7000-8000-000000000000" }) };
const call = (handler: Handler, method: string, headers: Record<string, string>) =>
  handler(new Request("https://app.test/api/anything", { method, headers: { host: "app.test", ...headers } }), context);

describe("mutating route handlers reject a foreign Origin", () => {
  it("discovers the route handlers (guards the glob itself)", () => {
    expect(routes.length).toBeGreaterThanOrEqual(10);
    expect(handlers.map((h) => h.label)).toEqual(
      expect.arrayContaining(["POST /api/auth/login", "POST /api/auth/signup", "POST /api/customers"]),
    );
    // Nothing but known verbs is exported as a handler.
    for (const { path, exports } of routes) {
      const verbs = Object.keys(exports).filter((key) => /^[A-Z]+$/.test(key));
      for (const verb of verbs) expect(["GET", "HEAD", "OPTIONS", ...MUTATING], `${verb} ${path}`).toContain(verb);
    }
  });

  it.each(handlers.map((h) => [h.label, h] as const))("%s", async (_label, { handler, method }) => {
    const foreignOrigins: Record<string, string>[] = [{ origin: "https://evil.test" }, { origin: "null" }, {}];
    for (const headers of foreignOrigins) {
      const response = await call(handler, method, headers);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: { code: "bad_origin" } });
    }
  });
});
