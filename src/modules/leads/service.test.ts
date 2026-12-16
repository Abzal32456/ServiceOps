import { describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { NotFoundError, TooManyRequestsError, ValidationError } from "@/platform/errors";
import { createLead, deleteLead, leadKey, listLeads } from "./service";
import { LEAD_MAX_PER_HOUR, MAX_LEADS } from "./schema";

const valid = (overrides: Record<string, unknown> = {}) => ({
  name: "Айдар Нурланов",
  company: "ТОО «Холод-Сервис»",
  phone: "+7 700 000 00 00",
  technicians: "6-20",
  comment: "Сейчас заявки приходят в мессенджер",
  consent: true,
  ...overrides,
});

let ipCounter = 0;
const freshIp = () => `198.51.100.${(ipCounter += 1)}`;

describe("createLead", () => {
  it("stores a valid request exactly as given, with a creation time", async () => {
    await expect(createLead(valid(), { clientIp: freshIp() })).resolves.toEqual({ stored: true });
    const [lead, ...rest] = await listLeads();
    expect(rest).toHaveLength(0);
    expect(lead).toMatchObject({
      name: "Айдар Нурланов",
      company: "ТОО «Холод-Сервис»",
      phone: "+7 700 000 00 00",
      technicians: "6-20",
      comment: "Сейчас заявки приходят в мессенджер",
    });
    expect(Date.now() - lead!.createdAt.getTime()).toBeLessThan(60_000);
  });

  it("trims text and stores an empty or missing comment as null", async () => {
    await createLead(valid({ name: "  Айдар  ", comment: "   " }), { clientIp: freshIp() });
    await createLead(valid({ comment: undefined }), { clientIp: freshIp() });
    const all = await listLeads();
    expect(all.map((l) => l.comment)).toEqual([null, null]);
    expect(all.map((l) => l.name)).toContain("Айдар");
  });

  it("validates every field and stores nothing for an invalid request", async () => {
    const bad: Record<string, unknown>[] = [
      valid({ name: "" }),
      valid({ name: "А" }),
      valid({ company: " " }),
      valid({ phone: "abc" }),
      valid({ phone: "12345" }),
      valid({ phone: "+7 (700) 000-00-00; DROP TABLE lead" }),
      valid({ technicians: "100" }),
      valid({ technicians: undefined }),
      valid({ comment: "x".repeat(1001) }),
      valid({ consent: false }),
      valid({ consent: "on" }),
      valid({ consent: undefined }),
      valid({ name: "x".repeat(101) }),
    ];
    for (const input of bad) {
      await expect(createLead(input, { clientIp: freshIp() })).rejects.toBeInstanceOf(ValidationError);
    }
    await expect(createLead("nope")).rejects.toBeInstanceOf(ValidationError);
    expect(await db.lead.count()).toBe(0);
  });

  it("reports a missing consent on the consent field", async () => {
    const error = await createLead(valid({ consent: false }), { clientIp: freshIp() }).catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 400, fields: { consent: ["consent_required"] } });
  });

  it("accepts all four ranges", async () => {
    for (const technicians of ["1-5", "6-20", "21-50", "50+"]) {
      await createLead(valid({ technicians }), { clientIp: freshIp() });
    }
    expect((await listLeads()).map((l) => l.technicians).sort()).toEqual(["1-5", "21-50", "50+", "6-20"]);
  });

  it("answers a honeypot hit like a success but stores nothing and counts nothing against the address", async () => {
    const ip = freshIp();
    for (let i = 0; i < 10; i++) {
      await expect(createLead(valid({ website: "http://spam.example" }), { clientIp: ip })).resolves.toEqual({
        stored: false,
      });
    }
    expect(await db.lead.count()).toBe(0);
    expect(await db.loginAttempt.count()).toBe(0);
    // The same address is still free to send its real requests.
    await expect(createLead(valid(), { clientIp: ip })).resolves.toEqual({ stored: true });
  });

  it("limits one address to 3 requests per hour (429 with Retry-After) and writes nothing beyond that", async () => {
    const ip = freshIp();
    for (let i = 0; i < LEAD_MAX_PER_HOUR; i++) await createLead(valid({ name: `Имя ${i}` }), { clientIp: ip });
    const error = await createLead(valid({ name: "Лишний" }), { clientIp: ip }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TooManyRequestsError);
    expect(error).toMatchObject({ status: 429, code: "too_many_attempts" });
    const seconds = (error as TooManyRequestsError).retryAfterSeconds;
    expect(seconds).toBeGreaterThan(3500);
    expect(seconds).toBeLessThanOrEqual(3600);
    expect(await db.lead.count()).toBe(LEAD_MAX_PER_HOUR);
    // Another address is not affected.
    await expect(createLead(valid(), { clientIp: freshIp() })).resolves.toEqual({ stored: true });
  });

  it("keeps its counters apart from the login's and hashes the address", async () => {
    const ip = freshIp();
    await createLead(valid(), { clientIp: ip });
    const rows = await db.loginAttempt.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.key).toBe(leadKey(ip));
    expect(rows[0]!.key).not.toContain(ip);
    expect(leadKey(ip)).not.toBe(leadKey(null));
  });

  it("refuses with 429 leads_full at 500 rows, writes nothing, and the cap holds under concurrency", async () => {
    await db.lead.createMany({
      data: Array.from({ length: MAX_LEADS - 1 }, (_, i) => ({
        name: `Имя ${i}`,
        company: "Компания",
        phone: "+7 700 000 00 00",
        technicians: "1-5",
      })),
    });
    // Two requests at the same moment for the last free place: exactly one gets it.
    const results = await Promise.allSettled([
      createLead(valid({ name: "Первый" }), { clientIp: freshIp() }),
      createLead(valid({ name: "Второй" }), { clientIp: freshIp() }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ status: 429, code: "leads_full" });
    expect(await db.lead.count()).toBe(MAX_LEADS);
    await expect(createLead(valid(), { clientIp: freshIp() })).rejects.toMatchObject({ code: "leads_full" });
    expect(await db.lead.count()).toBe(MAX_LEADS);
  });
});

describe("listLeads and deleteLead", () => {
  it("lists newest first and deletes exactly the given id", async () => {
    await createLead(valid({ name: "Первая" }), { clientIp: freshIp() });
    await createLead(valid({ name: "Вторая" }), { clientIp: freshIp() });
    const [newest, oldest] = await listLeads();
    expect([newest!.name, oldest!.name]).toEqual(["Вторая", "Первая"]);
    await deleteLead(newest!.id);
    expect((await listLeads()).map((l) => l.name)).toEqual(["Первая"]);
  });

  it("answers not found for an unknown or malformed id and deletes nothing", async () => {
    await createLead(valid(), { clientIp: freshIp() });
    for (const id of ["019a0000-0000-7000-8000-000000000000", "oops", ""]) {
      await expect(deleteLead(id)).rejects.toBeInstanceOf(NotFoundError);
    }
    expect(await db.lead.count()).toBe(1);
  });
});

describe("the lead table is not tenant data", () => {
  it("has no organization_id and no foreign key to any table (ADR 0009)", async () => {
    const columns = await db.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns WHERE table_name = 'lead'`;
    expect(columns.map((c) => c.column_name).sort()).toEqual(
      ["comment", "company", "created_at", "id", "name", "phone", "src", "technicians"].sort(),
    );
    const [row] = await db.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM information_schema.table_constraints
      WHERE table_name = 'lead' AND constraint_type = 'FOREIGN KEY'`;
    expect(row?.count).toBe(0);
  });
});
