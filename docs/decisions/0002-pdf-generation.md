# ADR 0002: PDF generation with @react-pdf/renderer

Status: accepted (2026-12-13), based on a throwaway spike in slice 1

## Decision

Generate customer reports with `@react-pdf/renderer`, synchronously inside a route handler, and store the result
through the `Storage` interface. Closing a work order must not depend on PDF generation succeeding; a failed
report can be regenerated.

## Spike result

A temporary route rendered a Cyrillic report (title, `№`, `«»`, 60 table rows, six 1600x1200 JPEGs of ~47 KB) in
Next.js 16 dev mode with no extra bundler configuration:

- 200 `application/pdf`, 3 pages, 86 KB; automatic pagination worked and `wrap={false}` moved the photo block to a new page.
- Render time about 320 ms warm (about 1 s on the first request).
- Visually verified in a PDF viewer: Cyrillic glyphs and images rendered correctly.

The spike code and the dependency were removed; the package is added again in the PDF slice.

## Consequences

- The spike used the system Arial font, which is Windows-only. The real slice must bundle an OFL-licensed TTF with
  Cyrillic support (e.g. Noto Sans, regular and bold) in the repository.
- Photos should be downscaled in the browser before upload (about 1600 px, JPEG) to keep PDFs small.
- Alternatives considered: Puppeteer/Playwright (about 300 MB Chromium, awkward in Docker and on Windows) and `pdfkit`
  (stable but pagination is manual). `pdfkit` stays the fallback if `@react-pdf/renderer` breaks on a Next upgrade.

## Addendum (2026-12-17): print version first, server PDF only on demand

The report page now has a print version (button "Печать / сохранить как PDF", `window.print()`): A4 sheet, the organization name and the work-order number as a running head and
"Стр. N из M" in the margins of every page (CSS paged media, Chromium), checklist rows and photos never split by a page break, photos fit the width, no buttons or navigation.
Checked by printing a report with a 36-row checklist and nine photos to PDF in headless Edge (4 pages) and looking at every page. Browsers without support for margin boxes
(Firefox, Safari at the time of writing) print the same content without the running head and the page numbers.
**The server-side PDF stays deferred until a pilot customer asks for a file rather than a link** (verify via interviews); the decision above (`@react-pdf/renderer`, a bundled font) stands for that day.
