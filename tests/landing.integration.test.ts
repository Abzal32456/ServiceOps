import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { type DevServer, startDevServer } from "./dev-server";

// A real server (demo mode OFF, all three contacts set): the public landing page, the privacy text, the pilot form
// endpoint, and what search engines may index. One server for the file (a second start on one build directory timed out in CI).
let server: DevServer;
beforeAll(async () => {
  server = await startDevServer(".next-test-landing", {
    DEMO_MODE: "false",
    LANDING_WHATSAPP: "+7 700 111 22 33",
    LANDING_TELEGRAM: "@pilot_contact",
    LANDING_EMAIL: "pilot@example.test",
  });
}, 120_000);
afterAll(() => server?.stop());

const lead = (overrides: Record<string, unknown> = {}) => ({
  name: "Айдар Нурланов",
  company: "ТОО Холод-Сервис",
  phone: "+7 700 000 00 00",
  technicians: "6-20",
  comment: "",
  consent: true,
  ...overrides,
});

function post(body: unknown, origin: string | null = server.base) {
  return fetch(`${server.base}/api/leads`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(origin ? { origin } : {}) },
    body: JSON.stringify(body),
  });
}

describe("the landing page and the privacy text", () => {
  it("serves the landing page to a visitor: Russian, title, description, Open Graph with an absolute image, icon, contacts", async () => {
    const response = await fetch(`${server.base}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-robots-tag")).toBeNull();
    expect(response.headers.get("set-cookie")).toBeNull();
    const html = await response.text();
    expect(html).toMatch(/<html[^>]*lang="ru"/);
    expect(html).toMatch(/<title>ServiceOps: заявки/);
    expect(html).toMatch(/<meta name="description" content="Система для сервисных компаний/);
    expect(html).toContain(`<meta property="og:image" content="${server.base}/landing/og.jpg"/>`);
    expect(html).toContain('<meta property="og:locale" content="ru_RU"/>');
    expect(html).toMatch(/<link rel="icon" href="\/icon\.svg/);
    expect(html).toContain('href="https://wa.me/77001112233"');
    expect(html).toContain('href="https://t.me/pilot_contact"');
    expect(html).toContain('href="mailto:pilot@example.test"');
    expect(html).toContain("Бесплатный пилот на 30 дней для первых 3 компаний");
    // Nothing of the demo mode: it is off, and the demo buttons live on /login only.
    expect(html).not.toContain("Войти как диспетчер");
    // No third-party resource of any kind.
    const external = [...html.matchAll(/(?:src|href)="(https?:\/\/[^"]+)"/g)].map((m) => m[1]!);
    expect(external.filter((url) => !/^https:\/\/(wa\.me|t\.me)\//.test(url) && !url.startsWith(server.base))).toEqual(
      [],
    );
    expect(response.headers.get("content-security-policy")).toContain("default-src 'self'");
  }, 120_000);

  it("serves the pictures and the icon", async () => {
    for (const path of [
      "/landing/dispatcher.jpg",
      "/landing/technician.jpg",
      "/landing/report.jpg",
      "/landing/og.jpg",
      "/icon.svg",
    ]) {
      const response = await fetch(`${server.base}${path}`);
      expect(response.status, path).toBe(200);
      expect(
        Number(response.headers.get("content-length") ?? "0") || (await response.arrayBuffer()).byteLength,
      ).toBeGreaterThan(100);
    }
  });

  it("serves the privacy text with the retention period and the way to delete data", async () => {
    const response = await fetch(`${server.base}/privacy`);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-robots-tag")).toBeNull();
    const html = await response.text();
    expect(html).toContain("12 месяцев");
    expect(html).toContain("Как удалить данные");
    expect(html).toContain("pilot@example.test");
    expect(html).toMatch(/cookies/);
  });
});

describe("what search engines may index", () => {
  it("allows only / and /privacy in robots.txt and lists only them in the sitemap", async () => {
    const robots = await (await fetch(`${server.base}/robots.txt`)).text();
    expect(robots).toMatch(/User-Agent: \*/i);
    expect(robots).toContain("Allow: /$");
    expect(robots).toContain("Allow: /privacy$");
    expect(robots).toContain("Disallow: /\n");
    expect(robots).toContain(`Sitemap: ${server.base}/sitemap.xml`);
    const sitemap = await (await fetch(`${server.base}/sitemap.xml`)).text();
    expect([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])).toEqual([
      `${server.base}/`,
      `${server.base}/privacy`,
    ]);
  });

  it("marks every other route noindex: pages, redirects, the API, the public report, a missing page", async () => {
    const paths = [
      "/login",
      "/signup",
      "/dashboard",
      "/work-orders",
      "/customers",
      "/r/some-token",
      "/api/leads",
      "/api/auth/login",
      "/api/health",
      "/no-such-page",
    ];
    for (const path of paths) {
      const response = await fetch(`${server.base}${path}`, { redirect: "manual" });
      expect(response.headers.get("x-robots-tag"), `${path} (${response.status})`).toMatch(/noindex/);
    }
    // The indexable pair, for contrast.
    for (const path of ["/", "/privacy"]) {
      expect((await fetch(`${server.base}${path}`)).headers.get("x-robots-tag"), path).toBeNull();
    }
  });
});

describe("POST /api/leads over HTTP", () => {
  it("rejects another site's origin and a missing one, and stores nothing", async () => {
    expect((await post(lead(), "https://evil.example")).status).toBe(403);
    expect((await post(lead(), null)).status).toBe(403);
    expect(await db.lead.count()).toBe(0);
  });

  it("rejects bad input with per-field errors and no cookie", async () => {
    const response = await post(lead({ phone: "x", consent: false }));
    expect(response.status).toBe(400);
    expect(response.headers.get("set-cookie")).toBeNull();
    const json = (await response.json()) as { error: { fields: Record<string, string[]> } };
    expect(Object.keys(json.error.fields).sort()).toEqual(["consent", "phone"]);
    const broken = await fetch(`${server.base}/api/leads`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: server.base },
      body: "{not json",
    });
    expect(broken.status).toBe(400);
    expect(await db.lead.count()).toBe(0);
  });

  it("stores a request without setting a cookie, ignores a honeypot hit, then limits the address with Retry-After", async () => {
    const bot = await post(lead({ website: "http://spam.example" }));
    expect(bot.status).toBe(201);
    expect(await db.lead.count()).toBe(0);

    const first = await post(lead({ name: "Первый" }));
    expect(first.status).toBe(201);
    expect(first.headers.get("set-cookie")).toBeNull();
    expect(await db.lead.count()).toBe(1);
    // Without TRUST_PROXY the address is unknown and everybody shares one counter: three an hour, then 429.
    expect((await post(lead({ name: "Второй" }))).status).toBe(201);
    expect((await post(lead({ name: "Третий" }))).status).toBe(201);
    const blocked = await post(lead({ name: "Четвёртый" }));
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await db.lead.count()).toBe(3);
  });
});
