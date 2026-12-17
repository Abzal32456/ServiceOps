import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ReportSnapshot } from "@/modules/reports";
import { ReportDocument, cssString } from "./report-document";

const snapshot = (organizationName = "Север Климат"): ReportSnapshot => ({
  schemaVersion: 1,
  organization: { name: organizationName, timezone: "Asia/Almaty" },
  customer: { name: "Клиент" },
  location: { name: "Объект", address: "г. Караганда, Южное шоссе, 3" },
  asset: { name: "Холодильная установка", serialNumber: "SN-1" },
  workOrder: { number: "WO-0004", title: "Плановое ТО", priority: "normal" },
  executor: { name: "Данияр Ахметов" },
  startedAt: "2026-11-20T08:21:00.000Z",
  completedAt: "2026-11-20T10:51:00.000Z",
  summary: "Сделано",
  checklist: {
    templateName: "Плановое ТО",
    items: [{ label: "Осмотр", type: "check", required: true, unit: null, answer: true }],
  },
  photos: [{ id: "019a0000-0000-7000-8000-000000000001", caption: "Общий вид" }],
});

describe("the printable report", () => {
  it("has a print button that is not printed, and sets the running head of every printed page", () => {
    const html = renderToStaticMarkup(<ReportDocument snapshot={snapshot()} token="t" />);
    expect(html).toContain("Печать / сохранить как PDF");
    expect(html).toMatch(/<button[^>]*print:hidden/);
    expect(html).toContain(':root{--print-head:"Север Климат · WO-0004"}');
    // The number and the organization are also in the page itself, as before.
    expect(html).toContain("WO-0004");
  });

  it("loads the photos eagerly (a lazy image may be missing from a printed page)", () => {
    const html = renderToStaticMarkup(<ReportDocument snapshot={snapshot()} token="t" />);
    expect(html).toContain('loading="eager"');
    expect(html).not.toContain('loading="lazy"');
  });

  it("keeps checklist rows and photos from being cut by a page break", () => {
    const html = renderToStaticMarkup(<ReportDocument snapshot={snapshot()} token="t" />);
    expect(html.match(/break-inside-avoid/g)!.length).toBeGreaterThanOrEqual(3);
  });

  it("cannot be broken out of by an organization name", () => {
    const evil = 'Evil"; } </style><script>alert(1)</script> \\ \n';
    const html = renderToStaticMarkup(<ReportDocument snapshot={snapshot(evil)} token="t" />);
    expect(html).not.toContain("</style><script>");
    expect(html).not.toMatch(/--print-head:"[^"]*"[^}]*"[^}]*;/);
    expect(cssString('a"b\\c\nd<e>')).toBe('"a\\"b\\\\c d e "');
  });
});
