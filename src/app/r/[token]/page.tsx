import type { Metadata } from "next";
import { ReportDocument } from "@/components/reports/report-document";
import { ru } from "@/i18n/ru";
import { getPublicReport } from "@/modules/reports";
import { orNotFound } from "@/platform/pages";

// The token is the only credential: never cache, never index (headers are set in next.config.ts).
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: ru.report.title,
  robots: { index: false, follow: false },
};

/** Public, no sign-in. A malformed, unknown or revoked token is one and the same 404. */
export default async function PublicReportPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const snapshot = await orNotFound(getPublicReport(token));
  return <ReportDocument snapshot={snapshot} token={token} />;
}
