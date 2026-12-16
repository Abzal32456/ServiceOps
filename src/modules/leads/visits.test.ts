import { describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { createLead } from "./service";
import { funnel } from "./funnel";
import {
  BOT_USER_AGENT_MARKERS,
  MAX_LABELS_PER_DAY,
  countLandingVisit,
  incrementVisit,
  isBotUserAgent,
  isPrefetchRequest,
  parseSrc,
  shouldCountVisit,
} from "./visits";

const headersOf = (init: Record<string, string>) => new Headers(init);
const PERSON =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";
const lead = (overrides: Record<string, unknown> = {}) => ({
  name: "Айдар Нурланов",
  company: "ТОО Холод-Сервис",
  phone: "+7 700 000 00 00",
  technicians: "6-20",
  consent: true,
  ...overrides,
});
let ip = 0;
const freshIp = () => `203.0.113.${(ip += 1)}`;

describe("parseSrc", () => {
  it("keeps letters, digits and hyphens up to 20 characters, lower-cased", () => {
    for (const label of ["wa1", "wa2", "tg1", "2gis1", "WA1", "a-b-c", "x", "a".repeat(20)]) {
      expect(parseSrc(label), label).toBe(label.toLowerCase());
    }
  });

  it("ignores everything else", () => {
    const bad = [
      "",
      "a".repeat(21),
      "wa 1",
      "wa_1",
      "wa1<script>",
      "wa1'--",
      "../x",
      "привет",
      "wa1\n",
      " wa1",
      "wa1,wa2",
    ];
    for (const value of bad) expect(parseSrc(value), JSON.stringify(value)).toBeNull();
    for (const value of [undefined, null, 5, true, ["wa1"], ["wa1", "wa2"], { a: 1 }]) {
      expect(parseSrc(value)).toBeNull();
    }
  });
});

describe("which visits are counted", () => {
  it("does not count the bots and previews on the list, in any letter case", () => {
    const bots = [
      "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
      "Mozilla/5.0 (compatible; YandexBot/3.0)",
      "Mozilla/5.0 (compatible; AhrefsBot/7.0)",
      "Mozilla/5.0 (compatible; SomeCrawler/1.0)",
      "Mozilla/5.0 (compatible; Baiduspider/2.0)",
      "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
      "WhatsApp/2.23.20.0 A",
      "TelegramBot (like TwitterBot)",
      "Slackbot-LinkExpanding 1.0",
      "Mozilla/5.0 (Windows NT 10.0) Chrome/90 GoogleWebPreview",
      "SKYPE URI PREVIEW",
    ];
    for (const ua of bots) {
      expect(isBotUserAgent(ua), ua).toBe(true);
      expect(shouldCountVisit(headersOf({ "user-agent": ua })), ua).toBe(false);
    }
    expect(isBotUserAgent("GOOGLEBOT")).toBe(true);
  });

  it("lists exactly the markers that were agreed", () => {
    expect([...BOT_USER_AGENT_MARKERS]).toEqual([
      "bot",
      "crawler",
      "spider",
      "preview",
      "facebookexternalhit",
      "whatsapp",
      "telegrambot",
    ]);
  });

  it("counts an ordinary browser and a command-line client", () => {
    expect(shouldCountVisit(headersOf({ "user-agent": PERSON }))).toBe(true);
    expect(shouldCountVisit(headersOf({ "user-agent": "curl/8.4.0" }))).toBe(true);
    expect(shouldCountVisit(headersOf({}))).toBe(true);
    expect(isBotUserAgent(null)).toBe(false);
  });

  it("does not count prefetch requests, however the browser or the framework marks them", () => {
    const marks: Record<string, string>[] = [
      { "sec-purpose": "prefetch" },
      { "sec-purpose": "prefetch;prerender" },
      { purpose: "prefetch" },
      { "x-purpose": "preview" },
      { "x-moz": "prefetch" },
      { "next-router-prefetch": "1" },
    ];
    for (const mark of marks) {
      expect(isPrefetchRequest(headersOf(mark)), JSON.stringify(mark)).toBe(true);
      expect(shouldCountVisit(headersOf({ "user-agent": PERSON, ...mark })), JSON.stringify(mark)).toBe(false);
    }
    expect(isPrefetchRequest(headersOf({ "sec-fetch-dest": "document", "sec-purpose": "" }))).toBe(false);
  });
});

describe("incrementVisit and countLandingVisit", () => {
  const rows = () => db.landingVisit.findMany({ orderBy: { src: "asc" } });

  it("keeps one row per day and label and increments it", async () => {
    await incrementVisit("wa1");
    await incrementVisit("wa1");
    await incrementVisit("tg1");
    await incrementVisit(null);
    const all = await rows();
    expect(all.map((r) => [r.src, r.count])).toEqual([
      ["", 1],
      ["tg1", 1],
      ["wa1", 2],
    ]);
    expect(new Set(all.map((r) => r.day.toISOString())).size).toBe(1);
    expect(all[0]!.day.toISOString().slice(0, 10)).toBe(new Date().toISOString().slice(0, 10));
  });

  it("does not lose a count when visits arrive at the same moment (an atomic upsert)", async () => {
    await Promise.all(Array.from({ length: 25 }, () => incrementVisit("wa2")));
    expect((await rows()).map((r) => [r.src, r.count])).toEqual([["wa2", 25]]);
  });

  it("gives at most 50 different labels a row per day, the rest are counted as other", async () => {
    for (let i = 0; i < MAX_LABELS_PER_DAY; i++) await incrementVisit(`l${i}`);
    expect(await db.landingVisit.count()).toBe(MAX_LABELS_PER_DAY);
    await incrementVisit("one-more");
    await incrementVisit("and-another");
    expect(await db.landingVisit.count()).toBe(MAX_LABELS_PER_DAY + 1);
    expect((await db.landingVisit.findUniqueOrThrow({ where: { day_src: await keyOf("other") } })).count).toBe(2);
    // A label that already has a row keeps counting under its own name.
    await incrementVisit("l0");
    expect((await db.landingVisit.findUniqueOrThrow({ where: { day_src: await keyOf("l0") } })).count).toBe(2);
  });

  async function keyOf(src: string) {
    const row = await db.landingVisit.findFirst({ where: { src } });
    return { day: (row ?? (await db.landingVisit.findFirstOrThrow())).day, src };
  }

  it("counts a normal visit with a valid label, a visit with an invalid label without one, and skips the rest", async () => {
    expect(await countLandingVisit(headersOf({ "user-agent": PERSON }), "WA1")).toBe(true);
    expect(await countLandingVisit(headersOf({ "user-agent": PERSON }), "bad label!")).toBe(true);
    expect(await countLandingVisit(headersOf({ "user-agent": PERSON }), ["wa1", "wa2"])).toBe(true);
    expect(await countLandingVisit(headersOf({ "user-agent": "Googlebot/2.1" }), "wa1")).toBe(false);
    expect(await countLandingVisit(headersOf({ "user-agent": PERSON, "sec-purpose": "prefetch" }), "wa1")).toBe(false);
    expect((await rows()).map((r) => [r.src, r.count])).toEqual([
      ["", 2],
      ["wa1", 1],
    ]);
  });

  it("never breaks the page when the database fails", async () => {
    await db.$executeRawUnsafe("ALTER TABLE landing_visit RENAME TO landing_visit_x");
    try {
      expect(await countLandingVisit(headersOf({ "user-agent": PERSON }), "wa1")).toBe(false);
    } finally {
      await db.$executeRawUnsafe("ALTER TABLE landing_visit_x RENAME TO landing_visit");
    }
  });

  it("stores nothing about the visitor: the table has a day, a label and a number", async () => {
    const columns = await db.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns WHERE table_name = 'landing_visit'`;
    expect(columns.map((c) => c.column_name).sort()).toEqual(["count", "day", "src"]);
    const [row] = await db.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM information_schema.table_constraints
      WHERE table_name = 'landing_visit' AND constraint_type = 'FOREIGN KEY'`;
    expect(row?.count).toBe(0);
  });
});

describe("the label travels with the request", () => {
  it("stores a valid label (lower-cased), drops an invalid one and never rejects the request for it", async () => {
    await createLead(lead({ src: "WA1" }), { clientIp: freshIp() });
    await createLead(lead({ src: "wa 1!" }), { clientIp: freshIp() });
    await createLead(lead({ src: ["wa1", "wa2"] }), { clientIp: freshIp() });
    await createLead(lead(), { clientIp: freshIp() });
    const all = await db.lead.findMany({ orderBy: { createdAt: "asc" } });
    expect(all.map((l) => l.src)).toEqual(["wa1", null, null, null]);
  });
});

describe("funnel", () => {
  it("joins visits and requests by day and label, newest day first", async () => {
    await db.landingVisit.createMany({
      data: [
        { day: new Date("2027-01-10"), src: "wa1", count: 40 },
        { day: new Date("2027-01-10"), src: "", count: 10 },
        { day: new Date("2027-01-11"), src: "tg1", count: 7 },
      ],
    });
    await db.lead.createMany({
      data: [
        {
          name: "А",
          company: "Б",
          phone: "+7 700 000 00 00",
          technicians: "1-5",
          src: "wa1",
          createdAt: new Date("2027-01-10T08:00:00Z"),
        },
        {
          name: "А",
          company: "Б",
          phone: "+7 700 000 00 00",
          technicians: "1-5",
          src: "wa1",
          createdAt: new Date("2027-01-10T23:30:00Z"),
        },
        {
          name: "А",
          company: "Б",
          phone: "+7 700 000 00 00",
          technicians: "1-5",
          createdAt: new Date("2027-01-10T09:00:00Z"),
        },
        {
          name: "А",
          company: "Б",
          phone: "+7 700 000 00 00",
          technicians: "1-5",
          src: "2gis1",
          createdAt: new Date("2027-01-12T09:00:00Z"),
        },
      ],
    });
    expect(await funnel()).toEqual([
      { day: "2027-01-12", src: "2gis1", visits: 0, leads: 1 },
      { day: "2027-01-11", src: "tg1", visits: 7, leads: 0 },
      { day: "2027-01-10", src: "", visits: 10, leads: 1 },
      { day: "2027-01-10", src: "wa1", visits: 40, leads: 2 },
    ]);
  });

  it("is empty without data", async () => {
    expect(await funnel()).toEqual([]);
  });
});

describe("formatFunnel", () => {
  it("shows the rows, the totals per label and the conversion", async () => {
    const { formatFunnel, conversion } = await import("./funnel");
    expect(formatFunnel([])).toBe("No visits and no requests yet.");
    expect(conversion({ visits: 40, leads: 2 })).toBe("5.0%");
    expect(conversion({ visits: 0, leads: 1 })).toBe("-");
    const text = formatFunnel([
      { day: "2027-01-11", src: "tg1", visits: 7, leads: 0 },
      { day: "2027-01-10", src: "", visits: 10, leads: 1 },
      { day: "2027-01-10", src: "wa1", visits: 40, leads: 2 },
      { day: "2027-01-09", src: "wa1", visits: 10, leads: 0 },
    ]);
    expect(text).toMatch(/2027-01-11\s+tg1\s+7\s+0\s+0\.0%/);
    expect(text).toMatch(/2027-01-10\s+\(none\)\s+10\s+1\s+10\.0%/);
    expect(text).toMatch(/\nwa1\s+50\s+2\s+4\.0%/);
    expect(text).toMatch(/\ntotal\s+67\s+3\s+4\.5%/);
    // The unlabelled row is listed after the labelled ones in the totals.
    expect(text.indexOf("\nwa1 ")).toBeLessThan(text.indexOf("\n(none) "));
  });
});
