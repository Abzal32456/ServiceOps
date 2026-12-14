import { ru } from "@/i18n/ru";

export default function ReportNotFound() {
  return (
    <main className="mx-auto flex max-w-md flex-col gap-2 px-4 py-16 text-center">
      <h1 className="text-xl font-semibold">{ru.report.unavailableTitle}</h1>
      <p className="text-muted-foreground">{ru.report.unavailable}</p>
    </main>
  );
}
