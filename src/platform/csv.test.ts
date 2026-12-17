import { describe, expect, it } from "vitest";
import { encodeCp1251 } from "../../tests/cp1251";
import {
  CSV_BOM,
  CsvError,
  csvCell,
  decodeCsv,
  detectDelimiter,
  neutralizeFormula,
  parseCsv,
  restoreFormula,
  toCsv,
} from "./csv";

describe("writing", () => {
  it("starts with a BOM, separates by ';', ends lines with CRLF and quotes what needs it", () => {
    const text = toCsv(
      ["a", "b"],
      [
        ["x;y", 'say "hi"'],
        ["line\nbreak", null],
        [1.5, true],
      ],
    );
    expect(text.startsWith(CSV_BOM)).toBe(true);
    expect(text).toBe(`${CSV_BOM}a;b\r\n"x;y";"say ""hi"""\r\n"line\nbreak";\r\n1.5;true\r\n`);
  });

  it("writes dates as ISO and leaves numbers alone (a negative number is not a formula)", () => {
    expect(csvCell(new Date("2027-01-02T03:04:05.000Z"))).toBe("2027-01-02T03:04:05.000Z");
    expect(csvCell(-21.5)).toBe("-21.5");
  });

  it("neutralizes text that a spreadsheet would run as a formula, only at the start", () => {
    for (const value of ["=1+1", "+7 700 000 00 00", "-5", "@SUM(A1)", '=HYPERLINK("http://x")', "\t=1", "\r=1"]) {
      expect(neutralizeFormula(value), JSON.stringify(value)).toBe(`'${value}`);
    }
    for (const value of ["ТОО Холод", "a=b", "1-2", "x@y.kz", "", "'quoted"])
      expect(neutralizeFormula(value)).toBe(value);
    expect(csvCell("=cmd|' /C calc'!A0")).toBe("'=cmd|' /C calc'!A0");
    expect(toCsv(["n"], [["=1+1"]])).toContain("\r\n'=1+1\r\n");
  });

  it("restores what the export neutralized, and nothing else", () => {
    for (const value of ["=1", "+7 700", "-5", "@a"]) expect(restoreFormula(neutralizeFormula(value))).toBe(value);
    expect(restoreFormula("'hello")).toBe("'hello");
    expect(restoreFormula("'1")).toBe("'1");
  });
});

describe("reading", () => {
  it("handles quotes, doubled quotes, the delimiter and line breaks inside quotes", () => {
    expect(parseCsv('a;b;c\r\n"x;y";"say ""hi""";"line1\nline2"\r\n', ";")).toEqual([
      ["a", "b", "c"],
      ["x;y", 'say "hi"', "line1\nline2"],
    ]);
  });

  it("accepts LF, CRLF and CR, a missing final line break and empty cells", () => {
    expect(parseCsv("a;b\n1;\n;2", ";")).toEqual([
      ["a", "b"],
      ["1", ""],
      ["", "2"],
    ]);
    expect(parseCsv("a;b\r1;2\r", ";")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseCsv("", ";")).toEqual([]);
    expect(parseCsv("a,b\n1,2\n", ",")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("keeps a blank line as one empty cell, and a quote in the middle of a cell as text", () => {
    expect(parseCsv("a\n\nb\n", ";")).toEqual([["a"], [""], ["b"]]);
    expect(parseCsv('5" pipe;x\n', ";")).toEqual([['5" pipe', "x"]]);
  });

  it("refuses a quote that is never closed", () => {
    expect(() => parseCsv('a;"b\nc;d', ";")).toThrow(CsvError);
  });

  it("round-trips whatever it writes", () => {
    const rows = [
      ["Кафе «Север»", 'a "b"; c', "line\r\nbreak"],
      ["", "x", "'=1"],
    ];
    const parsed = parseCsv(toCsv(["h1", "h2", "h3"], rows).slice(1), ";");
    expect(parsed.slice(1)).toEqual([
      ["Кафе «Север»", 'a "b"; c', "line\r\nbreak"],
      ["", "x", "'=1"],
    ]);
  });

  it("detects the delimiter from the first line, ignoring quoted text", () => {
    expect(detectDelimiter("a;b;c\n1,2,3")).toBe(";");
    expect(detectDelimiter("a,b,c\n1;2;3")).toBe(",");
    expect(detectDelimiter('"a,b,c";d;e\n')).toBe(";");
    expect(detectDelimiter("single\n")).toBe(";");
  });
});

describe("decoding", () => {
  const text = "Название;Адрес\nКафе «Ёлка»;ул. Мира, 1\n";

  it("reads UTF-8 with and without a BOM", () => {
    const plain = new TextEncoder().encode(text);
    expect(decodeCsv(plain)).toEqual({ text, encoding: "utf-8" });
    const withBom = new TextEncoder().encode(CSV_BOM + text);
    expect(decodeCsv(withBom)).toEqual({ text, encoding: "utf-8" });
  });

  it("reads Windows-1251", () => {
    expect(decodeCsv(encodeCp1251(text))).toEqual({ text, encoding: "windows-1251" });
  });

  it("reads plain ASCII as UTF-8", () => {
    expect(decodeCsv(new TextEncoder().encode("a;b\n1;2\n")).encoding).toBe("utf-8");
  });

  it("refuses UTF-16 (with and without a BOM), UTF-32 and anything with NUL bytes", () => {
    const utf16le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);
    const utf16be = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text, "utf16le").swap16()]);
    const noBom = Buffer.from(text, "utf16le");
    for (const bytes of [utf16le, utf16be, noBom, Uint8Array.from([0x61, 0, 0x62])]) {
      expect(() => decodeCsv(bytes)).toThrow(expect.objectContaining({ code: "unsupported_encoding" }));
    }
  });

  it("refuses DOS 866 text, which would otherwise be read as Windows-1251 garbage", () => {
    // "Название" in cp866: Н=8D а=A0 з=A7 в=A2 а=A0 н=AD и=A8 е=A5
    const cp866 = Uint8Array.from([0x8d, 0xa0, 0xa7, 0xa2, 0xa0, 0xad, 0xa8, 0xa5, 0x3b, 0x0a]);
    expect(() => decodeCsv(cp866)).toThrow(expect.objectContaining({ code: "unsupported_encoding" }));
  });
});
