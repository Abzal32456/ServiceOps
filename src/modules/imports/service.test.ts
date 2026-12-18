import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAsset } from "@/modules/assets";
import type { AuthContext } from "@/platform/auth-context";
import { CSV_BOM, toCsv } from "@/platform/csv";
import { db } from "@/platform/db";
import {
  contextFor,
  createOrg,
  dropFailureTriggers,
  installFailureTrigger,
  seedDemoWorld,
} from "../../../tests/helpers";
import { encodeCp1251 } from "../../../tests/cp1251";
import {
  IMPORT_COLUMNS,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  MAX_IMPORTS_PER_DAY,
  importCsv,
  importTemplate,
  type ImportKind,
} from "./index";

let adminA: AuthContext;
let adminB: AuthContext;
let dispatcherA: AuthContext;
let technicianA: AuthContext;

async function addUser(organizationId: string, role: "dispatcher" | "technician") {
  const user = await db.user.create({
    data: { organizationId, email: `${role}-${organizationId}@import.test`, name: role, role, passwordHash: "x" },
  });
  return { userId: user.id, organizationId, role } as AuthContext;
}

beforeEach(async () => {
  const a = await createOrg("Alpha");
  const b = await createOrg("Beta");
  adminA = await contextFor(a.email);
  adminB = await contextFor(b.email);
  dispatcherA = await addUser(adminA.organizationId, "dispatcher");
  technicianA = await addUser(adminA.organizationId, "technician");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await dropFailureTriggers();
});

const utf8 = (text: string) => new TextEncoder().encode(text);
/** A file of the given kind with ";" and CRLF, as Excel writes it (UTF-8 without a BOM unless asked). */
const file = (kind: ImportKind, rows: string[][], bom = false) =>
  utf8(
    (bom ? CSV_BOM : "") +
      toCsv(
        IMPORT_COLUMNS[kind].map((c) => c.header),
        rows,
      ).slice(1),
  );
const customersFile = (...names: string[]) =>
  file(
    "customers",
    names.map((n) => [n, "", "", "", ""]),
  );
const check = (ctx: AuthContext, kind: ImportKind, bytes: Uint8Array) => importCsv(ctx, kind, "check", bytes);
const commit = (ctx: AuthContext, kind: ImportKind, bytes: Uint8Array) => importCsv(ctx, kind, "commit", bytes);
const customerCount = (ctx: AuthContext) => db.customer.count({ where: { organizationId: ctx.organizationId } });
const importAudits = (ctx: AuthContext) =>
  db.auditLog.findMany({ where: { organizationId: ctx.organizationId, entityType: "import" } });
const code = (promise: Promise<unknown>) =>
  promise.then(
    () => "ok",
    (e: { code?: string }) => e.code ?? String(e),
  );

async function customer(ctx: AuthContext, name: string, archived = false) {
  return db.customer.create({
    data: { organizationId: ctx.organizationId, name, ...(archived ? { archivedAt: new Date() } : {}) },
  });
}
async function location(ctx: AuthContext, customerId: string, name: string, archived = false) {
  return db.location.create({
    data: {
      organizationId: ctx.organizationId,
      customerId,
      name,
      address: "г. Караганда, ул. Мира, 1",
      ...(archived ? { archivedAt: new Date() } : {}),
    },
  });
}

const ADDRESS = "г. Караганда, ул. Южная, 1";

describe("templates", () => {
  it("has the title row and two example rows, in UTF-8 with a BOM and ';'", () => {
    for (const kind of ["customers", "locations", "assets"] as const) {
      const { fileName, content } = importTemplate(dispatcherA, kind);
      expect(fileName).toBe(`import-${kind}.csv`);
      expect(content.startsWith(CSV_BOM)).toBe(true);
      const lines = content.slice(1).trimEnd().split("\r\n");
      expect(lines).toHaveLength(3);
      expect(lines[0]).toBe(IMPORT_COLUMNS[kind].map((c) => c.header).join(";"));
    }
  });

  it("is a file the import reads: the three templates import their examples in turn; with no customers the others find none", async () => {
    await expect(check(adminB, "locations", utf8(importTemplate(adminB, "locations").content))).resolves.toMatchObject({
      created: 0,
      errorCount: 2,
    });
    await expect(commit(adminA, "customers", utf8(importTemplate(adminA, "customers").content))).resolves.toMatchObject(
      {
        created: 2,
        committed: true,
      },
    );
    const phones = (await db.customer.findMany({ where: { organizationId: adminA.organizationId } })).map(
      (c) => c.phone,
    );
    expect(phones).toContain("8 (700) 123-45-67");
    await expect(commit(adminA, "locations", utf8(importTemplate(adminA, "locations").content))).resolves.toMatchObject(
      {
        created: 2,
      },
    );
    const assets = utf8(importTemplate(adminA, "assets").content);
    await expect(commit(adminA, "assets", assets)).resolves.toMatchObject({ created: 2 });
    await expect(check(adminA, "assets", assets)).resolves.toMatchObject({
      created: 1, // no serial number on the second row: always new
      skippedCount: 1, // the same serial number at the same site
    });
  });

  it("is not for a technician", () => {
    expect(() => importTemplate(technicianA, "customers")).toThrow(expect.objectContaining({ status: 403 }));
  });
});

describe("customers", () => {
  it("a check writes nothing and says what would happen; a commit writes it and one audit record with numbers only", async () => {
    const bytes = file("customers", [
      ["ТОО Север", "Иван", "+7 700 123 45 67", "IVAN@Example.COM", "заметка"],
      ["ИП Юг", "", "", "", ""],
    ]);
    const dry = await check(dispatcherA, "customers", bytes);
    expect(dry).toMatchObject({
      kind: "customers",
      committed: false,
      rows: 2,
      created: 2,
      skippedCount: 0,
      errorCount: 0,
    });
    expect(await customerCount(adminA)).toBe(0);
    expect(await importAudits(adminA)).toHaveLength(0);

    const done = await commit(dispatcherA, "customers", bytes);
    expect(done).toMatchObject({ committed: true, created: 2 });
    const saved = await db.customer.findFirstOrThrow({
      where: { organizationId: adminA.organizationId, name: "ТОО Север" },
    });
    expect(saved).toMatchObject({
      contactName: "Иван",
      phone: "+7 700 123 45 67",
      email: "ivan@example.com",
      notes: "заметка",
    });

    const audits = await importAudits(adminA);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: "import", actorUserId: dispatcherA.userId, before: null });
    expect(audits[0]!.after).toEqual({
      importId: audits[0]!.entityId,
      kind: "customers",
      rows: 2,
      created: 2,
      skipped: 0,
    });
    // The content of the file is nowhere in the log.
    expect(JSON.stringify(audits[0])).not.toMatch(/Север|Юг|Иван|ivan|700/);
  });

  it("skips duplicates: by normalized name (case, spaces), archived ones included, and repeats inside the file", async () => {
    await customer(adminA, "ТОО Север");
    await customer(adminA, "Старый клиент", true);
    const result = await commit(
      adminA,
      "customers",
      customersFile("  тоо   СЕВЕР ", "Старый клиент", "Новый", "новый", "Другой"),
    );
    expect(result).toMatchObject({ rows: 5, created: 2, skippedCount: 3, errorCount: 0 });
    expect(result.skipped).toEqual([
      { row: 2, value: "тоо   СЕВЕР", reason: "exists" },
      { row: 3, value: "Старый клиент", reason: "exists" },
      { row: 5, value: "новый", reason: "repeated_in_file" },
    ]);
    const names = (await db.customer.findMany({ where: { organizationId: adminA.organizationId } })).map((c) => c.name);
    expect(names.sort()).toEqual(["Другой", "Новый", "Старый клиент", "ТОО Север"].sort());
    expect((await importAudits(adminA))[0]!.after).toMatchObject({
      kind: "customers",
      rows: 5,
      created: 2,
      skipped: 3,
    });
  });

  it("a file where everything is a duplicate commits nothing and writes no audit record (the check says so)", async () => {
    await customer(adminA, "ТОО Север");
    const bytes = customersFile("ТОО Север");
    await expect(check(adminA, "customers", bytes)).resolves.toMatchObject({ created: 0, skippedCount: 1 });
    expect(await code(commit(adminA, "customers", bytes))).toBe("import_nothing_to_create");
    expect(await importAudits(adminA)).toHaveLength(0);
  });
});

describe("locations and assets: links go by name, to this organization's records only", () => {
  it("places a location under the customer named in the file", async () => {
    const c = await customer(adminA, "ТОО Север");
    const result = await commit(adminA, "locations", file("locations", [["тоо север", "Склад", ADDRESS, "", "", ""]]));
    expect(result).toMatchObject({ created: 1 });
    expect(await db.location.findFirstOrThrow({ where: { organizationId: adminA.organizationId } })).toMatchObject({
      customerId: c.id,
      name: "Склад",
      address: ADDRESS,
    });
  });

  it("never links to another organization's customer or site: they do not exist for the caller", async () => {
    const cb = await customer(adminB, "Чужой клиент");
    const lb = await location(adminB, cb.id, "Чужой склад");
    const locations = await check(
      adminA,
      "locations",
      file("locations", [["Чужой клиент", "Склад", ADDRESS, "", "", ""]]),
    );
    expect(locations.errors).toEqual([{ row: 2, field: "Клиент", reason: "customer_not_found" }]);
    const assets = await check(
      adminA,
      "assets",
      file("assets", [["Чужой клиент", "Чужой склад", "Агрегат", "hvac", "", "", "", "", ""]]),
    );
    expect(assets.errors).toEqual([{ row: 2, field: "Клиент", reason: "customer_not_found" }]);
    // Even with the same names in both organizations, a commit only ever touches the caller's.
    const ca = await customer(adminA, "Чужой клиент");
    await commit(adminA, "locations", file("locations", [["Чужой клиент", "Чужой склад", ADDRESS, "", "", ""]]));
    expect(await db.location.count({ where: { organizationId: adminA.organizationId, customerId: ca.id } })).toBe(1);
    expect(await db.location.count({ where: { organizationId: adminB.organizationId } })).toBe(1);
    expect(await db.location.findUniqueOrThrow({ where: { id: lb.id } })).toMatchObject({ customerId: cb.id });
    // A site of the other organization is not found by name either, even under a customer of the same name.
    const sites = await check(
      adminA,
      "assets",
      file("assets", [["Чужой клиент", "Чужой склад", "Агрегат", "hvac", "", "", "", "", ""]]),
    );
    expect(sites).toMatchObject({ created: 1, errorCount: 0 });
    const ownOnly = await check(
      adminA,
      "assets",
      file("assets", [["Чужой клиент", "Склад Беты", "Агрегат", "hvac", "", "", "", "", ""]]),
    );
    expect(ownOnly.errors).toEqual([{ row: 2, field: "Объект", reason: "location_not_found" }]);
  });

  it("an unknown, archived or ambiguous customer is a row error under the column 'Клиент'", async () => {
    await customer(adminA, "Архивный", true);
    await customer(adminA, "Двойник");
    await customer(adminA, "двойник");
    const row = (customerName: string) => [customerName, "Склад", ADDRESS, "", "", ""];
    const result = await check(
      adminA,
      "locations",
      file("locations", [row("Нет такого"), row("Архивный"), row("ДВОЙНИК"), row("")]),
    );
    expect(result.errors).toEqual([
      { row: 2, field: "Клиент", reason: "customer_not_found" },
      { row: 3, field: "Клиент", reason: "customer_archived" },
      { row: 4, field: "Клиент", reason: "ambiguous_customer" },
      { row: 5, field: "Клиент", reason: "customer_not_found" },
    ]);
  });

  it("locations: a duplicate is the same name under the same customer; the same name under another customer is new", async () => {
    const c1 = await customer(adminA, "Первый");
    await customer(adminA, "Второй");
    await location(adminA, c1.id, "Склад");
    await location(adminA, c1.id, "Закрытый", true);
    const result = await commit(
      adminA,
      "locations",
      file("locations", [
        ["Первый", " склад ", ADDRESS, "", "", ""],
        ["Второй", "Склад", ADDRESS, "", "", ""],
        ["Второй", "СКЛАД", ADDRESS, "", "", ""],
        ["Первый", "Закрытый", ADDRESS, "", "", ""],
        ["Первый", "Магазин", ADDRESS, "", "", ""],
      ]),
    );
    expect(result).toMatchObject({ created: 2, skippedCount: 3 });
    expect(result.skipped.map((s) => [s.row, s.reason])).toEqual([
      [2, "exists"],
      [4, "repeated_in_file"],
      [5, "exists"],
    ]);
  });

  it("assets: located by customer + site name, a site of another customer with the same name is not confused", async () => {
    const c1 = await customer(adminA, "Первый");
    const c2 = await customer(adminA, "Второй");
    const l1 = await location(adminA, c1.id, "Котельная");
    const l2 = await location(adminA, c2.id, "Котельная");
    await commit(
      adminA,
      "assets",
      file("assets", [
        [
          "Первый",
          "Котельная",
          "Насос",
          "Холодильное оборудование",
          "Grundfos",
          "CM 5",
          "S-1",
          "15.03.2022",
          "заметка",
        ],
        ["Второй", "котельная", "Бойлер", "other", "", "", "", "2020-01-31", ""],
      ]),
    );
    const assets = await db.asset.findMany({
      where: { organizationId: adminA.organizationId },
      orderBy: { name: "desc" },
    });
    expect(assets.map((a) => [a.name, a.locationId, a.category])).toEqual([
      ["Насос", l1.id, "refrigeration"],
      ["Бойлер", l2.id, "other"],
    ]);
    expect(assets[0]).toMatchObject({ manufacturer: "Grundfos", model: "CM 5", serialNumber: "S-1", notes: "заметка" });
    expect(assets[0]!.installedAt?.toISOString()).toBe("2022-03-15T00:00:00.000Z");
    expect(assets[1]!.installedAt?.toISOString()).toBe("2020-01-31T00:00:00.000Z");
    // Every asset gets its own QR token, like an asset created in the app.
    expect(assets[0]!.qrToken).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    expect(new Set(assets.map((a) => a.qrToken)).size).toBe(2);
  });

  it("assets: an unknown, archived or ambiguous site is a row error under 'Объект'", async () => {
    const c = await customer(adminA, "Первый");
    await location(adminA, c.id, "Закрытый", true);
    await location(adminA, c.id, "Двойник");
    await location(adminA, c.id, "двойник");
    const row = (site: string) => ["Первый", site, "Насос", "hvac", "", "", "", "", ""];
    const result = await check(adminA, "assets", file("assets", [row("Нет"), row("Закрытый"), row("Двойник")]));
    expect(result.errors).toEqual([
      { row: 2, field: "Объект", reason: "location_not_found" },
      { row: 3, field: "Объект", reason: "location_archived" },
      { row: 4, field: "Объект", reason: "ambiguous_location" },
    ]);
  });

  it("assets: the same serial number at the same site is skipped, at another site it is new, no serial number is always new", async () => {
    const c = await customer(adminA, "Первый");
    const l1 = await location(adminA, c.id, "Склад");
    const l2 = await location(adminA, c.id, "Офис");
    await db.asset.create({
      data: {
        organizationId: adminA.organizationId,
        locationId: l1.id,
        name: "Старый",
        category: "hvac",
        serialNumber: "SN-1",
        qrToken: "t-old",
      },
    });
    const row = (site: string, serial: string) => ["Первый", site, "Насос", "hvac", "", "", serial, "", ""];
    const bytes = file("assets", [
      row("Склад", "sn-1"), // exists (case-insensitive)
      row("Офис", "SN-1"), // another site: new
      row("Офис", " SN-1 "), // repeated in the file
      row("Склад", ""), // no serial: new
      row("Склад", ""), // no serial: new again
      row("Склад", "SN-2"),
    ]);
    const result = await commit(adminA, "assets", bytes);
    expect(result).toMatchObject({ rows: 6, created: 4, skippedCount: 2 });
    expect(result.skipped.map((s) => [s.row, s.reason])).toEqual([
      [2, "exists"],
      [4, "repeated_in_file"],
    ]);
    expect(await db.asset.count({ where: { locationId: l1.id } })).toBe(4); // Старый + 2 without serial + SN-2
    expect(await db.asset.count({ where: { locationId: l2.id } })).toBe(1);
    // A second run: only the rows without a serial number are new again.
    await expect(check(adminA, "assets", bytes)).resolves.toMatchObject({ created: 2, skippedCount: 4 });
  });
});

describe("row errors", () => {
  it("lists row (as a spreadsheet numbers them), column and reason, and a commit writes nothing at all", async () => {
    await customer(adminA, "Первый");
    const bytes = file("locations", [
      ["Первый", "Хороший", ADDRESS, "", "", ""], // 2: fine
      ["Первый", "X", "Мир", "", "123", ""], // 3: name too short, address too short, phone invalid
      ["Первый", "", ADDRESS, "", "", ""], // 4: name required
    ]);
    const result = await check(adminA, "locations", bytes);
    expect(result.errors).toEqual([
      { row: 3, field: "Название", reason: "too_short" },
      { row: 3, field: "Адрес", reason: "too_short" },
      { row: 3, field: "Телефон", reason: "invalid_phone" },
      { row: 4, field: "Название", reason: "required" },
    ]);
    expect(result).toMatchObject({ rows: 3, created: 1, errorCount: 4 });
    expect(await code(commit(adminA, "locations", bytes))).toBe("import_has_errors");
    expect(await db.location.count({ where: { organizationId: adminA.organizationId } })).toBe(0);
    expect(await importAudits(adminA)).toHaveLength(0);
  });

  it("customers: e-mail and phone are checked like in the app form", async () => {
    const result = await check(adminA, "customers", file("customers", [["Первый", "", "abc", "не почта", ""]]));
    expect(result.errors).toEqual([
      { row: 2, field: "Телефон", reason: "invalid_phone" },
      { row: 2, field: "Email", reason: "invalid_email" },
    ]);
  });

  it("assets: category by its label or code, in any case; the date as DD.MM.YYYY or YYYY-MM-DD, never in the future or impossible", async () => {
    const c = await customer(adminA, "Первый");
    await location(adminA, c.id, "Склад");
    const row = (category: string, date: string) => ["Первый", "Склад", "Насос", category, "", "", "", date, ""];
    const ok = await check(
      adminA,
      "assets",
      file("assets", [
        row("ХОЛОДИЛЬНОЕ ОБОРУДОВАНИЕ", "1.2.2020"),
        row("Вентиляция и кондиционирование", "2020-02-29"),
        row("Другое", ""),
        row("HVAC", "31.12.2019"),
      ]),
    );
    expect(ok).toMatchObject({ created: 4, errorCount: 0 });
    const bad = await check(
      adminA,
      "assets",
      file("assets", [
        row("Лодка", ""),
        row("hvac", "30.02.2020"),
        row("hvac", "01.01.2999"),
        row("hvac", "вчера"),
        row("", ""),
      ]),
    );
    expect(bad.errors).toEqual([
      { row: 2, field: "Тип оборудования", reason: "invalid_category" },
      { row: 3, field: "Дата установки", reason: "invalid_date" },
      { row: 4, field: "Дата установки", reason: "date_in_future" },
      { row: 5, field: "Дата установки", reason: "invalid_date" },
      { row: 6, field: "Тип оборудования", reason: "invalid_category" },
    ]);
  });

  it("counts a row by the record, not by the text line: a quoted line break does not shift the numbers", async () => {
    const head = IMPORT_COLUMNS.customers.map((c) => c.header).join(";");
    const text = `${head}\r\n"Первый";"две\r\nстроки";;;\r\n\r\nВторой;;плохой;;\r\n`;
    const result = await check(adminA, "customers", utf8(text));
    expect(result).toMatchObject({ rows: 2, created: 1 });
    expect(result.errors).toEqual([{ row: 4, field: "Телефон", reason: "invalid_phone" }]);
  });

  it("lists at most 200 errors and counts all of them", async () => {
    const rows = Array.from({ length: 300 }, (_, i) => [`Клиент ${i}`, "", "abc", "", ""]);
    const result = await check(adminA, "customers", file("customers", rows));
    expect(result.errorCount).toBe(300);
    expect(result.errors).toHaveLength(200);
    expect(result.errors[0]).toEqual({ row: 2, field: "Телефон", reason: "invalid_phone" });
  });
});

describe("the file itself", () => {
  const header = IMPORT_COLUMNS.customers.map((c) => c.header).join(";");

  it.each([
    ["an unknown column", `${header};Цвет\r\nПервый;;;;;красный\r\n`, "import_unknown_columns"],
    ["a missing required column", "Контактное лицо;Телефон\r\nИван;\r\n", "import_missing_columns"],
    ["a repeated column", `${header};Телефон\r\nПервый;;;;;\r\n`, "import_repeated_columns"],
    ["no data rows", `${header}\r\n\r\n`, "import_empty"],
    ["an empty text", "   \r\n", "import_empty"],
    ["a quote that never closes", `${header}\r\n"Первый;;;;\r\n`, "csv_malformed"],
  ])("refuses %s", async (_name, text, expected) => {
    expect(await code(check(adminA, "customers", utf8(text)))).toBe(expected);
  });

  it("names the columns in the refusal", async () => {
    await expect(check(adminA, "customers", utf8(`${header};Цвет\r\nПервый;;;;;красный\r\n`))).rejects.toMatchObject({
      status: 400,
      fields: { columns: ["Цвет"] },
    });
    await expect(check(adminA, "assets", utf8("Клиент;Название\r\nПервый;Насос\r\n"))).rejects.toMatchObject({
      code: "import_missing_columns",
      fields: { columns: ["Объект", "Тип оборудования"] },
    });
  });

  it("refuses an empty file", async () => {
    expect(await code(check(adminA, "customers", new Uint8Array()))).toBe("import_empty");
  });

  it("takes the columns in any order, matches the titles without regard to case, and lets optional columns be absent", async () => {
    const text = "  телефон ;НАЗВАНИЕ\r\n+7 700 000 00 00;Первый\r\n";
    await expect(commit(adminA, "customers", utf8(text))).resolves.toMatchObject({ created: 1 });
    expect(await db.customer.findFirstOrThrow({ where: { organizationId: adminA.organizationId } })).toMatchObject({
      name: "Первый",
      phone: "+7 700 000 00 00",
    });
  });

  it("stray cells under an untitled column are a row error; an empty untitled column (what Excel adds) is not", async () => {
    await expect(check(adminA, "customers", utf8(`${header};\r\nПервый;;;;;\r\n`))).resolves.toMatchObject({
      created: 1,
      errorCount: 0,
    });
    const result = await check(adminA, "customers", utf8(`${header};\r\nПервый;;;;;лишнее\r\n`));
    expect(result.errors).toEqual([{ row: 2, field: "#6", reason: "import_extra_cell" }]);
  });

  it("restores what the export neutralized: a leading apostrophe in front of = + - @ is not part of the value", async () => {
    await commit(adminA, "customers", utf8(`${header}\r\n'=Формула;;'+7 700 000 00 00;;'-заметка\r\n`));
    expect(await db.customer.findFirstOrThrow({ where: { organizationId: adminA.organizationId } })).toMatchObject({
      name: "=Формула",
      phone: "+7 700 000 00 00",
      notes: "-заметка",
    });
  });
});

describe("encodings and delimiters", () => {
  const text =
    'Название;Контактное лицо;Телефон;Email;Заметки\r\n"Кафе «Ёлка»; №1";"Иван ""Ваня"" П.";;;"две\r\nстроки, и запятая"\r\nИП Юг;;;;\r\n';
  const expectSaved = async () => {
    const saved = await db.customer.findMany({ where: { organizationId: adminA.organizationId } });
    expect(saved.map((c) => c.name).sort()).toEqual(["Кафе «Ёлка»; №1", "ИП Юг"].sort());
    expect(saved.find((c) => c.name.startsWith("Кафе"))).toMatchObject({
      contactName: 'Иван "Ваня" П.',
      notes: "две\r\nстроки, и запятая",
    });
  };

  it("reads UTF-8 without a BOM", async () => {
    await expect(commit(adminA, "customers", utf8(text))).resolves.toMatchObject({
      encoding: "utf-8",
      delimiter: ";",
      created: 2,
    });
    await expectSaved();
  });

  it("reads UTF-8 with a BOM", async () => {
    await expect(commit(adminA, "customers", utf8(CSV_BOM + text))).resolves.toMatchObject({
      encoding: "utf-8",
      created: 2,
    });
    await expectSaved();
  });

  it("reads Windows-1251", async () => {
    await expect(commit(adminA, "customers", encodeCp1251(text))).resolves.toMatchObject({
      encoding: "windows-1251",
      created: 2,
    });
    await expectSaved();
  });

  it("reads ',' as the delimiter (UTF-8 and Windows-1251)", async () => {
    const asComma =
      'Название,Контактное лицо,Телефон,Email,Заметки\r\n"Кафе «Ёлка»; №1","Иван ""Ваня"" П.",,,"две\r\nстроки, и запятая"\r\nИП Юг,,,,\r\n';
    await expect(check(adminA, "customers", utf8(asComma))).resolves.toMatchObject({ delimiter: ",", created: 2 });
    await expect(check(adminA, "customers", encodeCp1251(asComma))).resolves.toMatchObject({
      delimiter: ",",
      encoding: "windows-1251",
      created: 2,
    });
  });

  it("refuses other encodings with an explicit code: UTF-16 (BOM or not), DOS 866, binary data", async () => {
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);
    const utf16NoBom = Buffer.from(text, "utf16le");
    const cp866 = Uint8Array.from([0x8d, 0xa0, 0xa7, 0xa2, 0xa0, 0xad, 0xa8, 0xa5, 0x3b, 0x0d, 0x0a]);
    const binary = Uint8Array.from({ length: 300 }, (_, i) => (i * 37) % 256);
    for (const bytes of [utf16, utf16NoBom, cp866, binary]) {
      expect(await code(check(adminA, "customers", bytes))).toBe("unsupported_encoding");
    }
    expect(await customerCount(adminA)).toBe(0);
  });
});

describe("limits", () => {
  it("accepts a file of exactly 1 MB and refuses one byte more", async () => {
    const head = `${IMPORT_COLUMNS.customers.map((c) => c.header).join(";")}\r\nПервый;;;;\r\n`;
    const pad = (bytes: number) => utf8(head + " ".repeat(bytes - utf8(head).length)); // trailing blanks are not rows
    expect(pad(MAX_IMPORT_BYTES).length).toBe(MAX_IMPORT_BYTES);
    await expect(check(adminA, "customers", pad(MAX_IMPORT_BYTES))).resolves.toMatchObject({ created: 1 });
    await expect(check(adminA, "customers", pad(MAX_IMPORT_BYTES + 1))).rejects.toMatchObject({
      status: 413,
      code: "import_file_too_large",
    });
    await expect(commit(adminA, "customers", pad(MAX_IMPORT_BYTES + 1))).rejects.toMatchObject({
      code: "import_file_too_large",
    });
  });

  it("accepts 1000 rows and refuses 1001; blank lines are not rows", async () => {
    const names = (n: number) => Array.from({ length: n }, (_, i) => `Клиент ${String(i).padStart(4, "0")}`);
    expect(MAX_IMPORT_ROWS).toBe(1000);
    const thousand = customersFile(...names(1000));
    await expect(commit(adminA, "customers", thousand)).resolves.toMatchObject({ rows: 1000, created: 1000 });
    expect(await customerCount(adminA)).toBe(1000);
    await expect(check(adminA, "customers", customersFile(...names(1001)))).rejects.toMatchObject({
      status: 413,
      code: "import_too_many_rows",
    });
    const withBlanks = utf8(`${new TextDecoder().decode(thousand)}${"\r\n".repeat(50)}`);
    await expect(check(adminB, "customers", withBlanks)).resolves.toMatchObject({ rows: 1000, created: 1000 });
    // Importing the same file again: everything is a duplicate.
    await expect(check(adminA, "customers", thousand)).resolves.toMatchObject({ created: 0, skippedCount: 1000 });
  }, 120_000);

  it("allows 20 committed imports in 24 hours per organization and refuses the 21st with the time to wait; a check and other organizations are not affected", async () => {
    expect(MAX_IMPORTS_PER_DAY).toBe(20);
    const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);
    await db.auditLog.createMany({
      data: Array.from({ length: 19 }, (_, i) => ({
        organizationId: adminA.organizationId,
        actorUserId: adminA.userId,
        entityType: "import",
        entityId: crypto.randomUUID(),
        action: "import",
        createdAt: hoursAgo(i === 0 ? 20 : 1),
      })),
    });
    await expect(commit(adminA, "customers", customersFile("Двадцатый"))).resolves.toMatchObject({ created: 1 });
    const refused = await commit(adminA, "customers", customersFile("Двадцать первый")).catch((e: unknown) => e);
    expect(refused).toMatchObject({ status: 429, code: "import_daily_limit" });
    // The slot that frees first is the 20-hours-old one: in about 4 hours.
    const wait = (refused as { retryAfterSeconds: number }).retryAfterSeconds;
    expect(wait).toBeGreaterThan(3.9 * 3600);
    expect(wait).toBeLessThanOrEqual(4 * 3600);
    expect(await customerCount(adminA)).toBe(1);
    await expect(check(adminA, "customers", customersFile("Двадцать первый"))).resolves.toMatchObject({ created: 1 });
    await expect(commit(adminB, "customers", customersFile("Двадцать первый"))).resolves.toMatchObject({ created: 1 });
    // The 20-hours-old import leaves the window after 24 hours: age it, and one slot is free again.
    await db.$executeRawUnsafe(
      `UPDATE audit_log SET created_at = now() - interval '25 hours' WHERE organization_id = '${adminA.organizationId}'::uuid AND entity_type = 'import' AND created_at < now() - interval '10 hours'`,
    );
    await expect(commit(adminA, "customers", customersFile("Двадцать первый"))).resolves.toMatchObject({ created: 1 });
  });
});

describe("1000 rows with an audit record each", () => {
  it("commits 1000 customers, 1000 locations and 1000 assets, each with its audit record, well inside the transaction limit", async () => {
    const timings: Record<string, number> = {};
    const timed = async (name: string, run: () => Promise<unknown>) => {
      const started = performance.now();
      await run();
      timings[name] = Math.round(performance.now() - started);
    };
    const names = Array.from({ length: 1000 }, (_, i) => `Клиент ${String(i).padStart(4, "0")}`);
    await timed("customers", () => commit(adminA, "customers", customersFile(...names)));
    const c = await db.customer.findFirstOrThrow({ where: { organizationId: adminA.organizationId, name: names[0]! } });
    const sites = names.map((_, i) => ["Клиент 0000", `Склад ${String(i).padStart(4, "0")}`, ADDRESS, "", "", ""]);
    await timed("locations", () => commit(adminA, "locations", file("locations", sites)));
    const assets = names.map((_, i) => [
      "Клиент 0000",
      `Склад ${String(i % 1000).padStart(4, "0")}`,
      `Агрегат ${i}`,
      "hvac",
      "Производитель",
      "Модель",
      `SN-${i}`,
      "15.03.2022",
      "Заметка о состоянии агрегата",
    ]);
    await timed("assets", () => commit(adminA, "assets", file("assets", assets)));

    expect(c).toBeTruthy();
    const where = { organizationId: adminA.organizationId };
    expect(await db.auditLog.count({ where: { ...where, action: "import_create", entityType: "customer" } })).toBe(
      1000,
    );
    expect(await db.auditLog.count({ where: { ...where, action: "import_create", entityType: "location" } })).toBe(
      1000,
    );
    expect(await db.auditLog.count({ where: { ...where, action: "import_create", entityType: "asset" } })).toBe(1000);
    expect(await db.auditLog.count({ where: { ...where, action: "import" } })).toBe(3);
    // Far below the 60 s of the transaction, even on a slow CI runner.
    for (const [name, ms] of Object.entries(timings)) expect(ms, name).toBeLessThan(20_000);
  }, 180_000);
});

describe("all or nothing", () => {
  it("rolls back every row when the database fails at the end of the transaction", async () => {
    await installFailureTrigger("commit", "customer");
    expect(await code(commit(adminA, "customers", customersFile("Первый", "Второй", "Третий")))).not.toBe("ok");
    expect(await customerCount(adminA)).toBe(0);
    expect(await importAudits(adminA)).toHaveLength(0);
  });

  it("rolls back the rows when the audit record cannot be written (rows first, audit last)", async () => {
    await customer(adminA, "Первый");
    await installFailureTrigger("audit-insert", "asset", "import");
    const bytes = file("locations", [
      ["Первый", "Склад 1", ADDRESS, "", "", ""],
      ["Первый", "Склад 2", ADDRESS, "", "", ""],
    ]);
    expect(await code(commit(adminA, "locations", bytes))).not.toBe("ok");
    expect(await db.location.count({ where: { organizationId: adminA.organizationId } })).toBe(0);
    expect(await importAudits(adminA)).toHaveLength(0);
  });

  it("rolls back asset rows too", async () => {
    const c = await customer(adminA, "Первый");
    await location(adminA, c.id, "Склад");
    await installFailureTrigger("commit", "asset");
    const bytes = file("assets", [
      ["Первый", "Склад", "Насос 1", "hvac", "", "", "S-1", "", ""],
      ["Первый", "Склад", "Насос 2", "hvac", "", "", "S-2", "", ""],
    ]);
    expect(await code(commit(adminA, "assets", bytes))).not.toBe("ok");
    expect(await db.asset.count({ where: { organizationId: adminA.organizationId } })).toBe(0);
    await dropFailureTriggers();
    await expect(commit(adminA, "assets", bytes)).resolves.toMatchObject({ created: 2 });
  });

  it("two commits of the same file at the same time create the rows once", async () => {
    const bytes = customersFile("Первый", "Второй");
    const results = await Promise.allSettled([commit(adminA, "customers", bytes), commit(adminA, "customers", bytes)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected").map((r) => (r as PromiseRejectedResult).reason.code)).toEqual(
      ["import_nothing_to_create"],
    );
    expect(await customerCount(adminA)).toBe(2);
    expect(await importAudits(adminA)).toHaveLength(1);
  });
});

describe("audit: one record per created row", () => {
  const perRecord = (ctx: AuthContext) =>
    db.auditLog.findMany({ where: { organizationId: ctx.organizationId, action: "import_create" } });

  it("customers: every created row has an import_create record with the same importId, before null, and the fields of its row; skipped duplicates have none", async () => {
    await customer(adminA, "Уже есть");
    const bytes = file("customers", [
      ["Уже есть", "", "", "", ""],
      ["Новый 1", "Иван", "+7 700 000 00 00", "A@B.KZ", "заметка"],
      ["Новый 2", "", "", "", ""],
      ["новый 2", "", "", "", ""],
    ]);
    const result = await commit(adminA, "customers", bytes);
    expect(result).toMatchObject({ created: 2, skippedCount: 2 });
    const created = await db.customer.findMany({
      where: { organizationId: adminA.organizationId, name: { startsWith: "Новый" } },
    });
    const records = await perRecord(adminA);
    expect(records).toHaveLength(2); // nothing for the existing customer, nothing for the repeat
    const [summary] = await importAudits(adminA);
    const importId = summary!.entityId;
    expect(summary).toMatchObject({ action: "import", after: { importId, created: 2, skipped: 2 } });
    for (const row of created) {
      const entry = records.find((r) => r.entityId === row.id)!;
      expect(entry, row.name).toBeDefined();
      expect(entry).toMatchObject({
        entityType: "customer",
        action: "import_create",
        actorUserId: adminA.userId,
        organizationId: adminA.organizationId,
        before: null,
      });
      expect(entry.after).toEqual({
        name: row.name,
        contactName: row.contactName,
        phone: row.phone,
        email: row.email,
        notes: row.notes,
        archivedAt: null,
        importId,
      });
    }
    expect(records.find((r) => (r.after as { name: string }).name === "Новый 1")!.after).toMatchObject({
      email: "a@b.kz",
      phone: "+7 700 000 00 00",
    });
  });

  it("locations: entity type location, the fields of an ordinary location, the same importId", async () => {
    const c = await customer(adminA, "Первый");
    await commit(
      adminA,
      "locations",
      file("locations", [
        ["Первый", "Склад", ADDRESS, "Пётр", "+7 700 111 22 33", "вход со двора"],
        ["Первый", "Офис", ADDRESS, "", "", ""],
      ]),
    );
    const records = await perRecord(adminA);
    expect(records).toHaveLength(2);
    const rows = await db.location.findMany({ where: { organizationId: adminA.organizationId } });
    const [summary] = await importAudits(adminA);
    for (const row of rows) {
      const entry = records.find((r) => r.entityId === row.id)!;
      expect(entry).toMatchObject({ entityType: "location", before: null });
      expect(entry.after).toEqual({
        customerId: c.id,
        name: row.name,
        address: ADDRESS,
        contactName: row.contactName,
        phone: row.phone,
        accessNotes: row.accessNotes,
        archivedAt: null,
        importId: summary!.entityId,
      });
    }
  });

  it("assets: the same fields as the audit record of an asset created in the app, plus importId, and never the QR token", async () => {
    const c = await customer(adminA, "Первый");
    const l = await location(adminA, c.id, "Склад");
    await commit(
      adminA,
      "assets",
      file("assets", [["Первый", "Склад", "Насос", "hvac", "Grundfos", "CM 5", "S-1", "15.03.2022", "заметка"]]),
    );
    const manual = await createAsset(adminA, {
      locationId: l.id,
      name: "Насос",
      category: "hvac",
      manufacturer: "Grundfos",
      model: "CM 5",
      serialNumber: "S-2",
      installedAt: "2022-03-15",
      notes: "заметка",
    });
    const imported = await db.asset.findFirstOrThrow({
      where: { organizationId: adminA.organizationId, serialNumber: "S-1" },
    });
    const [entry] = await perRecord(adminA);
    const ordinary = await db.auditLog.findFirstOrThrow({
      where: { entityType: "asset", action: "create", entityId: manual.id },
    });
    const [summary] = await importAudits(adminA);
    expect(entry).toMatchObject({ entityType: "asset", entityId: imported.id, before: null });
    // The ordinary record's fields, the same keys, the same values (the serial number differs), plus the import id.
    const { importId, ...fields } = entry!.after as Record<string, unknown>;
    expect(importId).toBe(summary!.entityId);
    expect(Object.keys(fields).sort()).toEqual(Object.keys(ordinary.after as object).sort());
    expect(fields).toEqual({ ...(ordinary.after as object), serialNumber: "S-1" });
    expect(JSON.stringify(entry)).not.toContain(imported.qrToken);
    expect(JSON.stringify(entry)).not.toMatch(/qr/i);
  });

  it("every import has its own importId, and the records of two imports are not mixed up", async () => {
    await commit(adminA, "customers", customersFile("Первый", "Второй"));
    await commit(adminA, "customers", customersFile("Третий"));
    const summaries = await importAudits(adminA);
    expect(summaries).toHaveLength(2);
    const ids = summaries.map((s) => s.entityId);
    expect(new Set(ids).size).toBe(2);
    const records = await perRecord(adminA);
    for (const id of ids) {
      const mine = records.filter((r) => (r.after as { importId: string }).importId === id);
      const summary = summaries.find((s) => s.entityId === id)!;
      expect(mine).toHaveLength((summary.after as { created: number }).created);
    }
  });

  it("a check writes no audit record at all, and a file with errors none", async () => {
    await check(adminA, "customers", customersFile("Первый"));
    await expect(commit(adminA, "customers", file("customers", [["Первый", "", "abc", "", ""]]))).rejects.toMatchObject(
      {
        code: "import_has_errors",
      },
    );
    expect(await db.auditLog.count({ where: { organizationId: adminA.organizationId } })).toBe(0);
  });

  it("rolls back rows AND their audit records when the per-record audit insert fails, or when the summary fails, or at COMMIT", async () => {
    await customer(adminA, "Первый");
    const bytes = file("locations", [
      ["Первый", "Склад 1", ADDRESS, "", "", ""],
      ["Первый", "Склад 2", ADDRESS, "", "", ""],
    ]);
    for (const trigger of [
      () => installFailureTrigger("audit-insert", "asset", "import_create"), // the batch fails
      () => installFailureTrigger("audit-insert", "asset", "import"), // the summary fails after the batch
      () => installFailureTrigger("commit", "location"), // everything was written, COMMIT fails
    ]) {
      await trigger();
      expect(await code(commit(adminA, "locations", bytes))).not.toBe("ok");
      await dropFailureTriggers();
      expect(await db.location.count({ where: { organizationId: adminA.organizationId } })).toBe(0);
      expect(await db.auditLog.count({ where: { organizationId: adminA.organizationId } })).toBe(0);
    }
    await expect(commit(adminA, "locations", bytes)).resolves.toMatchObject({ created: 2 });
    expect(await perRecord(adminA)).toHaveLength(2);
  });

  it("the other organization gets no audit record, and no record names its rows", async () => {
    const other = await customer(adminB, "Первый");
    await commit(adminA, "customers", customersFile("Первый", "Второй"));
    expect(await db.auditLog.count({ where: { organizationId: adminB.organizationId } })).toBe(0);
    const records = await perRecord(adminA);
    expect(records.map((r) => r.entityId)).not.toContain(other.id);
    expect(records.every((r) => r.organizationId === adminA.organizationId)).toBe(true);
  });

  it("the demo ban is unchanged: a commit writes nothing, not even audit records; a check writes none", async () => {
    vi.stubEnv("DEMO_MODE", "true");
    await check(adminA, "customers", customersFile("Первый"));
    await expect(commit(adminA, "customers", customersFile("Первый"))).rejects.toMatchObject({
      code: "demo_restricted",
    });
    expect(await db.auditLog.count()).toBe(0);
    expect(await customerCount(adminA)).toBe(0);
  });
});

describe("permissions", () => {
  it("lets an admin and a dispatcher import", async () => {
    for (const ctx of [adminA, dispatcherA]) {
      await expect(commit(ctx, "customers", customersFile(`Клиент ${ctx.role}`))).resolves.toMatchObject({
        created: 1,
      });
    }
    expect(await importAudits(adminA)).toHaveLength(2);
  });

  it("refuses a technician: a check, a commit and the template, for every kind", async () => {
    for (const kind of ["customers", "locations", "assets"] as const) {
      const bytes = file(kind, [Array.from({ length: IMPORT_COLUMNS[kind].length }, () => "x")]);
      await expect(check(technicianA, kind, bytes)).rejects.toMatchObject({ status: 403 });
      await expect(commit(technicianA, kind, bytes)).rejects.toMatchObject({ status: 403 });
      expect(() => importTemplate(technicianA, kind)).toThrow(expect.objectContaining({ status: 403 }));
    }
    expect(await customerCount(adminA)).toBe(0);
  });

  it("refuses an unknown kind and an unknown mode", async () => {
    await expect(importCsv(adminA, "users", "check", customersFile("Первый"))).rejects.toMatchObject({ status: 400 });
    await expect(importCsv(adminA, "customers", "dry", customersFile("Первый"))).rejects.toMatchObject({ status: 400 });
  });
});

describe("the demo", () => {
  it("allows a check but never a commit, in a demo organization", async () => {
    const world = await seedDemoWorld();
    const demoAdmin = await contextFor(world.email(world.orgA, "admin"));
    const before = await customerCount(demoAdmin);
    await expect(check(demoAdmin, "customers", customersFile("Демо-клиент"))).resolves.toMatchObject({
      created: 1,
      committed: false,
    });
    await expect(commit(demoAdmin, "customers", customersFile("Демо-клиент"))).rejects.toMatchObject({
      status: 403,
      code: "demo_restricted",
    });
    expect(await customerCount(demoAdmin)).toBe(before);
    expect(await importAudits(demoAdmin)).toHaveLength(0);
  });

  it("allows a check but never a commit on a DEMO_MODE deployment, even in an ordinary organization", async () => {
    vi.stubEnv("DEMO_MODE", "true");
    await expect(check(adminA, "customers", customersFile("Первый"))).resolves.toMatchObject({ created: 1 });
    await expect(commit(adminA, "customers", customersFile("Первый"))).rejects.toMatchObject({
      code: "demo_restricted",
    });
    expect(await customerCount(adminA)).toBe(0);
  });
});

describe("isolation", () => {
  it("an import into one organization changes nothing in another, and a result never shows another organization's data", async () => {
    await customer(adminB, "Общее имя");
    await customer(adminB, "Только у Беты");
    const beforeB = await db.customer.findMany({
      where: { organizationId: adminB.organizationId },
      orderBy: { id: "asc" },
    });
    // The same name in Beta is not a duplicate for Alpha.
    const result = await commit(adminA, "customers", customersFile("Общее имя", "Только у Беты"));
    expect(result).toMatchObject({ created: 2, skippedCount: 0 });
    const afterB = await db.customer.findMany({
      where: { organizationId: adminB.organizationId },
      orderBy: { id: "asc" },
    });
    expect(afterB).toEqual(beforeB);
    expect(await importAudits(adminB)).toHaveLength(0);
    expect(await db.customer.count({ where: { organizationId: adminA.organizationId } })).toBe(2);
    expect(await db.customer.count()).toBe(4);
  });
});
