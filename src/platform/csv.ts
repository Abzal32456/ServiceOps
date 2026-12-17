// CSV for the organization export and the import of customers, locations and assets. No dependency: the format is small
// (RFC 4180 quoting plus the two things Russian Excel needs: a UTF-8 byte order mark and ";" as the separator) and the
// reader below is covered by tests for quotes, doubled quotes and line breaks inside quotes.

/** UTF-8 byte order mark: without it Excel opens a UTF-8 file as the local code page and the Russian text turns to garbage. */
export const CSV_BOM = "﻿";
/** What Russian-locale Excel splits columns on (its list separator); a comma would leave everything in one column. */
export const CSV_DELIMITER = ";";

export type CsvValue = string | number | boolean | Date | null | undefined;

/**
 * Spreadsheets run a cell that starts with = + - or @ (and tab or carriage return) as a formula, so a customer name such as
 * `=HYPERLINK(...)` would execute when somebody opens the export. Such text gets a leading apostrophe, which a spreadsheet
 * shows as plain text. Only strings are touched: numbers and dates written by this module cannot be formulas.
 */
export function neutralizeFormula(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

/** The reverse of `neutralizeFormula` for the import: a leading apostrophe in front of = + - or @ was put there by an export. */
export function restoreFormula(value: string): string {
  return /^'[=+\-@]/.test(value) ? value.slice(1) : value;
}

function cellText(value: CsvValue): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  return neutralizeFormula(value);
}

/** One cell, quoted when it holds the separator, a quote or a line break (quotes doubled). */
export function csvCell(value: CsvValue, delimiter = CSV_DELIMITER): string {
  const text = cellText(value);
  return text.includes(delimiter) || /["\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** A whole file: BOM, header, rows, CRLF line ends (what Excel writes), and a final line break. */
export function toCsv(header: readonly string[], rows: readonly (readonly CsvValue[])[]): string {
  const lines = [header, ...rows].map((row) => row.map((value) => csvCell(value)).join(CSV_DELIMITER));
  return `${CSV_BOM}${lines.join("\r\n")}\r\n`;
}

export class CsvError extends Error {
  constructor(public readonly code: "unterminated_quote" | "unsupported_encoding") {
    super(code);
    this.name = "CsvError";
  }
}

/**
 * Parses CSV text into records of cells. Quoted cells may contain the delimiter, line breaks and doubled quotes; a line break
 * is LF, CRLF or CR. A quote that is never closed is an error (`unterminated_quote`), not a silent swallow of the rest of the file.
 * A record that is a single empty cell (a blank line) is kept: the caller decides to skip it.
 */
export function parseCsv(text: string, delimiter: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let cell = "";
  let inQuotes = false;
  let sawAnything = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    sawAnything = true;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"' && cell === "") {
      inQuotes = true;
    } else if (ch === delimiter) {
      record.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      record.push(cell);
      records.push(record);
      record = [];
      cell = "";
      sawAnything = false;
    } else cell += ch;
  }
  if (inQuotes) throw new CsvError("unterminated_quote");
  if (sawAnything || cell !== "" || record.length > 0) {
    record.push(cell);
    records.push(record);
  }
  return records;
}

/** The delimiter of a file: whichever of ";" and "," appears more often in the first line outside quotes (";" when equal). */
export function detectDelimiter(text: string): ";" | "," {
  let semicolons = 0;
  let commas = 0;
  let inQuotes = false;
  for (const ch of text) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (ch === "\n" || ch === "\r")) break;
    else if (!inQuotes && ch === ";") semicolons++;
    else if (!inQuotes && ch === ",") commas++;
  }
  return commas > semicolons ? "," : ";";
}

export type DecodedCsv = { text: string; encoding: "utf-8" | "windows-1251" };

// What a Russian text file in Windows-1251 contains besides ASCII: Cyrillic letters, and a few punctuation marks and symbols.
const PLAUSIBLE_1251 = /[ЁёА-я«»—–№‘’“”…•°±²³µ·× €]/;

/**
 * Decodes the bytes of a CSV file: UTF-8 (with or without a byte order mark) or Windows-1251, the two encodings that
 * Excel in Russia writes. Anything else (UTF-16, DOS 866, text with NUL bytes) is refused with `unsupported_encoding`
 * rather than guessed: a wrong guess would put garbage into customer names.
 */
export function decodeCsv(bytes: Uint8Array): DecodedCsv {
  const b = bytes;
  // UTF-16 or UTF-32 byte order marks, and any NUL byte (UTF-16 text has one next to every Latin letter).
  if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff) || b.includes(0)) {
    throw new CsvError("unsupported_encoding");
  }
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(b);
    return { text: text.startsWith(CSV_BOM) ? text.slice(1) : text, encoding: "utf-8" };
  } catch {
    // Not valid UTF-8: Windows-1251 if the non-ASCII characters read as Russian text.
  }
  const text = new TextDecoder("windows-1251").decode(b);
  const nonAscii = [...text].filter((ch) => ch.charCodeAt(0) > 0x7f);
  const plausible = nonAscii.filter((ch) => PLAUSIBLE_1251.test(ch)).length;
  if (nonAscii.length === 0 || plausible / nonAscii.length < 0.9 || /[\u0080-\u009F�]/.test(text)) {
    throw new CsvError("unsupported_encoding");
  }
  return { text, encoding: "windows-1251" };
}
