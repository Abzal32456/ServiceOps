import { afterEach, describe, expect, it } from "vitest";
import { createOrg } from "./helpers";
import { type DevServer, startDevServer } from "./dev-server";

// A real server, started twice: with demo mode off (the default) and on. With it off nothing of the demo - no button, no banner,
// no password, no demo text in any script the page loads - may reach the browser, even when DEMO_PASSWORD is set.
const PASSWORD = "public-demo-pass-1";
const DEMO_TEXTS = [
  "Войти как диспетчер",
  "Войти как техник",
  "Войти как администратор",
  "Быстрый вход в демо",
  "Весь сценарий за две минуты",
  "data-demo-login",
];
const BANNER = "Демо-данные.";
const TOUR = "Весь сценарий за две минуты";

let server: DevServer | undefined;
afterEach(() => server?.stop());

/** Everything the browser would download for the page: the HTML plus every script it references. */
async function pageAndScripts(base: string, path: string, cookie = "") {
  const html = await (await fetch(`${base}${path}`, { headers: { cookie } })).text();
  const urls = [...new Set(html.match(/\/_next\/static\/[^"'\\\s<>]+?\.js/g) ?? [])];
  const scripts = await Promise.all(urls.map(async (url) => (await fetch(`${base}${url}`)).text()));
  return { html, scripts, urls };
}

async function signIn(base: string): Promise<string> {
  const org = await createOrg("Demo");
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({ email: org.email, password: org.password }),
  });
  expect(response.status).toBe(200);
  return (response.headers.getSetCookie() ?? []).map((c) => c.split(";")[0]).join("; ");
}

describe("DEMO_MODE off (the default)", () => {
  it("shows nothing of the demo in the HTML or in any script, even with DEMO_PASSWORD set", async () => {
    server = await startDevServer(".next-test-demo-off", { DEMO_PASSWORD: PASSWORD });
    // Also with the address of a demo button: nothing is filled in.
    for (const path of ["/login", "/login?demo=technician"]) {
      const { html, scripts, urls } = await pageAndScripts(server.base, path);
      expect(urls.length).toBeGreaterThan(0); // the scripts were really collected
      for (const text of [...DEMO_TEXTS, BANNER, PASSWORD, "technician@sever-klimat.test"]) {
        expect(html, `${path}: HTML contains "${text}"`).not.toContain(text);
        scripts.forEach((script, i) => expect(script, `${urls[i]} contains "${text}"`).not.toContain(text));
      }
    }
    // And inside the app, after a normal sign-in: no banner.
    const cookie = await signIn(server.base);
    const dashboard = await pageAndScripts(server.base, "/dashboard", cookie);
    expect(dashboard.html).toContain("Панель"); // really the signed-in page
    expect(dashboard.html).not.toContain(BANNER);
    expect(dashboard.html).not.toContain(TOUR);
    expect(dashboard.html).not.toContain(PASSWORD);
  }, 180_000);
});

describe("DEMO_MODE on", () => {
  it("offers the three buttons with the public password and shows the banner inside the app", async () => {
    server = await startDevServer(".next-test-demo-on", { DEMO_MODE: "true", DEMO_PASSWORD: PASSWORD });
    const { html } = await pageAndScripts(server.base, "/login");
    for (const text of [...DEMO_TEXTS.slice(0, 3), BANNER]) expect(html).toContain(text);
    // Before a button is pressed the fields are empty; the buttons are a GET form that fills the form in (nothing signs in by itself).
    expect(html).not.toContain(PASSWORD);
    expect(html).toContain('name="demo"');
    expect(html).toContain('value="technician"');
    const filled = await pageAndScripts(server.base, "/login?demo=technician");
    expect(filled.html).toContain('value="technician@sever-klimat.test"');
    expect(filled.html).toContain(`value="${PASSWORD}"`);
    expect(filled.html).toContain('type="password"'); // still the normal login form with its own submit button
    const unknown = await pageAndScripts(server.base, "/login?demo=superuser");
    expect(unknown.html).not.toContain(PASSWORD); // only the three listed accounts
    // The scripts of the page carry no password either: it is rendered by the server into the field, nowhere else.
    for (const script of filled.scripts) expect(script).not.toContain(PASSWORD);
    const cookie = await signIn(server.base);
    const dashboard = await pageAndScripts(server.base, "/dashboard", cookie);
    expect(dashboard.html).toContain(BANNER);
    expect(dashboard.html).toContain(TOUR);
  }, 180_000);
});
