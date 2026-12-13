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
