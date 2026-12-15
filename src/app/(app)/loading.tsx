import { ru } from "@/i18n/ru";

/** Shown by Next while a page of the app loads (the data is read on the server, so a slow query would otherwise leave a blank page). */
export default function Loading() {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-3">
      <span className="sr-only">{ru.states.loading}</span>
      <div className="bg-muted h-6 w-1/3 animate-pulse rounded" />
      <div className="bg-muted h-16 w-full animate-pulse rounded-lg" />
      <div className="bg-muted h-16 w-full animate-pulse rounded-lg" />
      <div className="bg-muted h-16 w-full animate-pulse rounded-lg" />
    </div>
  );
}
