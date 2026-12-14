import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "./proxy";

const request = (path: string) => new NextRequest(`http://app.test${path}`);

describe("proxy", () => {
  it("answers a report link with broken percent-encoding with a 404, not Next's 500", async () => {
    for (const path of ["/r/%zz", "/r/%", "/r/abc%E0%A4%A", "/r/%00%zz"]) {
      const response = proxy(request(path));
      expect(response.status, path).toBe(404);
      expect(response.headers.get("content-type")).toContain("text/html");
      expect(await response.text()).toContain("Отчёт недоступен");
    }
  });

  it("lets every other request through, with the path header for requireAuthPage", () => {
    for (const path of ["/r/" + "A".repeat(43), "/r/short", "/customers/%zz", "/dashboard?x=1"]) {
      const response = proxy(request(path));
      expect(response.status, path).toBe(200);
      expect(response.headers.get("x-middleware-next")).toBe("1");
    }
  });
});
