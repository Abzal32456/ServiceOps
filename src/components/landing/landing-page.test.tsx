import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { landing } from "@/i18n/landing";
import type { LandingContacts } from "@/platform/env";
import { LandingPage } from "./landing-page";

const none: LandingContacts = { whatsapp: null, whatsappLabel: null, telegram: null, email: null };
const all: LandingContacts = {
  whatsapp: "77000000000",
  whatsappLabel: "+7 700 000 00 00",
  telegram: "example_user",
  email: "hello@example.test",
};

describe("the landing page", () => {
  it("says what the pilot is and is not, without promising a result, and links to the demo and the privacy text", () => {
    const html = renderToStaticMarkup(<LandingPage contacts={none} />);
    expect(html).toContain("Бесплатный пилот на 30 дней для первых 3 компаний");
    expect(html).toContain("Ищем компании для пилота");
    for (const item of [...landing.pilot.included, ...landing.pilot.excluded]) expect(html).toContain(item);
    expect(html).toContain('href="/login"');
    expect(html).toContain("Посмотреть демо");
    expect(html).toContain('href="/privacy"');
    expect(html).toContain("<h1");
    // The consent text is the one agreed with the owner, word for word.
    expect(html).toContain(
      "Отправляя форму, я соглашаюсь на обработку контактных данных для связи по пилоту; данные не передаются третьим лицам",
    );
  });

  it("lists the four features and three real screenshots, and invents no numbers", () => {
    const html = renderToStaticMarkup(<LandingPage contacts={none} />);
    for (const feature of landing.features) expect(html).toContain(feature.title);
    expect(landing.features).toHaveLength(4);
    expect(html.match(/src="\/landing\/[a-z]+\.jpg"/g)).toHaveLength(3);
    // No percentages, "x times", or customer counts in the text.
    const text = html.replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/g, " ");
    expect(text).not.toMatch(/\d+\s?%|в\s\d+\sраз|\d+\s(компаний|клиентов)\s(уже|используют)/);
  });

  it("offers the form fields, the four technician ranges and a honeypot that is hidden from people", () => {
    const html = renderToStaticMarkup(<LandingPage contacts={none} />);
    for (const name of ["name", "company", "phone", "technicians", "comment", "consent", "website"]) {
      expect(html).toContain(`name="${name}"`);
    }
    for (const range of ["1-5", "6-20", "21-50", "50+"]) expect(html).toContain(`value="${range}"`);
    expect(html).toMatch(/aria-hidden="true"[^>]*>\s*<label>\s*Website/);
    expect(html).toContain('tabindex="-1"');
  });

  it("shows no contact block and no dead links when no contact is configured", () => {
    const html = renderToStaticMarkup(<LandingPage contacts={none} />);
    expect(html).not.toContain("wa.me");
    expect(html).not.toContain("t.me");
    expect(html).not.toContain("mailto:");
    expect(html).not.toContain(landing.contacts.title);
  });

  it("shows exactly the configured contacts, as safe links", () => {
    const html = renderToStaticMarkup(<LandingPage contacts={all} />);
    expect(html).toContain('href="https://wa.me/77000000000"');
    expect(html).toContain('href="https://t.me/example_user"');
    expect(html).toContain('href="mailto:hello@example.test"');
    expect(html).toContain("noopener noreferrer");
    const onlyEmail = renderToStaticMarkup(<LandingPage contacts={{ ...none, email: "hello@example.test" }} />);
    expect(onlyEmail).toContain("mailto:hello@example.test");
    expect(onlyEmail).not.toContain("wa.me");
    expect(onlyEmail).not.toContain("t.me");
  });

  it("has no demo password or demo-only text (the demo buttons live on the login page, in demo mode only)", () => {
    const html = renderToStaticMarkup(<LandingPage contacts={all} />);
    expect(html).not.toContain("Войти как диспетчер");
    expect(html).not.toContain("DEMO_PASSWORD");
  });

  it("puts the link label into the form as a field, not into a cookie, and nothing when there is none", () => {
    const withLabel = renderToStaticMarkup(<LandingPage contacts={none} src="wa1" />);
    expect(withLabel).toMatch(/<input type="hidden" name="src" value="wa1"/);
    const without = renderToStaticMarkup(<LandingPage contacts={none} />);
    expect(without).not.toContain('name="src"');
  });
});
