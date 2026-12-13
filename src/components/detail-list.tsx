import { ru } from "@/i18n/ru";

/** Label / value rows for a record's details; empty values show a muted placeholder. */
export function DetailList({ items }: { items: { label: string; value: React.ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
      {items.map(({ label, value }) => (
        <div key={label} className="min-w-0">
          <dt className="text-muted-foreground text-sm">{label}</dt>
          <dd className="break-words">{value || <span className="text-muted-foreground">{ru.common.notSet}</span>}</dd>
        </div>
      ))}
    </dl>
  );
}
