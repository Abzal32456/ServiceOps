import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { type DevServer, startDevServer } from "./dev-server";

// The same landing page with DEMO_MODE=true and NO contacts configured: the page still renders, the form still works, the
// contact block is absent (no dead links), and the demo password never appears on a public page.
const PASSWORD = "public-demo-pass-1";
let server: DevServer;
beforeAll(async () => {
  server = await startDevServer(".next-test-landing-demo", { DEMO_MODE: "true", DEMO_PASSWORD: PASSWORD });
}, 120_000);
afterAll(() => server?.stop());

describe("the landing page in demo mode without contacts", () => {
  it("renders, links to the login page, shows no contact block and no password", async () => {
    for (const path of ["/", "/privacy"]) {
      const response = await fetch(`${server.base}${path}`);
      expect(response.status, path).toBe(200);
      const html = await response.text();
      expect(html, path).not.toContain(PASSWORD);
      expect(html, path).not.toContain("wa.me");
      expect(html, path).not.toContain("t.me/");
      expect(html, path).not.toContain("mailto:");
      expect(html, path).not.toContain(">Напишите нам<");
    }
    const home = await (await fetch(`${server.base}/`)).text();
    expect(home).toContain('href="/login"');
    expect(home).toContain("Оставить заявку на пилот");
    expect(home).not.toContain("Войти как диспетчер");
  }, 120_000);

  it("takes a request in demo mode too", async () => {
    const response = await fetch(`${server.base}/api/leads`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: server.base },
      body: JSON.stringify({
        name: "Демо Посетитель",
        company: "Компания",
        phone: "+7 700 000 00 00",
        technicians: "1-5",
        consent: true,
      }),
    });
    expect(response.status).toBe(201);
    expect(await db.lead.count()).toBe(1);
  });

  it("keeps the demo buttons on the login page only", async () => {
    const login = await (await fetch(`${server.base}/login`)).text();
    expect(login).toContain("Войти как диспетчер");
  });
});
