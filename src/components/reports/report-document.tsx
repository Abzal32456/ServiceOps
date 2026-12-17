import { ru } from "@/i18n/ru";
import { PrintButton } from "@/components/reports/print-button";
import { PhotoGallery } from "@/components/photos/photo-gallery";
import { ChecklistAnswers } from "@/components/checklists/checklist-answers";
import { formatDateTime } from "@/lib/format";
import type { ReportSnapshot } from "@/modules/reports";

/** A value as a CSS string literal; it cannot end the string, start an escape or close the style element. */
export function cssString(value: string): string {
  return `"${value.replace(/[\\"]/g, "\\$&").replace(/[\r\n<>]/g, " ")}"`;
}

/**
 * The customer-facing report. It renders the frozen snapshot and nothing else, so what the page can show is
 * limited by the snapshot's fields (see reportSnapshot): no ids, no contacts, no internal notes.
 */
export function ReportDocument({ snapshot, token }: { snapshot: ReportSnapshot; token: string }) {
  const { organization, workOrder, customer, location, asset, executor } = snapshot;
  const zone = organization.timezone;
  const rows: { label: string; value: string }[] = [
    { label: ru.report.customer, value: customer.name },
    { label: ru.report.location, value: location.name },
    { label: ru.report.address, value: location.address },
    ...(asset ? [{ label: ru.report.asset, value: asset.name }] : []),
    ...(asset?.serialNumber ? [{ label: ru.report.serialNumber, value: asset.serialNumber }] : []),
    { label: ru.report.priority, value: ru.workOrders.priorities[workOrder.priority] },
    { label: ru.report.executor, value: executor.name },
    { label: ru.report.startedAt, value: formatDateTime(new Date(snapshot.startedAt), zone) },
    { label: ru.report.completedAt, value: formatDateTime(new Date(snapshot.completedAt), zone) },
  ];
  return (
    <article className="report-document mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-8 print:max-w-none print:gap-4 print:px-0 print:py-0">
      {/* The running head of every printed page (the margin box in globals.css reads --print-head). */}
      <style>{`:root{--print-head:${cssString(`${organization.name} · ${workOrder.number}`)}}`}</style>
      <div className="flex justify-end print:hidden">
        <PrintButton />
      </div>
      <header className="flex flex-col gap-1 border-b pb-4">
        <p className="text-muted-foreground text-sm">{organization.name}</p>
        <h1 className="text-2xl font-semibold">{ru.report.title}</h1>
        <p className="break-words">
          <span className="font-mono">{workOrder.number}</span> · {workOrder.title}
        </p>
      </header>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
        {rows.map(({ label, value }) => (
          <div key={label} className="min-w-0 break-inside-avoid">
            <dt className="text-muted-foreground text-sm">{label}</dt>
            <dd className="break-words">{value}</dd>
          </div>
        ))}
      </dl>
      {snapshot.checklist ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold print:break-after-avoid">{ru.report.checklist}</h2>
          <p className="text-muted-foreground text-sm break-words">{snapshot.checklist.templateName}</p>
          <ChecklistAnswers rows={snapshot.checklist.items} />
        </section>
      ) : null}
      {snapshot.photos && snapshot.photos.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold print:break-after-avoid">{ru.photos.title}</h2>
          <PhotoGallery photos={snapshot.photos} basePath={`/r/${encodeURIComponent(token)}/photos`} eager />
        </section>
      ) : null}
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold print:break-after-avoid">{ru.report.summary}</h2>
        <p className="break-words whitespace-pre-line print:break-inside-avoid">{snapshot.summary}</p>
      </section>
    </article>
  );
}
