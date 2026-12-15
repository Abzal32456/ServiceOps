import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestDatabaseUrl } from "./test-env";

// A real HTTP server (next dev, its own build directory so a running `pnpm dev` does not collide). The public
// report page answers a 404 for anything that is not a live token; Next echoes the requested path into the
// page payload, so this checks that hostile characters in the path never come back as markup.
const PAYLOADS = [
  "<script>alert(1)</script>",
  '"><img src=x onerror=alert(1)>',
  "abc<svg/onload=alert(1)>",
  "'-alert(1)-'",
  "</script><script>alert(1)</script>",
  "%00<script>alert(1)</script>",
  "{{constructor.constructor('alert(1)')()}}",
  "\u2028<script>alert(1)</script>",
];

let server: ChildProcess | undefined;
let base = "";

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

function stop(child: ChildProcess) {
  if (child.pid === undefined) return;
  // next dev starts worker processes of its own: take the whole tree down, and only the tree we started.
  if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"]);
  else child.kill("SIGKILL");
}

beforeAll(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  writeFileSync("tsconfig.next-test.json", JSON.stringify({ extends: "./tsconfig.json" }));
  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-p", String(port)], {
    env: {
      ...process.env,
      DATABASE_URL: getTestDatabaseUrl(),
      APP_URL: base,
      NEXT_DIST_DIR: ".next-test",
      NEXT_TSCONFIG: "tsconfig.next-test.json",
      NEXT_TELEMETRY_DISABLED: "1",
    },
    stdio: "ignore",
  });
  const deadline = Date.now() + 90_000;
  for (;;) {
    try {
      await fetch(`${base}/login`);
      return;
    } catch {
      if (Date.now() > deadline) throw new Error("next dev did not start in time");
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}, 120_000);

afterAll(() => {
  if (server) stop(server);
});

describe("public report page, hostile paths", () => {
  it.each(PAYLOADS)(
    "answers 404 and never echoes %j as markup",
    async (payload) => {
      const response = await fetch(`${base}/r/${encodeURIComponent(payload)}`);
      const body = await response.text();
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      // The framework echoes the requested path into its payload, percent-encoded ("%3Cscript%3E..."). What must
      // never come back is the decoded text, or any of its dangerous fragments, as live markup. (A quote-only
      // payload does appear verbatim, as data inside a JSON string of that payload; without angle brackets it is inert.)
      if (payload.includes("<")) expect(body).not.toContain(payload);
      for (const fragment of ["<script>alert", "<img src=x", "<svg/onload", "onerror=alert"]) {
        expect(body, fragment).not.toContain(fragment);
      }
      expect(body).not.toMatch(/abc<svg|"><img/);
    },
    60_000,
  );

  it("answers the photo route with the same bare 404 for every kind of failure, malformed percent-encoding included", async () => {
    const id = "01a2756d-4561-737b-86c5-fb6ce0d366e8";
    const paths = [
      `/r/${"A".repeat(43)}/photos/${id}`, // well formed, unknown token
      `/r/%zz/photos/${id}`, // broken percent-encoding in the token
      `/r/${"A".repeat(43)}/photos/%zz`, // ... and in the photo id
      `/r/${"A".repeat(43)}/photos/${encodeURIComponent("<script>alert(1)</script>")}`,
      `/r/${"A".repeat(43)}/photos/..%2F..%2Fetc%2Fpasswd`,
    ];
    for (const path of paths) {
      const response = await fetch(`${base}${path}`);
      expect(response.status, path).toBe(404);
      expect(await response.text(), path).toBe("Not found");
      expect(response.headers.get("content-type"), path).toContain("text/plain");
      expect(response.headers.get("cache-control"), path).toContain("no-store");
    }
  }, 60_000);

  it("also covers a raw (unencoded) path and a token-shaped path", async () => {
    for (const path of ["/r/<script>alert(1)</script>", `/r/${"A".repeat(43)}`]) {
      const response = await fetch(`${base}${path}`);
      const body = await response.text();
      expect(response.status, path).toBe(404);
      expect(body, path).not.toContain("<script>alert");
    }
  }, 60_000);
});

describe("security headers of the pages", () => {
  it("sends the headers on every page and a nonce-based CSP whose nonce is on every script of the page", async () => {
    const response = await fetch(`${base}/login`);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(response.headers.get("permissions-policy")).toContain("geolocation=()");
    expect(response.headers.get("strict-transport-security")).toBeNull(); // the platform's job
    const csp = response.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
    expect(nonce).toBeTruthy();
    // Every <script> of the page (inline or external) carries this request's nonce, so the policy lets them all run.
    const scripts = html.match(/<script\b[^>]*>/g) ?? [];
    expect(scripts.length).toBeGreaterThan(0);
    for (const tag of scripts) expect(tag, tag).toContain(`nonce="${nonce}"`);
  }, 60_000);

  it("uses a new nonce for every request", async () => {
    const nonces = new Set<string>();
    for (let i = 0; i < 3; i++) {
      const csp = (await fetch(`${base}/login`)).headers.get("content-security-policy") ?? "";
      nonces.add(/'nonce-([^']+)'/.exec(csp)?.[1] ?? "");
    }
    expect(nonces.size).toBe(3);
  }, 60_000);

  it("the public report keeps its stricter headers next to the common ones", async () => {
    const response = await fetch(`${base}/r/${"A".repeat(43)}`);
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  }, 60_000);
});
