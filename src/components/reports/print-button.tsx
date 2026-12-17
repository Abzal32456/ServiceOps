"use client";

import { Button } from "@/components/ui/button";
import { ru } from "@/i18n/ru";

/**
 * Opens the browser's print dialog, where "Save as PDF" is a destination. The page's print styles (globals.css) make the
 * report an A4 document; the button itself is not printed. This replaces a server-side PDF until somebody asks for one (ADR 0002).
 */
export function PrintButton() {
  return (
    <Button type="button" variant="outline" onClick={() => window.print()} className="print:hidden">
      {ru.report.print}
    </Button>
  );
}
