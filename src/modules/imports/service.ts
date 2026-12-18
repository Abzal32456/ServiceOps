import { randomBytes, randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { record, recordMany, type AuditEntryInput, type AuditSnapshot } from "@/modules/audit";
import { assetUpdateInput } from "@/modules/assets";
import { customerInput } from "@/modules/customers";
import { locationUpdateInput } from "@/modules/locations";
import type { AuthContext } from "@/platform/auth-context";
import { CsvError, decodeCsv, detectDelimiter, parseCsv, restoreFormula, toCsv } from "@/platform/csv";
import { db } from "@/platform/db";
import { assertNotDemo } from "@/platform/demo-guard";
import { AppError, TooManyRequestsError, ValidationError } from "@/platform/errors";
import { parseWith } from "@/platform/parse";
import { assertCan, type Permission } from "@/platform/rbac";
import {
  CATEGORY_ALIASES,
  IMPORT_COLUMNS,
  IMPORT_EXAMPLES,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  MAX_IMPORTS_PER_DAY,
  MAX_LISTED_ROWS,
  importKind,
  importMode,
  type ImportKind,
  type ImportResult,
  type RowError,
  type SkippedRow,
} from "./schema";

const WRITE_PERMISSION: Record<ImportKind, Permission> = {
  customers: "customer:write",
  locations: "location:write",
  assets: "asset:write",
};

/** The file a person fills in: the title row and two example rows, in the same format the import reads (UTF-8 with a BOM, ";"). */
export function importTemplate(ctx: AuthContext, rawKind: unknown): { fileName: string; content: string } {
  const kind = parseWith(importKind, rawKind);
  assertCan(ctx, WRITE_PERMISSION[kind]);
  return {
    fileName: `import-${kind}.csv`,
    content: toCsv(
      IMPORT_COLUMNS[kind].map((column) => column.header),
      IMPORT_EXAMPLES[kind],
    ),
  };
}

/** Two names are the same customer (or site) when they differ only in case, spaces or the width of characters. */
export function normalizeName(value: string): string {
  return value.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
}

type Cells = Record<string, string>;
type Table = {
  rows: { row: number; cells: Cells }[];
  encoding: ImportResult["encoding"];
  delimiter: ImportResult["delimiter"];
};

/** Bytes to rows: encoding, delimiter, the title row, blank lines dropped. Anything wrong with the FILE (not a row) is thrown. */
function readTable(kind: ImportKind, bytes: Uint8Array): { table: Table; errors: RowError[] } {
  if (bytes.length > MAX_IMPORT_BYTES) throw new AppError(413, "import_file_too_large");
  if (bytes.length === 0) throw new AppError(422, "import_empty");
  let text: string;
  let encoding: Table["encoding"];
  try {
    ({ text, encoding } = decodeCsv(bytes));
  } catch (error) {
    if (error instanceof CsvError) throw new AppError(422, error.code);
    throw error;
  }
  const delimiter = detectDelimiter(text);
  let records: string[][];
  try {
    records = parseCsv(text, delimiter);
  } catch (error) {
    if (error instanceof CsvError) throw new AppError(422, "csv_malformed");
    throw error;
  }
  const head = records[0];
  if (!head || head.every((cell) => cell.trim() === "")) throw new AppError(422, "import_empty");

  // Titles: matched without regard to case and spacing; every title must be known and appear once.
  const known = new Map(IMPORT_COLUMNS[kind].map((column) => [normalizeName(column.header), column]));
  const columnOfIndex: (string | null)[] = [];
  const unknown: string[] = [];
  const seen = new Set<string>();
  const repeated: string[] = [];
  head.forEach((title) => {
    const key = normalizeName(restoreFormula(title));
    if (key === "") return columnOfIndex.push(null);
    const column = known.get(key);
    if (!column) {
      unknown.push(title.trim());
      return columnOfIndex.push(null);
    }
    if (seen.has(column.field)) repeated.push(column.header);
    seen.add(column.field);
    columnOfIndex.push(column.field);
  });
  if (unknown.length > 0) throw new ValidationError({ columns: unknown }, "import_unknown_columns");
  if (repeated.length > 0) throw new ValidationError({ columns: repeated }, "import_repeated_columns");
  const missing = IMPORT_COLUMNS[kind].filter((column) => column.required && !seen.has(column.field));
  if (missing.length > 0) {
    throw new ValidationError({ columns: missing.map((column) => column.header) }, "import_missing_columns");
  }

  const errors: RowError[] = [];
  const rows: Table["rows"] = [];
  records.slice(1).forEach((record, index) => {
    const row = index + 2; // the number a spreadsheet shows: the title row is 1
    if (record.every((cell) => cell.trim() === "")) return;
    const cells: Cells = {};
    record.forEach((cell, at) => {
      const value = restoreFormula(cell).trim();
      const field = columnOfIndex[at];
      if (field) cells[field] = value;
      else if (value !== "") errors.push({ row, field: head[at]?.trim() || `#${at + 1}`, reason: "import_extra_cell" });
    });
    rows.push({ row, cells });
  });
  if (rows.length === 0) throw new AppError(422, "import_empty");
  if (rows.length > MAX_IMPORT_ROWS) throw new AppError(413, "import_too_many_rows");
  return { table: { rows, encoding, delimiter }, errors };
}

const headerOf = (kind: ImportKind, field: string) =>
  IMPORT_COLUMNS[kind].find((column) => column.field === field)?.header ?? field;

/** Runs a Zod schema over one row and turns its issues into row errors under the column titles. */
function validate<T>(
  kind: ImportKind,
  row: number,
  schema: {
    safeParse(
      input: unknown,
    ):
      | { success: true; data: T }
      | { success: false; error: { issues: readonly { path: PropertyKey[]; message: string }[] } };
  },
  input: Record<string, unknown>,
  errors: RowError[],
): T | null {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  for (const issue of result.error.issues) {
    errors.push({ row, field: headerOf(kind, String(issue.path[0] ?? "")), reason: issue.message });
  }
  return null;
}

type Planned =
  | { kind: "customers"; data: Prisma.CustomerCreateManyInput }
  | { kind: "locations"; data: Prisma.LocationCreateManyInput }
  | { kind: "assets"; data: Prisma.AssetCreateManyInput };

type Plan = { errors: RowError[]; skipped: SkippedRow[]; planned: Planned[] };

/** "15.03.2022" is what a Russian spreadsheet writes; the schema wants "2022-03-15". Anything else goes to the schema as it is. */
function isoDate(value: string): string {
  const match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value);
  return match ? `${match[3]}-${match[2]!.padStart(2, "0")}-${match[1]!.padStart(2, "0")}` : value;
}

/**
 * Decides what every row would do, against the organization's CURRENT data and the rows before it. Reads only records of the
 * caller's organization: a customer or a site named in the file that exists in another organization is "not found" here.
 * `client` is the transaction of a commit (so the answer cannot go stale before the write) or the plain client for a check.
 */
async function plan(
  client: Prisma.TransactionClient,
  ctx: AuthContext,
  kind: ImportKind,
  rows: Table["rows"],
  errors: RowError[],
): Promise<Plan> {
  const organizationId = ctx.organizationId;
  const skipped: SkippedRow[] = [];
  const planned: Planned[] = [];
  const skip = (row: number, value: string, reason: SkippedRow["reason"]) => skipped.push({ row, value, reason });

  if (kind === "customers") {
    const taken = new Set(
      (await client.customer.findMany({ where: { organizationId }, select: { name: true } })).map((c) =>
        normalizeName(c.name),
      ),
    );
    const inFile = new Set<string>();
    for (const { row, cells } of rows) {
      const input = validate(kind, row, customerInput, cells, errors);
      if (!input) continue;
      const key = normalizeName(input.name);
      if (taken.has(key)) skip(row, input.name, "exists");
      else if (inFile.has(key)) skip(row, input.name, "repeated_in_file");
      else {
        inFile.add(key);
        planned.push({ kind, data: { ...input, organizationId } });
      }
    }
    return { errors, skipped, planned };
  }

  // Customers by name, for both locations and assets.
  const customers = await client.customer.findMany({
    where: { organizationId },
    select: { id: true, name: true, archivedAt: true },
  });
  const customersByName = new Map<string, typeof customers>();
  for (const customer of customers) {
    const key = normalizeName(customer.name);
    customersByName.set(key, [...(customersByName.get(key) ?? []), customer]);
  }
  const findCustomer = (row: number, name: string) => {
    const found = customersByName.get(normalizeName(name)) ?? [];
    if (found.length === 0) errors.push({ row, field: headerOf(kind, "customer"), reason: "customer_not_found" });
    else if (found.length > 1) errors.push({ row, field: headerOf(kind, "customer"), reason: "ambiguous_customer" });
    else if (found[0]!.archivedAt) errors.push({ row, field: headerOf(kind, "customer"), reason: "customer_archived" });
    else return found[0]!;
    return null;
  };

  const locations = await client.location.findMany({
    where: { organizationId },
    select: { id: true, customerId: true, name: true, archivedAt: true },
  });
  const locationsOf = new Map<string, typeof locations>(); // `${customerId}\n${normalized name}`
  for (const location of locations) {
    const key = `${location.customerId}\n${normalizeName(location.name)}`;
    locationsOf.set(key, [...(locationsOf.get(key) ?? []), location]);
  }

  if (kind === "locations") {
    const inFile = new Set<string>();
    for (const { row, cells } of rows) {
      const { customer: customerName = "", ...rest } = cells;
      const customer = findCustomer(row, customerName);
      const input = validate(kind, row, locationUpdateInput, rest, errors);
      if (!customer || !input) continue;
      const key = `${customer.id}\n${normalizeName(input.name)}`;
      if (locationsOf.has(key)) skip(row, input.name, "exists");
      else if (inFile.has(key)) skip(row, input.name, "repeated_in_file");
      else {
        inFile.add(key);
        planned.push({ kind, data: { ...input, customerId: customer.id, organizationId } });
      }
    }
    return { errors, skipped, planned };
  }

  // Assets: the site by customer + name; a duplicate is the same serial number at the same site (no serial: always new).
  const serialRows = await client.asset.findMany({
    where: { organizationId, serialNumber: { not: null } },
    select: { locationId: true, serialNumber: true },
  });
  const serials = new Set(serialRows.map((a) => `${a.locationId}\n${normalizeName(a.serialNumber ?? "")}`));
  const inFile = new Set<string>();
  for (const { row, cells } of rows) {
    const {
      customer: customerName = "",
      location: locationName = "",
      category = "",
      installedAt = "",
      ...rest
    } = cells;
    const customer = findCustomer(row, customerName);
    let location: (typeof locations)[number] | null = null;
    if (customer) {
      const found = locationsOf.get(`${customer.id}\n${normalizeName(locationName)}`) ?? [];
      if (found.length === 0) errors.push({ row, field: headerOf(kind, "location"), reason: "location_not_found" });
      else if (found.length > 1) errors.push({ row, field: headerOf(kind, "location"), reason: "ambiguous_location" });
      else if (found[0]!.archivedAt)
        errors.push({ row, field: headerOf(kind, "location"), reason: "location_archived" });
      else location = found[0]!;
    }
    const input = validate(
      kind,
      row,
      assetUpdateInput,
      { ...rest, category: CATEGORY_ALIASES[normalizeName(category)] ?? category, installedAt: isoDate(installedAt) },
      errors,
    );
    if (!location || !input) continue;
    if (input.serialNumber) {
      const key = `${location.id}\n${normalizeName(input.serialNumber)}`;
      if (serials.has(key)) {
        skip(row, input.serialNumber, "exists");
        continue;
      }
      if (inFile.has(key)) {
        skip(row, input.serialNumber, "repeated_in_file");
        continue;
      }
      inFile.add(key);
    }
    const { installedAt: date, ...fields } = input;
    planned.push({
      kind,
      data: {
        ...fields,
        installedAt: date ? new Date(`${date}T00:00:00Z`) : null,
        locationId: location.id,
        organizationId,
        qrToken: randomBytes(16).toString("base64url"),
      },
    });
  }
  return { errors, skipped, planned };
}

const isoDay = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null);

/**
 * Writes the planned rows in one statement per table and returns the audit entries for them: `import_create` with the fields of
 * an ordinary creation (an asset's are the ones `createAsset` records; the QR token is not among them) and the `importId`.
 */
async function insertPlanned(
  tx: Prisma.TransactionClient,
  kind: ImportKind,
  planned: Planned[],
  importId: string,
): Promise<AuditEntryInput[]> {
  const data = planned.map((p) => p.data);
  const entry = (
    entityType: AuditEntryInput["entityType"],
    entityId: string,
    after: AuditSnapshot,
  ): AuditEntryInput => ({
    entityType,
    entityId,
    action: "import_create",
    before: null,
    after: { ...after, importId },
  });
  if (kind === "customers") {
    const rows = await tx.customer.createManyAndReturn({ data: data as Prisma.CustomerCreateManyInput[] });
    return rows.map((r) =>
      entry("customer", r.id, {
        name: r.name,
        contactName: r.contactName,
        phone: r.phone,
        email: r.email,
        notes: r.notes,
        archivedAt: null,
      }),
    );
  }
  if (kind === "locations") {
    const rows = await tx.location.createManyAndReturn({ data: data as Prisma.LocationCreateManyInput[] });
    return rows.map((r) =>
      entry("location", r.id, {
        customerId: r.customerId,
        name: r.name,
        address: r.address,
        contactName: r.contactName,
        phone: r.phone,
        accessNotes: r.accessNotes,
        archivedAt: null,
      }),
    );
  }
  const rows = await tx.asset.createManyAndReturn({ data: data as Prisma.AssetCreateManyInput[] });
  return rows.map((r) =>
    entry("asset", r.id, {
      name: r.name,
      category: r.category,
      manufacturer: r.manufacturer,
      model: r.model,
      serialNumber: r.serialNumber,
      installedAt: isoDay(r.installedAt),
      notes: r.notes,
      locationId: r.locationId,
      archivedAt: null,
    }),
  );
}

function summarize(kind: ImportKind, table: Table, result: Plan, committed: boolean): ImportResult {
  const errors = [...result.errors].sort((a, b) => a.row - b.row);
  return {
    kind,
    committed,
    encoding: table.encoding,
    delimiter: table.delimiter,
    rows: table.rows.length,
    created: result.planned.length,
    skippedCount: result.skipped.length,
    skipped: result.skipped.slice(0, MAX_LISTED_ROWS),
    errorCount: errors.length,
    errors: errors.slice(0, MAX_LISTED_ROWS),
  };
}

/**
 * Reads a CSV file and either reports what importing it would do (`check`: writes nothing, allowed everywhere, the demo included) or does it
 * (`commit`). A commit is all or nothing: one row with an error stops the whole file (`import_has_errors`), and everything is written in one
 * transaction together with one audit record that holds the numbers and none of the content. Rows that already exist are skipped, not errors.
 */
export async function importCsv(
  ctx: AuthContext,
  rawKind: unknown,
  rawMode: unknown,
  bytes: Uint8Array,
): Promise<ImportResult> {
  const kind = parseWith(importKind, rawKind);
  const mode = parseWith(importMode, rawMode);
  assertCan(ctx, WRITE_PERMISSION[kind]);

  if (mode === "check") {
    const { table, errors } = readTable(kind, bytes);
    return summarize(kind, table, await plan(db, ctx, kind, table.rows, errors), false);
  }

  await assertNotDemo(db, ctx);
  const { table, errors } = readTable(kind, bytes);
  return db.$transaction(
    async (tx) => {
      // One import of an organization at a time: the check for duplicates and the daily limit stay true until the write.
      await tx.$queryRaw`SELECT id FROM organization WHERE id = ${ctx.organizationId}::uuid FOR NO KEY UPDATE`;
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const window = {
        organizationId: ctx.organizationId,
        entityType: "import",
        action: "import",
        createdAt: { gte: since },
      };
      if ((await tx.auditLog.count({ where: window })) >= MAX_IMPORTS_PER_DAY) {
        // The slot frees when the oldest import of the last MAX_IMPORTS_PER_DAY leaves the 24 hours.
        const oldest = await tx.auditLog.findMany({
          where: window,
          orderBy: { createdAt: "desc" },
          skip: MAX_IMPORTS_PER_DAY - 1,
          take: 1,
          select: { createdAt: true },
        });
        const free = (oldest[0]?.createdAt.getTime() ?? Date.now()) + 24 * 60 * 60 * 1000;
        throw new TooManyRequestsError(Math.max(1, Math.ceil((free - Date.now()) / 1000)), "import_daily_limit");
      }
      const result = await plan(tx, ctx, kind, table.rows, errors);
      if (result.errors.length > 0) throw new AppError(422, "import_has_errors");
      if (result.planned.length === 0) throw new AppError(422, "import_nothing_to_create");

      // One import, one id: every audit record of it (one per created row, plus the summary) carries it.
      const importId = randomUUID();
      const entries = await insertPlanned(tx, kind, result.planned, importId);
      await recordMany(tx, ctx, entries);
      await record(tx, ctx, {
        entityType: "import",
        entityId: importId,
        action: "import",
        before: null,
        after: {
          importId,
          kind,
          rows: table.rows.length,
          created: result.planned.length,
          skipped: result.skipped.length,
        },
      });
      return summarize(kind, table, result, true);
    },
    { timeout: 60_000, maxWait: 30_000 },
  );
}
