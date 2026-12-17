import { z } from "zod";

// CSV import of customers, locations and assets for an admin or a dispatcher (a pilot customer brings a list from a
// spreadsheet). Hypothesis (verify via interviews): the customer's list is a spreadsheet that can be saved as CSV
// with these columns; if it is not, the template is what changes, not the engine.

export const IMPORT_KINDS = ["customers", "locations", "assets"] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];
export const importKind = z.enum(IMPORT_KINDS, { error: "invalid_import_kind" });

/** Limits, in one place. The file size is checked on the raw bytes, the rows after reading (blank lines do not count). */
export const MAX_IMPORT_BYTES = 1024 * 1024;
export const MAX_IMPORT_ROWS = 1000;
/** Committed imports (dry runs are not counted) per organization in any 24 hours. */
export const MAX_IMPORTS_PER_DAY = 20;
/** How many row errors and skipped rows a response lists; the totals are always exact. */
export const MAX_LISTED_ROWS = 200;

export const importMode = z.enum(["check", "commit"], { error: "invalid_import_mode" });
export type ImportMode = z.infer<typeof importMode>;

/** The column titles of a file are Russian: they are what the template shows to the person editing it. */
type Column = { field: string; header: string; required?: true };

export const IMPORT_COLUMNS: Record<ImportKind, readonly Column[]> = {
  customers: [
    { field: "name", header: "Название", required: true },
    { field: "contactName", header: "Контактное лицо" },
    { field: "phone", header: "Телефон" },
    { field: "email", header: "Email" },
    { field: "notes", header: "Заметки" },
  ],
  locations: [
    { field: "customer", header: "Клиент", required: true },
    { field: "name", header: "Название", required: true },
    { field: "address", header: "Адрес", required: true },
    { field: "contactName", header: "Контактное лицо" },
    { field: "phone", header: "Телефон" },
    { field: "accessNotes", header: "Как пройти" },
  ],
  // Two sites of different customers may both be called "Котельная", so an asset names its customer as well as its site.
  assets: [
    { field: "customer", header: "Клиент", required: true },
    { field: "location", header: "Объект", required: true },
    { field: "name", header: "Название", required: true },
    { field: "category", header: "Тип оборудования", required: true },
    { field: "manufacturer", header: "Производитель" },
    { field: "model", header: "Модель" },
    { field: "serialNumber", header: "Серийный номер" },
    { field: "installedAt", header: "Дата установки" },
    { field: "notes", header: "Заметки" },
  ],
};

/** The two example rows of a template (a person replaces them; an unchanged template for locations or assets finds no customer and imports nothing). */
export const IMPORT_EXAMPLES: Record<ImportKind, readonly (readonly string[])[]> = {
  customers: [
    ["ТОО «Пример-1»", "Иван Иванов", "8 (700) 123-45-67", "ivan@example.com", "Договор №1"],
    ["ИП Пример-2", "", "", "", ""],
  ],
  locations: [
    [
      "ТОО «Пример-1»",
      "Склад на Южной",
      "г. Караганда, ул. Южная, 1",
      "Пётр Петров",
      "8 (700) 765-43-21",
      "Вход со двора",
    ],
    ["ИП Пример-2", "Магазин", "г. Астана, пр. Мира, 5", "", "", ""],
  ],
  assets: [
    [
      "ТОО «Пример-1»",
      "Склад на Южной",
      "Холодильная камера 1",
      "Холодильное оборудование",
      "Polair",
      "CM-111",
      "SN-0001",
      "15.03.2022",
      "",
    ],
    ["ИП Пример-2", "Магазин", "Кондиционер", "Вентиляция и кондиционирование", "", "", "", "", "Сервис раз в полгода"],
  ],
};

/** What a person may write in the "Тип оборудования" column: the label from the app or the code, in any case. */
export const CATEGORY_ALIASES: Record<string, "refrigeration" | "hvac" | "other"> = {
  "холодильное оборудование": "refrigeration",
  refrigeration: "refrigeration",
  "вентиляция и кондиционирование": "hvac",
  hvac: "hvac",
  другое: "other",
  other: "other",
};

export type RowError = { row: number; field: string; reason: string };
export type SkippedRow = { row: number; value: string; reason: "exists" | "repeated_in_file" };

export type ImportResult = {
  kind: ImportKind;
  /** False for a check (nothing was written), true once the rows are stored. */
  committed: boolean;
  encoding: "utf-8" | "windows-1251";
  delimiter: ";" | ",";
  /** Rows with data (blank lines are not rows). */
  rows: number;
  /** Rows that are (or, for a check, will be) created. */
  created: number;
  skippedCount: number;
  skipped: SkippedRow[];
  errorCount: number;
  errors: RowError[];
};
