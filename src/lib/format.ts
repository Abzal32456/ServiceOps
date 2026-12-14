/** "14.12.2026, 10:30" in the organization's time zone (stored timestamps are UTC). */
export function formatDateTime(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "short", timeZone }).format(date);
}
